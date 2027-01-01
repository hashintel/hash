//! Rebuilds stored provenance JSON in the representation of its HashQL types.
//!
//! The store writes provenance under camelCase keys and tags an enum with a `type` string. It omits
//! absent fields and empty lists, and it writes entity IDs and timestamps as strings. A HashQL
//! decoder reads each value by its type alone: a struct requires an object with its exact fields,
//! and an enum union selects the first variant an object matches.

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, ColumnName, Constant, Correlation, Expression, FromItem, Nullability, OrderByClause,
    PostgresType, SelectExpression, SimpleSelect, SortBy, table::DatabaseColumn,
};
use hashql_core::{
    symbol::{Symbol, sym},
    value::{Primitive, String},
};

use super::{object, optional};
use crate::postgres::{
    DatabaseContext,
    coerce::{Coerce as _, TimestampTz},
};

enum SourceColumn {
    Value,
    Ordinality,
}

impl DatabaseColumn<'_> for SourceColumn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::Value => "value".into(),
            Self::Ordinality => "ordinality".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::Value => PostgresType::JsonB,
            Self::Ordinality => PostgresType::Int8,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::Value | Self::Ordinality => Nullability::NonNull,
        }
    }
}

const SOURCE: Correlation<SourceColumn> = Correlation::new("source");

/// Allocates a text parameter for a string the store writes.
fn stored<A: Allocator>(db: &mut DatabaseContext<'_, A>, value: Symbol<'static>) -> Expression {
    db.parameters
        .primitive(Primitive::String(String::new(value)))
        .to_expr()
}

fn empty_list() -> Expression {
    Expression::json_build_array([])
}

/// Reads an RFC 3339 timestamp string stored under `key` as epoch milliseconds.
///
/// Evaluates to `NULL` when `key` is absent or its text does not parse as `timestamptz`.
pub(super) fn eval_jsonb_timestamp_as_epoch_ms(
    object: &Expression,
    key: &'static str,
) -> Expression {
    TimestampTz::coerce(object.clone().json_extract_as_text(key))
        .into_expression()
        .extract_epoch_ms()
}

/// Builds the representation of an enum variant without fields, `{"<key>": null}`.
fn unit_variant<A: Allocator>(db: &mut DatabaseContext<'_, A>, key: Symbol<'static>) -> Expression {
    object(db, [(key, Expression::from(Constant::JsonNull))])
}

/// Selects the representation of an enum by the tag the store wrote.
///
/// Produces `CASE WHEN <tag> = <stored> THEN <variant> ... END`. Unknown tags yield `NULL` so
/// decoding fails instead of matching another variant.
fn tagged<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    tag: &Expression,
    variants: [(Symbol<'static>, Expression); N],
) -> Expression {
    Expression::case_when(
        variants
            .into_iter()
            .map(|(name, variant)| (tag.clone().equal(stored(db, name)), variant)),
        None,
    )
}

/// Selects the representation of an enum whose variants carry no fields.
fn unit_enum<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    tag: &Expression,
    variants: [(Symbol<'static>, Symbol<'static>); N],
) -> Expression {
    let variants = variants.map(|(name, key)| (name, unit_variant(db, key)));

    tagged(db, tag, variants)
}

/// Rebuilds the `OriginType` flattened into the `origin` field of stored edition provenance.
pub(super) fn eval_origin_type<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    provenance: &Expression,
) -> Expression {
    let origin = provenance.clone().json_extract("origin");

    // the store omits `stepIds` when a flow names no step
    let flow = object(
        db,
        [(
            sym::step_ids,
            origin
                .clone()
                .json_extract("stepIds")
                .coalesce(empty_list()),
        )],
    );
    let variants = [
        (sym::kebab::web_app, unit_variant(db, sym::web_app)),
        (sym::kebab::mobile_app, unit_variant(db, sym::mobile_app)),
        (
            sym::kebab::browser_extension,
            unit_variant(db, sym::browser_extension),
        ),
        (sym::api, unit_variant(db, sym::api)),
        (sym::flow, flow),
        (sym::migration, unit_variant(db, sym::migration)),
        (sym::external, unit_variant(db, sym::external)),
    ];

    tagged(db, &origin.json_extract_as_text("type"), variants)
}

pub(super) fn eval_origin_field(provenance: &Expression, key: &'static str) -> Expression {
    provenance.clone().json_extract("origin").json_extract(key)
}

macro_rules! nz {
    ($value:expr) => {
        const { ::core::num::NonZero::new($value).unwrap() }
    };
}

/// Splits a stored `<web>~<uuid>[~<draft>]` string into an `EntityId` object.
///
/// Subscripting past the end of a two-element array yields `NULL`, giving `None` for `draft_id`.
fn eval_entity_id<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    entity_id: Expression,
) -> Expression {
    let parts = Expression::from(query::Function::StringToArray(
        Box::new(entity_id),
        Box::new(stored(db, sym::symbol::tilde)),
    ));

    object(
        db,
        [
            (sym::web_id, parts.clone().array_element(nz!(1))),
            (sym::entity_uuid, parts.clone().array_element(nz!(2))),
            (sym::draft_id, parts.array_element(nz!(3))),
        ],
    )
}

fn eval_location<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    location: &Expression,
) -> Expression {
    object(
        db,
        [
            (sym::name, location.clone().json_extract("name")),
            (sym::uri, location.clone().json_extract("uri")),
            (
                sym::description,
                location.clone().json_extract("description"),
            ),
        ],
    )
}

fn eval_source<A: Allocator>(db: &mut DatabaseContext<'_, A>, source: &Expression) -> Expression {
    let r#type = unit_enum(
        db,
        &source.clone().json_extract_as_text("type"),
        [
            (sym::webpage, sym::webpage),
            (sym::document, sym::document),
            (sym::integration, sym::integration),
        ],
    );

    let entity_id = source.clone().json_extract_as_text("entityId");
    let entity_id = optional(entity_id.clone(), eval_entity_id(db, entity_id));

    let location = source.clone().json_extract("location");
    let location = optional(location.clone(), eval_location(db, &location));

    object(
        db,
        [
            (sym::r#type, r#type),
            (sym::entity_id, entity_id),
            // the store omits `authors` when the list is empty
            (
                sym::authors,
                source
                    .clone()
                    .json_extract("authors")
                    .coalesce(empty_list()),
            ),
            (sym::location, location),
            (
                sym::first_published,
                eval_jsonb_timestamp_as_epoch_ms(source, "firstPublished"),
            ),
            (
                sym::last_updated,
                eval_jsonb_timestamp_as_epoch_ms(source, "lastUpdated"),
            ),
            (
                sym::loaded_at,
                eval_jsonb_timestamp_as_epoch_ms(source, "loadedAt"),
            ),
        ],
    )
}

/// Rebuilds each element of `provenance->'sources'` in array order.
///
/// ```sql
/// COALESCE(
///     (SELECT to_jsonb(array_agg(<source> ORDER BY "source"."ordinality" ASC))
///      FROM jsonb_array_elements(<provenance>->'sources')
///          WITH ORDINALITY AS "source"("value", "ordinality")),
///     jsonb_build_array()
/// )
/// ```
///
/// When `sources` is absent or empty, `array_agg` over zero rows yields `NULL` and falls back to
/// `jsonb_build_array()`.
pub(super) fn eval_sources<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    provenance: &Expression,
) -> Expression {
    let value = SOURCE.column(&SourceColumn::Value);
    let ordinality = SOURCE.column(&SourceColumn::Ordinality);

    let elements = Expression::from(query::Function::ArrayAgg {
        expression: Box::new(eval_source(db, &value)),
        order_by: Some(OrderByClause::from(SortBy::ascending(ordinality))),
    });

    let select = SimpleSelect::builder()
        .selects(vec![SelectExpression::new(elements.to_jsonb())])
        .from(FromItem::Function {
            lateral: false,
            function: query::Function::JsonArrayElements(Box::new(
                provenance.clone().json_extract("sources"),
            )),
            with_ordinality: true,
            alias: Some(SOURCE.into()),
            column_aliases: vec![SourceColumn::Value.name(), SourceColumn::Ordinality.name()],
        })
        .build();

    Expression::select(select.into())
        .grouped()
        .coalesce(empty_list())
}

/// Rebuilds the stored `PropertyProvenance` of a link endpoint.
///
/// Evaluates to `NULL` when `edge` is `NULL` (the entity is not a link). A `NULL` edge provenance
/// column decodes as an empty `sources` list.
pub(super) fn eval_property_provenance<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    edge: Expression,
    provenance: &Expression,
) -> Expression {
    let sources = eval_sources(db, provenance);

    optional(edge, object(db, [(sym::sources, sources)]))
}

/// Rebuilds the `ActorType` of stored edition provenance.
pub(super) fn eval_actor_type<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    provenance: &Expression,
) -> Expression {
    unit_enum(
        db,
        &provenance.clone().json_extract_as_text("actorType"),
        [
            (sym::user, sym::user),
            (sym::machine, sym::machine),
            (sym::ai, sym::ai),
        ],
    )
}
