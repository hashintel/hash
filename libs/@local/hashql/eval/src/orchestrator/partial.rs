//! Partial vertex representation for row hydration.
//!
//! When the bridge receives a row from PostgreSQL, each column corresponds to
//! a leaf [`TraversalPath`] in the provides set. The columns are flat, one per
//! requested storage location, but the interpreter expects a nested [`Value`]
//! tree with intermediate structs, opaque wrappers, and correct `Option`
//! representation.
//!
//! This module provides [`Hydrated`], a three-state enum that tracks whether
//! a field was requested by the query and, if so, whether the database
//! returned a value or `NULL`. The [`Required`] and [`Optional`] aliases
//! restrict the state space based on the schema: non-nullable fields cannot
//! be [`Null`](Hydrated::Null), enforced at the type level via the
//! uninhabited type [`!`].
//!
//! The `Partial*` structs mirror the vertex type hierarchy. Each leaf field
//! holds a [`Hydrated`] wrapping a [`Value`]; intermediate structs group
//! fields by their position in the type tree. Conversion from a partial
//! struct to a [`Value`] is a separate step that walks the partial tree,
//! wraps intermediate levels in their opaque constructors, and collapses
//! `Option` boundaries.
//!
//! [`TraversalPath`]: hashql_mir::pass::execution::traversal::TraversalPath
//! [`Value`]: hashql_mir::interpret::value::Value

use alloc::rc::Rc;
use core::alloc::Allocator;

use hashql_core::{
    module::std_lib::graph::types::knowledge::entity::types as entity,
    symbol::{Symbol, sym},
    r#type::{TypeBuilder, TypeId, environment::Environment},
};
use hashql_mir::{
    interpret::value::{Int, Opaque, StructBuilder, Value},
    pass::execution::{
        VertexType,
        traversal::{EntityPath, TraversalPath},
    },
};
use tokio_postgres::Row;
use uuid::Uuid;

use super::{
    Indexed,
    codec::{JsonValueRef, decode::Decoder},
    error::BridgeError,
};
use crate::{intern::Interner, postgres::ColumnDescriptor};

macro_rules! hydrate {
    ($this:ident -> $entry:ident $(-> $field:ident)+ = $value:expr) => {
        $this .$entry $(.ensure().$field)+ .set($value)
    };
}

/// Per-field hydration state for partial entity assembly.
///
/// Each field in the partial entity representation has one of three states:
///
/// - **Skipped**: the query's provides set did not include this field. The field will be omitted
///   from the assembled [`Value`] struct entirely.
/// - **Null**: the query requested this field, but the database returned `NULL`. This only occurs
///   for schema-optional fields (e.g. `link_data` on non-link entities, where a `LEFT JOIN`
///   produces all `NULL`s). The type parameter `A` controls whether this variant is constructible.
/// - **Value**: the query requested this field and data was returned.
///
/// Use the [`Required`] and [`Optional`] aliases rather than specifying `A` directly.
///
/// [`Value`]: hashql_mir::interpret::value::Value
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) enum Hydrated<T, N = !> {
    /// Not in the provides set. The query did not request this field.
    #[default]
    Skipped,
    /// Requested, but the database returned `NULL`.
    ///
    /// Only constructible when `A = ()` ([`Optional`] fields). For [`Required`]
    /// fields (`A = !`), this variant is uninhabited.
    Null(N),
    /// Requested and present.
    Value(T),
}

impl<T, N> Hydrated<T, N> {
    pub(crate) fn map<U>(self, func: impl FnOnce(T) -> U) -> Hydrated<U, N> {
        match self {
            Self::Skipped => Hydrated::Skipped,
            Self::Null(marker) => Hydrated::Null(marker),
            Self::Value(value) => Hydrated::Value(func(value)),
        }
    }
}

impl<T> Hydrated<T, !> {
    /// Sets this required field to [`Value`](Self::Value).
    ///
    /// # Panics (debug only)
    ///
    /// Debug-panics if the field is already populated.
    pub(crate) fn set(&mut self, value: T) {
        debug_assert!(
            matches!(self, Self::Skipped),
            "field already populated: duplicate column in row hydration"
        );

        *self = Self::Value(value);
    }
}

impl<T> Hydrated<T, ()> {
    /// Sets this optional field from a nullable column value.
    ///
    /// [`Some`] produces [`Value`](Self::Value), [`None`] produces
    /// [`Null`](Self::Null).
    ///
    /// # Panics (debug only)
    ///
    /// Debug-panics if the field is already populated.
    pub(crate) fn set(&mut self, value: Option<T>) {
        debug_assert!(
            matches!(self, Self::Skipped),
            "field already populated: duplicate column in row hydration"
        );

        match value {
            Some(value) => *self = Self::Value(value),
            None => *self = Self::Null(()),
        }
    }

    pub(crate) fn null(&mut self) {
        debug_assert!(
            matches!(self, Self::Skipped | Self::Null(())),
            "field already populated with a value: cannot null"
        );

        *self = Self::Null(());
    }

    pub(crate) fn try_null(&mut self) {
        if matches!(self, Self::Value(_)) {
            *self = Self::Null(());
        }
    }

    pub(crate) fn filter(self, func: impl FnOnce(&T) -> bool) -> Self {
        match self {
            Self::Skipped => Self::Skipped,
            Self::Null(()) => Self::Null(()),
            Self::Value(value) => {
                if func(&value) {
                    Self::Value(value)
                } else {
                    Self::Null(())
                }
            }
        }
    }
}

impl<T: Default, N> Hydrated<T, N> {
    /// Ensures this field contains a value, initializing it with [`Default::default`]
    /// if it was [`Skipped`](Self::Skipped) or [`Null`](Self::Null).
    ///
    /// Returns a mutable reference to the inner value for further drilling.
    ///
    /// This is the primary mechanism for populating nested partial structs
    /// from flat column values: each intermediate level is initialized on
    /// first access, then the caller continues into the next level.
    pub(crate) fn ensure(&mut self) -> &mut T {
        if !matches!(self, Self::Value(_)) {
            *self = Self::Value(T::default());
        }

        match self {
            Self::Value(value) => value,
            Self::Skipped | Self::Null(_) => unreachable!(),
        }
    }
}

impl<'heap, A: Allocator> Hydrated<Value<'heap, A>, !> {
    pub(crate) fn finish_in<const N: usize>(
        self,
        builder: &mut StructBuilder<'heap, A, N>,
        field: Symbol<'heap>,
    ) {
        let value = match self {
            Self::Skipped => return,
            Self::Value(value) => value,
        };

        builder.push(field, value);
    }
}

impl<'heap, A: Allocator> Hydrated<Value<'heap, A>, ()> {
    pub(crate) fn finish_in<const N: usize>(
        self,
        builder: &mut StructBuilder<'heap, A, N>,
        field: Symbol<'heap>,
        alloc: A,
    ) {
        let value = match self {
            Self::Skipped => return,
            Self::Null(()) => Value::Opaque(Opaque::new(
                sym::path::core::option::None,
                Rc::new_in(Value::Unit, alloc),
            )),
            Self::Value(value) => Value::Opaque(Opaque::new(
                sym::path::core::option::Some,
                Rc::new_in(value, alloc),
            )),
        };

        builder.push(field, value);
    }
}

/// Hydration state for a non-nullable schema field.
///
/// The [`Null`](Hydrated::Null) variant is uninhabited: a required field is either
/// [`Skipped`](Hydrated::Skipped) or has a [`Value`](Hydrated::Value).
pub(crate) type Required<T> = Hydrated<T, !>;

/// Hydration state for a nullable schema field.
///
/// All three states are inhabited: [`Skipped`](Hydrated::Skipped),
/// [`Null`](Hydrated::Null), or [`Value`](Hydrated::Value).
/// [`Null`](Hydrated::Null) represents a schema-level absence (e.g. `link_data`
/// on a non-link entity), not a missing column.
pub(crate) type Optional<T> = Hydrated<T, ()>;

/// Partial representation of `EntityEncodings`.
pub(crate) struct PartialEncodings<'heap, A: Allocator> {
    pub vectors: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialEncodings<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 1> = StructBuilder::new();
        self.vectors.finish_in(&mut builder, sym::vectors);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::EntityEncodings,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialEncodings<'_, A> {
    fn default() -> Self {
        Self {
            vectors: Required::Skipped,
        }
    }
}

/// Partial identity of a linked entity (left or right target of a link).
///
/// Unlike [`PartialEntityId`], this only has `web_id` and `entity_uuid`:
/// link targets are not addressable by `draft_id` through
/// [`EntityPath`].
pub(crate) struct PartialLinkEntityId<'heap, A: Allocator> {
    pub web_id: Required<Value<'heap, A>>,
    pub entity_uuid: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialLinkEntityId<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 3> = StructBuilder::new();
        self.web_id.finish_in(&mut builder, sym::web_id);
        self.entity_uuid.finish_in(&mut builder, sym::entity_uuid);

        builder.push(
            sym::draft_id,
            Value::Opaque(Opaque::new(
                sym::path::core::option::None,
                Rc::new_in(Value::Unit, alloc.clone()),
            )),
        );

        let inner = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::EntityId,
            Rc::new_in(inner, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialLinkEntityId<'_, A> {
    fn default() -> Self {
        Self {
            web_id: Required::Skipped,
            entity_uuid: Required::Skipped,
        }
    }
}

/// Partial representation of `OriginProvenance`.
///
/// Every schema field except `type` is an `Option`. Each is decoded against that type and held as
/// [`Required`], an absent one as its `None` value.
pub(crate) struct PartialOriginProvenance<'heap, A: Allocator> {
    pub r#type: Required<Value<'heap, A>>,
    pub id: Required<Value<'heap, A>>,
    pub version: Required<Value<'heap, A>>,
    pub semantic_version: Required<Value<'heap, A>>,
    pub environment: Required<Value<'heap, A>>,
    pub device_id: Required<Value<'heap, A>>,
    pub session_id: Required<Value<'heap, A>>,
    pub api_key_public_id: Required<Value<'heap, A>>,
    pub user_agent: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialOriginProvenance<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 9> = StructBuilder::new();
        self.r#type.finish_in(&mut builder, sym::r#type);
        self.id.finish_in(&mut builder, sym::id);
        self.version.finish_in(&mut builder, sym::version);
        self.semantic_version
            .finish_in(&mut builder, sym::semantic_version);
        self.environment.finish_in(&mut builder, sym::environment);
        self.device_id.finish_in(&mut builder, sym::device_id);
        self.session_id.finish_in(&mut builder, sym::session_id);
        self.api_key_public_id
            .finish_in(&mut builder, sym::api_key_public_id);
        self.user_agent.finish_in(&mut builder, sym::user_agent);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));

        Value::Opaque(Opaque::new(
            sym::path::graph::types::provenance::OriginProvenance,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialOriginProvenance<'_, A> {
    fn default() -> Self {
        Self {
            r#type: Required::Skipped,
            id: Required::Skipped,
            version: Required::Skipped,
            semantic_version: Required::Skipped,
            environment: Required::Skipped,
            device_id: Required::Skipped,
            session_id: Required::Skipped,
            api_key_public_id: Required::Skipped,
            user_agent: Required::Skipped,
        }
    }
}

/// Partial representation of `ProvidedEntityEditionProvenance`.
pub(crate) struct PartialProvidedProvenance<'heap, A: Allocator> {
    pub sources: Required<Value<'heap, A>>,
    pub actor_type: Required<Value<'heap, A>>,
    pub origin: Required<PartialOriginProvenance<'heap, A>>,
}

impl<'heap, A: Allocator> PartialProvidedProvenance<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 3> = StructBuilder::new();
        self.sources.finish_in(&mut builder, sym::sources);
        self.actor_type.finish_in(&mut builder, sym::actor_type);
        self.origin
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::origin);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));

        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::ProvidedEntityEditionProvenance,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialProvidedProvenance<'_, A> {
    fn default() -> Self {
        Self {
            sources: Required::Skipped,
            actor_type: Required::Skipped,
            origin: Required::Skipped,
        }
    }
}

/// Partial representation of `EntityEditionProvenance`.
///
/// Schema fields `archived_by_id` and `created_from_draft_id` are `Option`s. Each is decoded
/// against that type and held as [`Required`], an absent one as its `None` value.
pub(crate) struct PartialEditionProvenance<'heap, A: Allocator> {
    pub created_by_id: Required<Value<'heap, A>>,
    pub archived_by_id: Required<Value<'heap, A>>,
    pub created_from_draft_id: Required<Value<'heap, A>>,
    pub provided: Required<PartialProvidedProvenance<'heap, A>>,
}

impl<'heap, A: Allocator> PartialEditionProvenance<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 4> = StructBuilder::new();
        self.created_by_id
            .finish_in(&mut builder, sym::created_by_id);
        self.archived_by_id
            .finish_in(&mut builder, sym::archived_by_id);
        self.created_from_draft_id
            .finish_in(&mut builder, sym::created_from_draft_id);
        self.provided
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::provided);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));

        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::EntityEditionProvenance,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialEditionProvenance<'_, A> {
    fn default() -> Self {
        Self {
            created_by_id: Required::Skipped,
            archived_by_id: Required::Skipped,
            created_from_draft_id: Required::Skipped,
            provided: Required::Skipped,
        }
    }
}

/// Partial representation of `EntityProvenance`.
///
/// The first-non-draft timestamps and `deletion` are `Option`s in the schema. Each is decoded
/// against that type and held as [`Required`], an absent one as its `None` value.
pub(crate) struct PartialProvenance<'heap, A: Allocator> {
    pub created_by_id: Required<Value<'heap, A>>,
    pub created_at_transaction_time: Required<Value<'heap, A>>,
    pub created_at_decision_time: Required<Value<'heap, A>>,
    pub first_non_draft_created_at_transaction_time: Required<Value<'heap, A>>,
    pub first_non_draft_created_at_decision_time: Required<Value<'heap, A>>,
    pub deletion: Required<Value<'heap, A>>,
    pub edition: Required<PartialEditionProvenance<'heap, A>>,
}

impl<'heap, A: Allocator> PartialProvenance<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 7> = StructBuilder::new();
        self.created_by_id
            .finish_in(&mut builder, sym::created_by_id);
        self.created_at_transaction_time
            .finish_in(&mut builder, sym::created_at_transaction_time);
        self.created_at_decision_time
            .finish_in(&mut builder, sym::created_at_decision_time);
        self.first_non_draft_created_at_transaction_time.finish_in(
            &mut builder,
            sym::first_non_draft_created_at_transaction_time,
        );
        self.first_non_draft_created_at_decision_time
            .finish_in(&mut builder, sym::first_non_draft_created_at_decision_time);
        self.deletion.finish_in(&mut builder, sym::deletion);
        self.edition
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::edition);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));

        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::EntityProvenance,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialProvenance<'_, A> {
    fn default() -> Self {
        Self {
            created_by_id: Required::Skipped,
            created_at_transaction_time: Required::Skipped,
            created_at_decision_time: Required::Skipped,
            first_non_draft_created_at_transaction_time: Required::Skipped,
            first_non_draft_created_at_decision_time: Required::Skipped,
            deletion: Required::Skipped,
            edition: Required::Skipped,
        }
    }
}

/// Partial representation of `TemporalMetadata`.
pub(crate) struct PartialTemporalVersioning<'heap, A: Allocator> {
    pub decision_time: Required<Value<'heap, A>>,
    pub transaction_time: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialTemporalVersioning<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 2> = StructBuilder::new();
        self.decision_time
            .finish_in(&mut builder, sym::decision_time);
        self.transaction_time
            .finish_in(&mut builder, sym::transaction_time);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::TemporalMetadata,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialTemporalVersioning<'_, A> {
    fn default() -> Self {
        Self {
            decision_time: Required::Skipped,
            transaction_time: Required::Skipped,
        }
    }
}

/// Partial representation of `EntityId` (the entity's own identity).
///
/// Schema field `draft_id` is `Option<DraftId>`, the others are required.
///
/// This is distinct from [`PartialLinkEntityId`], which represents the
/// identity of a *linked* entity and does not include `draft_id`.
pub(crate) struct PartialEntityId<'heap, A: Allocator> {
    pub web_id: Required<Value<'heap, A>>,
    pub entity_uuid: Required<Value<'heap, A>>,
    pub draft_id: Optional<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialEntityId<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 3> = StructBuilder::new();
        self.web_id.finish_in(&mut builder, sym::web_id);
        self.entity_uuid.finish_in(&mut builder, sym::entity_uuid);
        self.draft_id
            .finish_in(&mut builder, sym::draft_id, alloc.clone());

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::EntityId,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialEntityId<'_, A> {
    fn default() -> Self {
        Self {
            web_id: Required::Skipped,
            entity_uuid: Required::Skipped,
            draft_id: Optional::Skipped,
        }
    }
}

/// Partial representation of `RecordId`.
///
/// Contains `entity_id` (composite of web, uuid, draft) and `edition_id`.
pub(crate) struct PartialRecordId<'heap, A: Allocator> {
    pub entity_id: Required<PartialEntityId<'heap, A>>,
    pub edition_id: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialRecordId<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 2> = StructBuilder::new();

        self.entity_id
            .map(|value| value.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::entity_id);
        self.edition_id.finish_in(&mut builder, sym::edition_id);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::RecordId,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialRecordId<'_, A> {
    fn default() -> Self {
        Self {
            entity_id: Required::Skipped,
            edition_id: Required::Skipped,
        }
    }
}

/// Partial representation of `LinkData`.
///
/// Schema fields `left_entity_confidence` and `right_entity_confidence` are
/// `Option<Confidence>`, all others are required.
///
/// The entity ID fields use [`PartialLinkEntityId`] (web + uuid only),
/// not [`PartialEntityId`] (which includes `draft_id`).
pub(crate) struct PartialLinkData<'heap, A: Allocator> {
    pub left_entity_id: Required<PartialLinkEntityId<'heap, A>>,
    pub right_entity_id: Required<PartialLinkEntityId<'heap, A>>,
    pub left_entity_confidence: Optional<Value<'heap, A>>,
    pub left_entity_provenance: Required<Value<'heap, A>>,
    pub right_entity_confidence: Optional<Value<'heap, A>>,
    pub right_entity_provenance: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialLinkData<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 6> = StructBuilder::new();

        self.left_entity_id
            .map(|value| value.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::left_entity_id);
        self.right_entity_id
            .map(|value| value.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::right_entity_id);
        self.left_entity_confidence.finish_in(
            &mut builder,
            sym::left_entity_confidence,
            alloc.clone(),
        );
        self.left_entity_provenance
            .finish_in(&mut builder, sym::left_entity_provenance);
        self.right_entity_confidence.finish_in(
            &mut builder,
            sym::right_entity_confidence,
            alloc.clone(),
        );
        self.right_entity_provenance
            .finish_in(&mut builder, sym::right_entity_provenance);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::LinkData,
            Rc::new_in(value, alloc),
        ))
    }

    const fn has_value(&self) -> bool {
        let Self {
            left_entity_id,
            right_entity_id,
            left_entity_confidence,
            left_entity_provenance,
            right_entity_confidence,
            right_entity_provenance,
        } = self;

        matches!(left_entity_id, Hydrated::Value(_))
            || matches!(right_entity_id, Hydrated::Value(_))
            || matches!(left_entity_confidence, Hydrated::Value(_))
            || matches!(left_entity_provenance, Hydrated::Value(_))
            || matches!(right_entity_confidence, Hydrated::Value(_))
            || matches!(right_entity_provenance, Hydrated::Value(_))
    }
}

impl<A: Allocator> Default for PartialLinkData<'_, A> {
    fn default() -> Self {
        Self {
            left_entity_id: Required::Skipped,
            right_entity_id: Required::Skipped,
            left_entity_confidence: Optional::Skipped,
            left_entity_provenance: Required::Skipped,
            right_entity_confidence: Optional::Skipped,
            right_entity_provenance: Required::Skipped,
        }
    }
}

/// Partial representation of `EntityMetadata`.
///
/// Schema field `confidence` is `Option<Confidence>`, all others are required.
/// The `property_metadata` field corresponds to the `properties` field in the
/// schema type ([`EntityPath::PropertyMetadata`]), renamed here to avoid
/// confusion with the entity's top-level `properties`.
///
/// [`EntityPath::PropertyMetadata`]: hashql_mir::pass::execution::traversal::EntityPath::PropertyMetadata
pub(crate) struct PartialMetadata<'heap, A: Allocator> {
    pub record_id: Required<PartialRecordId<'heap, A>>,
    pub temporal_versioning: Required<PartialTemporalVersioning<'heap, A>>,
    pub entity_type_ids: Required<Value<'heap, A>>,
    pub archived: Required<Value<'heap, A>>,
    pub read_only: Required<Value<'heap, A>>,
    pub hack_is_draft: Required<Value<'heap, A>>,
    pub provenance: Required<PartialProvenance<'heap, A>>,
    pub confidence: Optional<Value<'heap, A>>,
    pub property_metadata: Required<Value<'heap, A>>,
}

impl<'heap, A: Allocator> PartialMetadata<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 9> = StructBuilder::new();

        self.record_id
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::record_id);
        self.temporal_versioning
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::temporal_versioning);
        self.entity_type_ids
            .finish_in(&mut builder, sym::entity_type_ids);
        self.archived.finish_in(&mut builder, sym::archived);
        self.read_only.finish_in(&mut builder, sym::read_only);
        self.hack_is_draft
            .finish_in(&mut builder, sym::__hack_is_draft);
        self.provenance
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::provenance);
        self.confidence
            .finish_in(&mut builder, sym::confidence, alloc.clone());
        self.property_metadata
            .finish_in(&mut builder, sym::property_metadata);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::EntityMetadata,
            Rc::new_in(value, alloc),
        ))
    }
}

impl<A: Allocator> Default for PartialMetadata<'_, A> {
    fn default() -> Self {
        Self {
            record_id: Required::Skipped,
            temporal_versioning: Required::Skipped,
            entity_type_ids: Required::Skipped,
            archived: Required::Skipped,
            read_only: Required::Skipped,
            hack_is_draft: Required::Skipped,
            provenance: Required::Skipped,
            confidence: Optional::Skipped,
            property_metadata: Required::Skipped,
        }
    }
}

fn confidence<'heap, A: Allocator + Clone>(
    env: &Environment<'heap>,
    decoder: &Decoder<'_, 'heap, A>,
    column: Indexed<ColumnDescriptor>,
    row: &Row,
) -> Result<Option<Value<'heap, A>>, BridgeError<'heap>> {
    let value: Option<f64> = row
        .try_get(column.index)
        .map_err(|source| BridgeError::RowHydration { column, source })?;

    // the column holds the bare number, the `Option` is added once the `Optional` field is finished
    let r#type = entity::confidence(&TypeBuilder::synthetic(env));
    value
        .map(|value| decoder.try_decode(r#type, (&serde_json::Value::from(value)).into(), column))
        .transpose()
}

fn nullable_json<'heap>(
    row: &Row,
    column: Indexed<ColumnDescriptor>,
) -> Result<serde_json::Value, BridgeError<'heap>> {
    let value: Option<serde_json::Value> = row
        .try_get(column.index)
        .map_err(|source| BridgeError::RowHydration { column, source })?;

    Ok(value.unwrap_or(serde_json::Value::Null))
}

/// Partial representation of `Entity<T>`.
///
/// Mirrors the top-level entity struct with four fields:
/// - `properties`: the generic `T` parameter, always a leaf [`Value`]
/// - `metadata`: [`EntityMetadata`], a deep nested struct
/// - `link_data`: `Option<LinkData>`, nullable at the schema level
/// - `encodings`: [`EntityEncodings`], currently just `vectors`
///
/// [`EntityMetadata`]: hashql_core::module::std_lib::graph::types::knowledge::entity::types::entity_metadata
/// [`EntityEncodings`]: hashql_core::module::std_lib::graph::types::knowledge::entity::types::entity_encodings
pub(crate) struct PartialEntity<'heap, A: Allocator> {
    pub properties: Required<Value<'heap, A>>,
    pub metadata: Required<PartialMetadata<'heap, A>>,
    pub link_data: Optional<PartialLinkData<'heap, A>>,
    pub encodings: Required<PartialEncodings<'heap, A>>,
}

impl<'heap, A: Allocator> PartialEntity<'heap, A> {
    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        let mut builder: StructBuilder<'heap, A, 4> = StructBuilder::new();
        self.properties.finish_in(&mut builder, sym::properties);
        self.metadata
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::metadata);
        self.link_data
            .filter(PartialLinkData::has_value)
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::link_data, alloc.clone());
        self.encodings
            .map(|partial| partial.finish_in(interner, alloc.clone()))
            .finish_in(&mut builder, sym::encodings);

        let value = Value::Struct(builder.finish(&interner.symbols, alloc.clone()));
        Value::Opaque(Opaque::new(
            sym::path::graph::types::knowledge::entity::Entity,
            Rc::new_in(value, alloc),
        ))
    }

    #[expect(clippy::too_many_lines)]
    fn hydrate_from_postgres(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        path: EntityPath,
        r#type: TypeId,
        column: Indexed<ColumnDescriptor>,
        row: &Row,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let row_hydration_error = |source| BridgeError::RowHydration { column, source };

        match path {
            EntityPath::Properties => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                self.properties.set(value);
            }
            EntityPath::Vectors => unreachable!(
                "entity vectors should never reach postgres compilation; the placement pass \
                 should have rejected this"
            ),
            EntityPath::RecordId => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;

                let entity_id = &value["entity_id"];
                let edition_id = &value["edition_id"];

                self.hydrate_entity_id(env, decoder, column, entity_id)?;
                self.hydrate_edition_id(env, decoder, column, edition_id)?;
            }
            EntityPath::EntityId => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;

                self.hydrate_entity_id(env, decoder, column, &value)?;
            }
            EntityPath::WebId => {
                let value: Uuid = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_web_id(
                    env,
                    decoder,
                    column,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                )?;
            }
            EntityPath::EntityUuid => {
                let value: Uuid = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_entity_uuid(
                    env,
                    decoder,
                    column,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                )?;
            }
            EntityPath::DraftId => {
                let value: Option<Uuid> = row.try_get(column.index).map_err(row_hydration_error)?;
                let mut buffer = Uuid::encode_buffer();
                let value = value
                    .map(|uuid| JsonValueRef::String(uuid.hyphenated().encode_lower(&mut buffer)));

                self.hydrate_draft_id(env, decoder, column, value)?;
            }
            EntityPath::EditionId => {
                let value: Uuid = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_edition_id(
                    env,
                    decoder,
                    column,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                )?;
            }
            EntityPath::TemporalVersioning => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                let transaction_time = &value["transaction_time"];
                let decision_time = &value["decision_time"];

                self.hydrate_decision_time(env, decoder, column, decision_time)?;
                self.hydrate_transaction_time(env, decoder, column, transaction_time)?;
            }
            EntityPath::DecisionTime => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_decision_time(env, decoder, column, &value)?;
            }
            EntityPath::TransactionTime => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_transaction_time(env, decoder, column, &value)?;
            }
            EntityPath::EntityTypeIds => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->entity_type_ids = value);
            }
            EntityPath::Archived => {
                let value: bool = row.try_get(column.index).map_err(row_hydration_error)?;
                hydrate!(self->metadata->archived = Value::Integer(Int::from(value)));
            }
            EntityPath::Confidence => {
                let value = confidence(env, decoder, column, row)?;
                hydrate!(self->metadata->confidence = value);
            }
            EntityPath::ReadOnly => {
                let value: bool = row.try_get(column.index).map_err(row_hydration_error)?;
                hydrate!(self->metadata->read_only = Value::Integer(Int::from(value)));
            }
            EntityPath::HackIsDraft => {
                let value: bool = row.try_get(column.index).map_err(row_hydration_error)?;
                hydrate!(self->metadata->hack_is_draft = Value::Integer(Int::from(value)));
            }
            EntityPath::CreatedById => {
                let value: Uuid = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_created_by_id(
                    env,
                    decoder,
                    column,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                )?;
            }
            EntityPath::CreatedAtTransactionTime => {
                let value: i64 = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_created_at_transaction_time(
                    env,
                    decoder,
                    column,
                    &serde_json::Value::from(value),
                )?;
            }
            EntityPath::CreatedAtDecisionTime => {
                let value: i64 = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_created_at_decision_time(
                    env,
                    decoder,
                    column,
                    &serde_json::Value::from(value),
                )?;
            }
            EntityPath::FirstNonDraftCreatedAtTransactionTime => {
                let value: Option<i64> = row.try_get(column.index).map_err(row_hydration_error)?;
                let value = value.map_or(serde_json::Value::Null, serde_json::Value::from);
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->first_non_draft_created_at_transaction_time = value);
            }
            EntityPath::FirstNonDraftCreatedAtDecisionTime => {
                let value: Option<i64> = row.try_get(column.index).map_err(row_hydration_error)?;
                let value = value.map_or(serde_json::Value::Null, serde_json::Value::from);
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->first_non_draft_created_at_decision_time = value);
            }
            EntityPath::ProvenanceDeletion => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->deletion = value);
            }
            EntityPath::ProvenanceEdition => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;

                self.hydrate_edition_created_by_id(env, decoder, column, &value["created_by_id"])?;
                self.hydrate_edition_archived_by_id(
                    env,
                    decoder,
                    column,
                    &value["archived_by_id"],
                )?;
                self.hydrate_edition_created_from_draft_id(
                    env,
                    decoder,
                    column,
                    &value["created_from_draft_id"],
                )?;
                self.hydrate_edition_provided(env, decoder, column, &value["provided"])?;
            }
            EntityPath::EditionCreatedById => {
                let value: Uuid = row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_edition_created_by_id(
                    env,
                    decoder,
                    column,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                )?;
            }
            EntityPath::EditionArchivedById => {
                let value = nullable_json(row, column)?;
                self.hydrate_edition_archived_by_id(env, decoder, column, &value)?;
            }
            EntityPath::EditionCreatedFromDraftId => {
                let value = nullable_json(row, column)?;
                self.hydrate_edition_created_from_draft_id(env, decoder, column, &value)?;
            }
            EntityPath::EditionProvided => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_edition_provided(env, decoder, column, &value)?;
            }
            EntityPath::ProvidedSources => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->sources = value);
            }
            EntityPath::ProvidedActorType => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->actor_type = value);
            }
            EntityPath::ProvidedOrigin => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;
                self.hydrate_provided_origin(env, decoder, column, &value)?;
            }
            EntityPath::OriginType => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->r#type = value);
            }
            EntityPath::OriginId => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->id = value);
            }
            EntityPath::OriginVersion => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->version = value);
            }
            EntityPath::OriginSemanticVersion => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->semantic_version = value);
            }
            EntityPath::OriginEnvironment => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->environment = value);
            }
            EntityPath::OriginDeviceId => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->device_id = value);
            }
            EntityPath::OriginSessionId => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->session_id = value);
            }
            EntityPath::OriginApiKeyPublicId => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->api_key_public_id = value);
            }
            EntityPath::OriginUserAgent => {
                let value = nullable_json(row, column)?;
                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->provenance->edition->provided->origin->user_agent = value);
            }
            EntityPath::PropertyMetadata => {
                let value: serde_json::Value =
                    row.try_get(column.index).map_err(row_hydration_error)?;

                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->metadata->property_metadata = value);
            }
            EntityPath::LeftEntityWebId => {
                let value: Option<Uuid> = row.try_get(column.index).map_err(row_hydration_error)?;

                let Some(value) = value else {
                    self.link_data.null();
                    return Ok(());
                };

                let value = decoder.try_decode(
                    r#type,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                    column,
                )?;
                hydrate!(self->link_data->left_entity_id->web_id = value);
            }
            EntityPath::LeftEntityUuid => {
                let value: Option<Uuid> = row.try_get(column.index).map_err(row_hydration_error)?;

                let Some(value) = value else {
                    self.link_data.null();
                    return Ok(());
                };

                let value = decoder.try_decode(
                    r#type,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                    column,
                )?;
                hydrate!(self->link_data->left_entity_id->entity_uuid = value);
            }
            EntityPath::RightEntityWebId => {
                let value: Option<Uuid> = row.try_get(column.index).map_err(row_hydration_error)?;

                let Some(value) = value else {
                    self.link_data.null();
                    return Ok(());
                };

                let value = decoder.try_decode(
                    r#type,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                    column,
                )?;
                hydrate!(self->link_data->right_entity_id->web_id = value);
            }
            EntityPath::RightEntityUuid => {
                let value: Option<Uuid> = row.try_get(column.index).map_err(row_hydration_error)?;

                let Some(value) = value else {
                    self.link_data.null();
                    return Ok(());
                };

                let value = decoder.try_decode(
                    r#type,
                    JsonValueRef::String(
                        value.hyphenated().encode_lower(&mut Uuid::encode_buffer()),
                    ),
                    column,
                )?;
                hydrate!(self->link_data->right_entity_id->entity_uuid = value);
            }
            EntityPath::LeftEntityConfidence => {
                let value = confidence(env, decoder, column, row)?;
                hydrate!(self->link_data->left_entity_confidence = value);
            }
            EntityPath::RightEntityConfidence => {
                let value = confidence(env, decoder, column, row)?;
                hydrate!(self->link_data->right_entity_confidence = value);
            }
            EntityPath::LeftEntityProvenance => {
                let value: Option<serde_json::Value> =
                    row.try_get(column.index).map_err(row_hydration_error)?;

                let Some(value) = value else {
                    self.link_data.try_null();
                    return Ok(());
                };

                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->link_data->left_entity_provenance = value);
            }
            EntityPath::RightEntityProvenance => {
                let value: Option<serde_json::Value> =
                    row.try_get(column.index).map_err(row_hydration_error)?;

                let Some(value) = value else {
                    self.link_data.try_null();
                    return Ok(());
                };

                let value = decoder.try_decode(r#type, (&value).into(), column)?;
                hydrate!(self->link_data->right_entity_provenance = value);
            }
        }

        Ok(())
    }

    fn hydrate_entity_id(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: &serde_json::Value,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let web_id = &value["web_id"];
        let entity_uuid = &value["entity_uuid"];

        self.hydrate_web_id(env, decoder, column, web_id)?;
        self.hydrate_entity_uuid(env, decoder, column, entity_uuid)?;
        self.hydrate_draft_id(env, decoder, column, value.get("draft_id"))?;

        Ok(())
    }

    fn hydrate_decision_time<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::DecisionTime.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->temporal_versioning->decision_time = value);

        Ok(())
    }

    fn hydrate_transaction_time<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::TransactionTime.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->temporal_versioning->transaction_time = value);

        Ok(())
    }

    fn hydrate_web_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(EntityPath::WebId.expect_type(env), value.into(), column)?;
        hydrate!(self->metadata->record_id->entity_id->web_id = value);

        Ok(())
    }

    fn hydrate_entity_uuid<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::EntityUuid.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->record_id->entity_id->entity_uuid = value);

        Ok(())
    }

    fn hydrate_draft_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: Option<impl Into<JsonValueRef<'value>>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = value
            .map(Into::into)
            .filter(|value| !matches!(value, JsonValueRef::Null))
            .map(|value| decoder.try_decode(EntityPath::DraftId.expect_type(env), value, column))
            .transpose()?;
        hydrate!(self->metadata->record_id->entity_id->draft_id = value);

        Ok(())
    }

    fn hydrate_edition_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value =
            decoder.try_decode(EntityPath::EditionId.expect_type(env), value.into(), column)?;
        hydrate!(self->metadata->record_id->edition_id = value);

        Ok(())
    }

    fn hydrate_created_by_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::CreatedById.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->created_by_id = value);

        Ok(())
    }

    fn hydrate_created_at_transaction_time<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::CreatedAtTransactionTime.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->created_at_transaction_time = value);

        Ok(())
    }

    fn hydrate_created_at_decision_time<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::CreatedAtDecisionTime.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->created_at_decision_time = value);

        Ok(())
    }

    fn hydrate_edition_created_by_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::EditionCreatedById.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->edition->created_by_id = value);

        Ok(())
    }

    fn hydrate_edition_archived_by_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::EditionArchivedById.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->edition->archived_by_id = value);

        Ok(())
    }

    fn hydrate_edition_created_from_draft_id<'value>(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: impl Into<JsonValueRef<'value>>,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let value = decoder.try_decode(
            EntityPath::EditionCreatedFromDraftId.expect_type(env),
            value.into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->edition->created_from_draft_id = value);

        Ok(())
    }

    fn hydrate_edition_provided(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: &serde_json::Value,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let sources = decoder.try_decode(
            EntityPath::ProvidedSources.expect_type(env),
            (&value["sources"]).into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->edition->provided->sources = sources);

        let actor_type = decoder.try_decode(
            EntityPath::ProvidedActorType.expect_type(env),
            (&value["actor_type"]).into(),
            column,
        )?;
        hydrate!(self->metadata->provenance->edition->provided->actor_type = actor_type);

        self.hydrate_provided_origin(env, decoder, column, &value["origin"])
    }

    fn hydrate_provided_origin(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        column: Indexed<ColumnDescriptor>,
        value: &serde_json::Value,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        let decode = |path: EntityPath, key| {
            decoder.try_decode(path.expect_type(env), (&value[key]).into(), column)
        };

        let r#type = decode(EntityPath::OriginType, "type")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->r#type = r#type);
        let id = decode(EntityPath::OriginId, "id")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->id = id);
        let version = decode(EntityPath::OriginVersion, "version")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->version = version);
        let semantic_version = decode(EntityPath::OriginSemanticVersion, "semantic_version")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->semantic_version = semantic_version);
        let environment = decode(EntityPath::OriginEnvironment, "environment")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->environment = environment);
        let device_id = decode(EntityPath::OriginDeviceId, "device_id")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->device_id = device_id);
        let session_id = decode(EntityPath::OriginSessionId, "session_id")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->session_id = session_id);
        let api_key_public_id = decode(EntityPath::OriginApiKeyPublicId, "api_key_public_id")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->api_key_public_id = api_key_public_id);
        let user_agent = decode(EntityPath::OriginUserAgent, "user_agent")?;
        hydrate!(self->metadata->provenance->edition->provided->origin->user_agent = user_agent);

        Ok(())
    }
}

impl<A: Allocator> Default for PartialEntity<'_, A> {
    fn default() -> Self {
        Self {
            properties: Required::Skipped,
            metadata: Required::Skipped,
            link_data: Optional::Skipped,
            encodings: Required::Skipped,
        }
    }
}

pub(crate) enum Partial<'heap, A: Allocator> {
    Entity(PartialEntity<'heap, A>),
}

impl<'heap, A: Allocator> Partial<'heap, A> {
    pub(crate) fn new(vertex_type: VertexType) -> Self {
        match vertex_type {
            VertexType::Entity => Self::Entity(PartialEntity::default()),
        }
    }

    pub(crate) fn hydrate_from_postgres(
        &mut self,
        env: &Environment<'heap>,
        decoder: &Decoder<'_, 'heap, A>,
        path: TraversalPath,
        r#type: TypeId,
        column: Indexed<ColumnDescriptor>,
        row: &Row,
    ) -> Result<(), BridgeError<'heap>>
    where
        A: Clone,
    {
        match (self, path) {
            (Self::Entity(entity), TraversalPath::Entity(entity_path)) => {
                entity.hydrate_from_postgres(env, decoder, entity_path, r#type, column, row)
            }
        }
    }

    pub(crate) fn finish_in(self, interner: &Interner<'heap>, alloc: A) -> Value<'heap, A>
    where
        A: Clone,
    {
        match self {
            Self::Entity(entity) => entity.finish_in(interner, alloc),
        }
    }
}
