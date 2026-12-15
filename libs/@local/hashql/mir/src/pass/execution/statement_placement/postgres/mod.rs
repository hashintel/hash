use alloc::alloc::Global;
use core::{alloc::Allocator, ops::ControlFlow};

use hashql_core::{
    debug_panic,
    id::{Id as _, bit_vec::DenseBitSet},
    span::SpanId,
    sync::lock::LocalLock,
    r#type::{
        self, PartialType, Type, TypeId,
        environment::Environment,
        kind::{IntrinsicType, PrimitiveType, TypeKind},
        visit::{RecursiveVisitorGuard, Visitor as _},
    },
    value::Primitive,
};

use super::{
    StatementPlacement,
    common::{CostVisitor, OnceValue, Supported, SupportedAnalysis},
};
use crate::{
    body::{
        Body, Source,
        constant::Constant,
        local::{Local, LocalDecl, LocalSlice},
        operand::Operand,
        place::{FieldIndex, Place, ProjectionKind},
        rvalue::{Aggregate, AggregateKind, BinOp, Binary, RValue, Unary},
        terminator::{Goto, Return, SwitchInt, Terminator, TerminatorKind},
    },
    context::MirContext,
    pass::execution::{
        VertexType,
        cost::{Cost, StatementCostVec, TerminatorCostVec},
        statement_placement::common::entity_projection_access,
        traversal::Access,
    },
    visit::Visitor as _,
};

mod json_kind;
#[cfg(test)]
mod tests;

pub use self::json_kind::JsonKindSet;

const fn is_supported_constant(constant: &Constant<'_>) -> bool {
    match constant {
        Constant::Int(_) | Constant::Primitive(_) | Constant::Unit => true,
        Constant::FnPtr(_) => false,
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
struct Peel {
    opaque: bool,
}

impl Peel {
    fn semantic<'heap>(env: &Environment<'heap>, id: TypeId) -> Type<'heap> {
        Self { opaque: false }.run(env, id)
    }

    fn structural<'heap>(env: &Environment<'heap>, id: TypeId) -> Type<'heap> {
        Self { opaque: true }.run(env, id)
    }
}

impl Peel {
    /// Strips `Opaque`, `Apply`, and `Generic` wrappers to reach the underlying concrete type.
    ///
    /// For unions where all variants peel to the same kind, returns that common type
    /// (handles aliases like `type Foo = String` appearing in a union).
    fn run<'heap>(self, env: &Environment<'heap>, id: TypeId) -> Type<'heap> {
        let mut current = id;

        'peel: loop {
            let r#type = env.r#type(current);

            match r#type.kind {
                &TypeKind::Opaque(r#type::kind::OpaqueType { .. }) if !self.opaque => {
                    // opaque types marked as unpeelable
                    break r#type;
                }
                &TypeKind::Opaque(r#type::kind::OpaqueType { repr: base, .. })
                | &TypeKind::Apply(r#type::kind::Apply { base, .. })
                | &TypeKind::Generic(r#type::kind::Generic { base, .. }) => {
                    current = base;
                }

                TypeKind::Primitive(_)
                | TypeKind::Intrinsic(_)
                | TypeKind::Struct(_)
                | TypeKind::Tuple(_)
                | TypeKind::Closure(_)
                | TypeKind::Param(_)
                | TypeKind::Infer(_)
                | TypeKind::Never
                | TypeKind::Unknown => break r#type,

                // Intersections and unions are simplified away if there's less than two types,
                // therefore we can assume that they have at least two variants.
                TypeKind::Union(r#type::kind::UnionType { variants }) => {
                    debug_assert!(variants.len() >= 2);
                    let [first, rest @ ..] = &**variants else {
                        unreachable!()
                    };

                    // If they peel to the same value, then we can replace the whole union with that
                    // value.
                    // This allows us to peel away an additional layer of `Opaque`
                    let primary = self.run(env, *first);
                    for variant in rest {
                        let variant = self.run(env, *variant);

                        if variant.kind != primary.kind {
                            break 'peel r#type;
                        }
                    }

                    break primary;
                }
                TypeKind::Intersection(r#type::kind::IntersectionType { variants }) => {
                    debug_assert!(variants.len() >= 2);

                    break r#type;
                }
            }
        }
    }
}

/// Type of the value an operand evaluates to.
///
/// A constant has the primitive type of its value. Yields `None` for a function pointer.
fn operand_type<'heap>(
    env: &Environment<'heap>,
    locals: &LocalSlice<LocalDecl>,
    operand: &Operand<'heap>,
) -> Option<TypeId> {
    let primitive = match operand {
        Operand::Place(place) => return Some(place.type_id(locals)),
        Operand::Constant(Constant::Int(value)) if value.is_bool() => PrimitiveType::Boolean,
        Operand::Constant(Constant::Int(_) | Constant::Primitive(Primitive::Integer(_))) => {
            PrimitiveType::Integer
        }
        Operand::Constant(Constant::Primitive(Primitive::Float(_))) => PrimitiveType::Number,
        Operand::Constant(Constant::Primitive(Primitive::String(_))) => PrimitiveType::String,
        Operand::Constant(Constant::Primitive(Primitive::Boolean(_))) => PrimitiveType::Boolean,
        Operand::Constant(Constant::Primitive(Primitive::Null) | Constant::Unit) => {
            PrimitiveType::Null
        }
        Operand::Constant(Constant::FnPtr(_)) => return None,
    };

    Some(env.intern_type(PartialType {
        span: SpanId::SYNTHETIC,
        kind: env.intern_kind(TypeKind::Primitive(primitive)),
    }))
}

/// Checks whether an equality comparison between two operands is safe for Postgres.
///
/// Compares the types of the operands with [`is_equality_safe`].
fn is_equality_safe_operand<'heap, A: Allocator>(
    env: &Environment<'heap>,
    locals: &LocalSlice<LocalDecl>,
    guard: &mut RecursiveVisitorGuard<'heap, A>,
    lhs: &Operand<'heap>,
    rhs: &Operand<'heap>,
) -> bool {
    let (Some(lhs), Some(rhs)) = (
        operand_type(env, locals, lhs),
        operand_type(env, locals, rhs),
    ) else {
        // Function pointers can reach this check because equality safety runs before operand
        // supportedness. The subsequent `is_supported_operand` call will reject them.
        return true;
    };

    is_equality_safe(env, guard, lhs, rhs)
}

/// Checks whether an equality comparison between two types can be safely evaluated in Postgres.
///
/// Returns `false` when the types could produce identical jsonb representations while being
/// semantically distinct. Walks both types side-by-side after peeling, checking at each depth:
/// - `Dict<String, _>` vs struct: both serialize to jsonb objects
/// - `List<_>` vs tuple: both serialize to jsonb arrays
/// - Unknown, `Param`, or `Infer` types: cannot prove safety
///
/// For unions and intersections, checks all variant pairs against the other operand.
///
/// A pair of types that the walk reaches a second time counts as safe. The walk therefore ends on a
/// recursive type, and checks a type that several components share once.
fn is_equality_safe<'heap, A: Allocator>(
    env: &Environment<'heap>,
    guard: &mut RecursiveVisitorGuard<'heap, A>,
    lhs: TypeId,
    rhs: TypeId,
) -> bool {
    // unlike the type system we cannot return early on types that are identical, as they may have
    // components that are unsupported when doing equality.
    let lhs = Peel::semantic(env, lhs);
    let rhs = Peel::semantic(env, rhs);

    // The result is the conjunction of the checks on every pair reachable from the operands, and
    // the walk ends at the first check that fails. A pair reached before is either still being
    // checked by an enclosing call, or was checked without a failure. Therefore it is safe to skip
    // it.
    guard
        .with_pair(
            |guard, lhs, rhs| is_equality_safe_inner(env, guard, lhs, rhs),
            lhs,
            rhs,
        )
        .unwrap_or(true)
}

fn is_equality_safe_inner<'heap, A: Allocator>(
    env: &Environment<'heap>,
    guard: &mut RecursiveVisitorGuard<'heap, A>,
    lhs: Type<'heap>,
    rhs: Type<'heap>,
) -> bool {
    #[expect(clippy::match_same_arms, reason = "clarity over reasoning")]
    match (lhs.kind, rhs.kind) {
        // comparing against unresolved types is not safe, because we cannot prove
        // they won't produce representational collisions
        (TypeKind::Unknown | TypeKind::Param(_) | TypeKind::Infer(_), _)
        | (_, TypeKind::Unknown | TypeKind::Param(_) | TypeKind::Infer(_)) => false,
        (
            TypeKind::Union(r#type::kind::UnionType { variants })
            | TypeKind::Intersection(r#type::kind::IntersectionType { variants }),
            _,
        ) => variants
            .iter()
            .all(|&variant| is_equality_safe(env, guard, variant, rhs.id)),
        (
            _,
            TypeKind::Union(r#type::kind::UnionType { variants })
            | TypeKind::Intersection(r#type::kind::IntersectionType { variants }),
        ) => variants
            .iter()
            .all(|&variant| is_equality_safe(env, guard, lhs.id, variant)),

        // We cannot compare dict with struct, because they serialize to the same type
        (TypeKind::Intrinsic(IntrinsicType::Dict(_)), TypeKind::Struct(_))
        | (TypeKind::Struct(_), TypeKind::Intrinsic(IntrinsicType::Dict(_))) => false,

        // We cannot compare list with tuple, because they serialize to the same type
        (TypeKind::Intrinsic(IntrinsicType::List(_)), TypeKind::Tuple(_))
        | (TypeKind::Tuple(_), TypeKind::Intrinsic(IntrinsicType::List(_))) => false,

        (
            TypeKind::Tuple(r#type::kind::TupleType { fields: lhs }),
            TypeKind::Tuple(r#type::kind::TupleType { fields: rhs }),
        ) => {
            // Different lengths are always safe to compare (and will lead to a constant `false`
            // anyway).
            if lhs.len() != rhs.len() {
                return true;
            }

            lhs.iter()
                .zip(rhs.iter())
                .all(|(&left_field, &right_field)| {
                    is_equality_safe(env, guard, left_field, right_field)
                })
        }
        (
            TypeKind::Struct(r#type::kind::StructType { fields: lhs }),
            TypeKind::Struct(r#type::kind::StructType { fields: rhs }),
        ) => {
            if lhs.len() != rhs.len() {
                return true;
            }

            // Names are ordered, so we can just zip them together.
            // If any name differs, the jsonb objects have different key sets and equality is
            // safe (both jsonb and the interpreter agree: different shapes are never equal).
            let all_names_match = lhs
                .iter()
                .zip(rhs.iter())
                .all(|(left_field, right_field)| left_field.name == right_field.name);

            if !all_names_match {
                return true;
            }

            lhs.iter().zip(rhs.iter()).all(|(left_field, right_field)| {
                is_equality_safe(env, guard, left_field.value, right_field.value)
            })
        }
        (
            TypeKind::Intrinsic(IntrinsicType::Dict(left_dict)),
            TypeKind::Intrinsic(IntrinsicType::Dict(right_dict)),
        ) => {
            is_equality_safe(env, guard, left_dict.key, right_dict.key)
                && is_equality_safe(env, guard, left_dict.value, right_dict.value)
        }
        (
            TypeKind::Intrinsic(IntrinsicType::List(left_list)),
            TypeKind::Intrinsic(IntrinsicType::List(right_list)),
        ) => is_equality_safe(env, guard, left_list.element, right_list.element),

        (
            &TypeKind::Opaque(r#type::kind::OpaqueType {
                name: lhs_name,
                repr: lhs_repr,
            }),
            &TypeKind::Opaque(r#type::kind::OpaqueType {
                name: rhs_name,
                repr: rhs_repr,
            }),
        ) if lhs_name == rhs_name => is_equality_safe(env, guard, lhs_repr, rhs_repr),
        // The interpreter never compares these as equal, because their names differ or only one of
        // them has a name. jsonb drops the name and compares the wrapped values. It gives the same
        // answer only when no value of one side serializes to a JSON value of the other.
        (&TypeKind::Opaque(_), _) | (_, &TypeKind::Opaque(_)) => JsonKindSet::of(env, lhs.id)
            .zip(JsonKindSet::of(env, rhs.id))
            .is_some_and(|(lhs, rhs)| lhs.is_disjoint(rhs)),

        // "onion" values are always removed, so shouldn't even exist
        (TypeKind::Apply(_) | TypeKind::Generic(_), _)
        | (_, TypeKind::Apply(_) | TypeKind::Generic(_)) => unreachable!(),
        // Primitive types are always equality safe
        (TypeKind::Primitive(_), _) | (_, TypeKind::Primitive(_)) => true,
        // Never never exists, but can be compared against
        (TypeKind::Never, _) | (_, TypeKind::Never) => true,
        // Closures can reach this check because equality safety runs before operand
        // supportedness. The subsequent `is_supported_operand` call will reject them.
        (TypeKind::Closure(_), _) | (_, TypeKind::Closure(_)) => true,

        // True, just will return always false
        (
            TypeKind::Struct(_) | TypeKind::Intrinsic(IntrinsicType::Dict(_)),
            TypeKind::Tuple(_) | TypeKind::Intrinsic(IntrinsicType::List(_)),
        )
        | (
            TypeKind::Tuple(_) | TypeKind::Intrinsic(IntrinsicType::List(_)),
            TypeKind::Struct(_) | TypeKind::Intrinsic(IntrinsicType::Dict(_)),
        ) => true,
    }
}

/// Postgres-specific support predicates, carrying per-field transferability of the environment.
struct PostgresSupported<'ctx, 'heap, A: Allocator> {
    /// Which fields of the environment tuple can be serialized to Postgres.
    ///
    /// Fields containing closures or dicts with non-string keys are excluded.
    env_domain: &'ctx DenseBitSet<FieldIndex>,
    vertex: VertexType,

    guard: LocalLock<&'ctx mut RecursiveVisitorGuard<'heap, A>>,
}

impl<'heap, A: Allocator> PostgresSupported<'_, 'heap, A> {
    /// Checks whether a place access in a [`GraphReadFilter`] body is Postgres-supported.
    ///
    /// Returns `Some(supported)` for the two fixed arguments (env and vertex), `None` for
    /// any other local (falls through to the regular domain check).
    ///
    /// [`GraphReadFilter`]: Source::GraphReadFilter
    fn is_supported_place_graph_read_filter(&self, place: &Place<'heap>) -> Option<bool> {
        match place.local {
            Local::ENV => {
                // The environment projections depend on the first projection, because that
                // determines if we can actually transfer it
                let [first, ..] = &*place.projections else {
                    debug_panic!(
                        "expected at least one projection for the env, the env should always be \
                         immediately destructured - if used"
                    );

                    // We can gracefully handle this by returning false
                    return Some(false);
                };

                let ProjectionKind::Field(field) = first.kind else {
                    unreachable!("the env is a tuple and must always be indexed as such");
                };

                Some(self.env_domain.contains(field))
            }
            Local::VERTEX => match self.vertex {
                VertexType::Entity => Some(matches!(
                    entity_projection_access(&place.projections),
                    Some(Access::Postgres(_))
                )),
            },
            _ => None,
        }
    }

    fn is_supported_place(
        &self,
        _: &MirContext<'_, 'heap>,
        body: &Body<'heap>,
        domain: &DenseBitSet<Local>,
        place: &Place<'heap>,
    ) -> bool {
        // For GraphReadFilter bodies, the env and vertex locals are handled specially:
        // env fields are checked against env_domain, vertex projections against entity
        // field access. Other locals fall through to the regular domain check.
        if matches!(body.source, Source::GraphReadFilter(_))
            && let Some(result) = self.is_supported_place_graph_read_filter(place)
        {
            return result;
        }

        domain.contains(place.local)
    }
}

impl<'heap, A: Allocator> Supported<'heap> for PostgresSupported<'_, 'heap, A> {
    fn is_supported_rvalue(
        &self,
        context: &MirContext<'_, 'heap>,
        body: &Body<'heap>,
        domain: &DenseBitSet<Local>,
        rvalue: &RValue<'heap>,
    ) -> bool {
        match rvalue {
            RValue::Load(operand) => self.is_supported_operand(context, body, domain, operand),
            RValue::Binary(Binary { op, left, right }) => {
                // `LocalLock`, so this is just transparently dereferencing and we're the only one
                // ever holding the value (this is the boundary and no call inside
                // `is_equality_safe_operand`) calls back to this.
                if matches!(op, BinOp::Eq | BinOp::Ne)
                    && !self.guard.map(|guard| {
                        is_equality_safe_operand(context.env, &body.local_decls, guard, left, right)
                    })
                {
                    return false;
                }

                self.is_supported_operand(context, body, domain, left)
                    && self.is_supported_operand(context, body, domain, right)
            }
            RValue::Unary(Unary { op: _, operand }) => {
                // All MIR unary operations have Postgres equivalents (with type coercion)
                self.is_supported_operand(context, body, domain, operand)
            }
            RValue::Aggregate(Aggregate { kind, operands }) => {
                if *kind == AggregateKind::Closure {
                    return false;
                }

                // Non-closure aggregates can be constructed as JSONB
                operands
                    .iter()
                    .all(|operand| self.is_supported_operand(context, body, domain, operand))
            }
            // Query parameters are passed to Postgres
            RValue::Input(_) => true,
            // Function calls cannot be pushed to Postgres
            RValue::Apply(_) => false,
        }
    }

    fn is_supported_terminator(
        &self,
        context: &MirContext<'_, 'heap>,
        body: &Body<'heap>,
        domain: &DenseBitSet<Local>,
        terminator: &Terminator<'heap>,
    ) -> bool {
        match &terminator.kind {
            TerminatorKind::Goto(Goto { target }) => target
                .args
                .iter()
                .all(|arg| self.is_supported_operand(context, body, domain, arg)),
            TerminatorKind::SwitchInt(SwitchInt {
                discriminant,
                targets,
            }) => {
                self.is_supported_operand(context, body, domain, discriminant)
                    && targets.targets().iter().all(|target| {
                        target
                            .args
                            .iter()
                            .all(|arg| self.is_supported_operand(context, body, domain, arg))
                    })
            }
            TerminatorKind::Return(Return { value }) => {
                self.is_supported_operand(context, body, domain, value)
            }
            TerminatorKind::GraphRead(_) => false,
            TerminatorKind::Unreachable => true,
        }
    }

    fn is_supported_operand(
        &self,
        context: &MirContext<'_, 'heap>,
        body: &Body<'heap>,
        domain: &DenseBitSet<Local>,
        operand: &Operand<'heap>,
    ) -> bool {
        match operand {
            Operand::Place(place) => self.is_supported_place(context, body, domain, place),
            Operand::Constant(constant) => is_supported_constant(constant),
        }
    }

    fn is_type_serialization_safe(&self, context: &MirContext<'_, 'heap>, type_id: TypeId) -> bool {
        self.guard
            .map(|guard| {
                TypeSerializationSafety {
                    env: context.env,
                    guard,
                }
                .visit_id(type_id)
            })
            .is_continue()
    }
}

/// Recursive type visitor that rejects types not safely deserializable from jsonb.
///
/// Walks the type tree and breaks at unions containing representational collisions:
/// an opaque (whose nominal identity is lost in jsonb) beside a variant it shares a JSON type with,
/// struct + dict (both jsonb objects), or tuple + list (both jsonb arrays).
struct TypeSerializationSafety<'guard, 'env, 'heap, A: Allocator = Global> {
    env: &'env Environment<'heap>,
    guard: &'guard mut RecursiveVisitorGuard<'heap, A>,
}

impl<'heap, A: Allocator> r#type::visit::Visitor<'heap>
    for TypeSerializationSafety<'_, '_, 'heap, A>
{
    type Filter = r#type::visit::filter::Deep;
    type Result = ControlFlow<()>;

    fn env(&self) -> &Environment<'heap> {
        self.env
    }

    fn visit_type(&mut self, r#type: Type<'heap>) -> Self::Result {
        self.guard.with(
            |guard, r#type| {
                r#type::visit::walk_type(
                    &mut TypeSerializationSafety {
                        env: self.env,
                        guard,
                    },
                    r#type,
                )
            },
            r#type,
        )
    }

    fn visit_union(&mut self, union: Type<'heap, r#type::kind::UnionType>) -> Self::Result {
        // A union is serialization-safe only if its variants are distinguishable in jsonb:
        // 1. With an opaque variant (whose nominal identity is erased), every JSON value decodes as
        //    at most one variant
        // 2. No struct + dict coexistence (both serialize as jsonb objects; the open/closed struct
        //    distinction is a type-level constraint only, values are always complete)
        // 3. No tuple + list coexistence (both serialize as jsonb arrays)
        debug_assert!(union.kind.variants.len() >= 2);

        let mut has_dict = false;
        let mut has_struct = false;
        let mut has_tuple = false;
        let mut has_list = false;
        let mut has_opaque = false;

        for &variant in union.kind.variants {
            let variant = Peel::semantic(self.env, variant);

            match variant.kind {
                TypeKind::Opaque(_) => {
                    has_opaque = true;
                }
                TypeKind::Intrinsic(IntrinsicType::Dict(_)) => {
                    has_dict = true;
                }
                TypeKind::Struct(_) => {
                    has_struct = true;
                }
                TypeKind::Tuple(_) => {
                    has_tuple = true;
                }
                TypeKind::Intrinsic(IntrinsicType::List(_)) => {
                    has_list = true;
                }
                TypeKind::Apply(_) | TypeKind::Generic(_) => unreachable!(),
                TypeKind::Primitive(_)
                | TypeKind::Union(_)
                | TypeKind::Intersection(_)
                | TypeKind::Closure(_)
                | TypeKind::Param(_)
                | TypeKind::Infer(_)
                | TypeKind::Never
                | TypeKind::Unknown => {}
            }

            if (has_dict && has_struct) || (has_tuple && has_list) {
                return ControlFlow::Break(());
            }
        }

        if has_opaque {
            // Deciding whether an opaque's repr is a subtype of another variant, as `Uuid` is of
            // `String`, would take a simplification of the union of the peeled variants. Disjoint
            // JSON types are a cheaper sufficient condition. A variant that reaches a closure, an
            // intersection, or an unresolved type is refused. This - again - is conservative, but
            // makes sure that semantic collapse does not introduce ambiguity.
            let mut seen = JsonKindSet::empty();

            for &variant in union.kind.variants {
                let Some(kinds) = JsonKindSet::of(self.env, variant) else {
                    return ControlFlow::Break(());
                };

                if !seen.is_disjoint(kinds) {
                    return ControlFlow::Break(());
                }

                seen = seen.union(kinds);
            }
        }

        r#type::visit::walk_union(self, union)
    }
}

/// Recursive type visitor that rejects types not transferable to Postgres.
///
/// Breaks on closure types (no Postgres representation) and dicts with non-string keys
/// (jsonb object keys must be strings).
struct SupportedVisitor<'guard, 'env, 'heap, A: Allocator = Global> {
    env: &'env Environment<'heap>,
    guard: &'guard mut RecursiveVisitorGuard<'heap, A>,
}

impl<'heap, A> r#type::visit::Visitor<'heap> for SupportedVisitor<'_, '_, 'heap, A>
where
    A: Allocator,
{
    type Filter = r#type::visit::filter::Deep;
    type Result = ControlFlow<()>;

    fn env(&self) -> &Environment<'heap> {
        self.env
    }

    fn visit_type(&mut self, r#type: r#type::Type<'heap>) -> Self::Result {
        self.guard.with(
            |guard, r#type| {
                r#type::visit::walk_type(
                    &mut SupportedVisitor {
                        env: self.env,
                        guard,
                    },
                    r#type,
                )
            },
            r#type,
        )
    }

    fn visit_closure(&mut self, _: r#type::Type<'heap, r#type::kind::ClosureType>) -> Self::Result {
        ControlFlow::Break(())
    }

    fn visit_intrinsic_dict(
        &mut self,
        dict: Type<'heap, r#type::kind::intrinsic::DictType>,
    ) -> Self::Result {
        let key = Peel::structural(self.env, dict.kind.key);

        // jsonb object keys must be strings; dicts with non-string keys cannot be serialized
        if !matches!(
            key.kind,
            TypeKind::Primitive(r#type::kind::PrimitiveType::String)
        ) {
            return ControlFlow::Break(());
        }

        self.visit_id(dict.kind.value)
    }
}

/// Statement placement for the [`Postgres`](super::super::TargetId::Postgres) execution target.
///
/// Supports constants, binary/unary operations, aggregates (except closures), inputs, and entity
/// field projections that map to Postgres columns or JSONB paths. Environment fields are checked
/// individually: a field is transferable if its type contains no closures and all dicts within
/// it have string keys (required for jsonb serialization).
///
/// Equality and inequality comparisons (`==`/`!=`) are rejected when the operand types could
/// produce identical jsonb representations while being semantically distinct (e.g.,
/// `Dict<String, _>` vs struct, or `List<_>` vs tuple).
pub(crate) struct PostgresStatementPlacement<'heap, S: Allocator> {
    statement_cost: Cost,
    type_visitor_guard: RecursiveVisitorGuard<'heap, S>,

    scratch: S,
}

impl<S: Allocator + Clone> PostgresStatementPlacement<'_, S> {
    pub(crate) fn new_in(scratch: S) -> Self {
        const TYPICAL_TYPES_REACHED: usize = 128; // a traversal of `Entity` reaches 126 types

        Self {
            statement_cost: cost!(4),
            type_visitor_guard: RecursiveVisitorGuard::with_capacity_in(
                TYPICAL_TYPES_REACHED,
                scratch.clone(),
            ),
            scratch,
        }
    }
}

impl<'heap, S: Allocator> PostgresStatementPlacement<'heap, S> {
    /// Computes which fields of the environment tuple are transferable to Postgres.
    ///
    /// Visits each field's type recursively; a field is supported if the visit completes
    /// without encountering a closure or a dict with non-string keys.
    fn env_domain(
        &mut self,
        context: &MirContext<'_, 'heap>,
        body: &Body<'heap>,
    ) -> DenseBitSet<FieldIndex> {
        let env_id = body.local_decls[Local::ENV].r#type;
        let env = context
            .env
            .r#type(env_id)
            .kind
            .tuple()
            .unwrap_or_else(|| unreachable!("the environment is always a tuple"));

        let mut visitor = SupportedVisitor {
            env: context.env,
            guard: &mut self.type_visitor_guard,
        };

        let mut supported = DenseBitSet::new_empty(env.fields.len());

        for (index, &field) in env.fields.iter().enumerate() {
            let is_supported = visitor.visit_id(field).is_continue();
            supported.set(FieldIndex::from_usize(index), is_supported);
        }

        supported
    }
}

impl<'heap, A: Allocator + Clone, S: Allocator> StatementPlacement<'heap, A>
    for PostgresStatementPlacement<'heap, S>
{
    fn statement_placement_in(
        &mut self,
        context: &MirContext<'_, 'heap>,
        body: &Body<'heap>,
        vertex: VertexType,
        alloc: A,
    ) -> (StatementCostVec<A>, TerminatorCostVec<A>) {
        let statement_costs = StatementCostVec::new_in(&body.basic_blocks, alloc.clone());
        let terminator_costs = TerminatorCostVec::new_in(&body.basic_blocks, alloc);

        match body.source {
            Source::GraphReadFilter(_) => {}
            Source::Ctor(_)
            | Source::Closure(..)
            | Source::Thunk(..)
            | Source::Intrinsic(_)
            | Source::Synthetic(_) => {
                return (statement_costs, terminator_costs);
            }
        }

        let env_domain = self.env_domain(context, body);

        let supported = PostgresSupported {
            env_domain: &env_domain,
            vertex,
            guard: LocalLock::new(&mut self.type_visitor_guard),
        };

        let dispatchable = SupportedAnalysis {
            body,
            context,
            supported: &supported,
            initialize_boundary: OnceValue::new(
                |body: &Body<'heap>, domain: &mut DenseBitSet<Local>| {
                    debug_assert_eq!(body.args, 2);

                    // Entity argument (local 1) must be constructed from field projections, and the
                    // env is always projected as well.
                    domain.remove(Local::ENV);
                    domain.remove(Local::VERTEX);
                },
            ),
        }
        .finish_in(&self.scratch);

        let mut visitor = CostVisitor {
            body,
            context,
            dispatchable: &dispatchable,
            cost: self.statement_cost,

            statement_costs,
            terminator_costs,

            supported: &supported,
        };
        visitor.visit_body(body);

        (visitor.statement_costs, visitor.terminator_costs)
    }
}
