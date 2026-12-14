use core::ops::ControlFlow;

use hash_graph_postgres_store::store::postgres::query::{Expression, ExpressionType};
use hashql_core::{
    debug_panic,
    symbol::Symbol,
    r#type::{
        TypeId,
        environment::Environment,
        kind::{Apply, Generic, OpaqueType, PrimitiveType, TypeKind},
    },
    value::Primitive,
};
use hashql_mir::body::{Body, constant::Constant, operand::Operand};

/// Navigates a type structure along a sequence of struct field names.
///
/// Yields `Continue(Some(id))` when the path resolves to a concrete type, `Continue(None)` when the
/// current branch has no match, or `Break(())` when union variants disagree on the resolved type.
fn traverse_struct_impl(
    env: &Environment<'_>,
    vertex: TypeId,
    fields: &[Symbol<'_>],
    depth: usize,
) -> ControlFlow<(), Option<TypeId>> {
    let r#type = env.r#type(vertex);

    if depth > 32 {
        debug_panic!("maximum opaque type recursion depth exceeded");

        return ControlFlow::Continue(None);
    }

    match r#type.kind {
        &TypeKind::Generic(Generic { base, arguments: _ })
        | &TypeKind::Apply(Apply {
            base,
            substitutions: _,
        }) => traverse_struct_impl(env, base, fields, depth + 1),
        TypeKind::Union(union_type) => {
            let mut value = None;

            for &variant in union_type.variants {
                let variant_value = traverse_struct_impl(env, variant, fields, depth + 1)?;

                match (value, variant_value) {
                    (None, _) => value = variant_value,
                    (Some(existing), Some(variant)) => {
                        if existing != variant {
                            debug_panic!(
                                "union variant mismatch: existing={:?} variant={:?}",
                                existing,
                                variant
                            );

                            return ControlFlow::Break(());
                        }
                    }
                    (Some(_), None) => {}
                }
            }

            ControlFlow::Continue(value)
        }

        TypeKind::Struct(r#struct) => {
            if let [name, rest @ ..] = fields {
                let field = r#struct.fields.iter().find(|field| field.name == *name);

                field.map_or(ControlFlow::Continue(None), |field| {
                    traverse_struct_impl(env, field.value, rest, depth + 1)
                })
            } else {
                ControlFlow::Continue(Some(vertex))
            }
        }

        &TypeKind::Opaque(OpaqueType {
            name: _,
            repr: base,
        }) if !fields.is_empty() => traverse_struct_impl(env, base, fields, depth + 1),

        TypeKind::Opaque(_)
        | TypeKind::Intersection(_)
        | TypeKind::Primitive(_)
        | TypeKind::Intrinsic(_)
        | TypeKind::Tuple(_)
        | TypeKind::Closure(_)
        | TypeKind::Param(_)
        | TypeKind::Infer(_)
        | TypeKind::Never
        | TypeKind::Unknown => ControlFlow::Continue(fields.is_empty().then_some(vertex)),
    }
}

/// Resolves a sequence of struct field names within `vertex` to the final field's [`TypeId`].
///
/// Returns [`None`] when no field matches. Looks through generics, type applications and unions,
/// whose variants must agree on the resolved type. An empty `fields` resolves `vertex` itself the
/// same way.
pub(crate) fn traverse_struct(
    env: &Environment<'_>,
    vertex: TypeId,
    fields: &[Symbol<'_>],
) -> Option<TypeId> {
    match traverse_struct_impl(env, vertex, fields, 0) {
        ControlFlow::Continue(value) => value,
        ControlFlow::Break(()) => {
            debug_panic!("traverse_struct_impl broke without a value");

            None
        }
    }
}

enum TypeDomain<T> {
    Null,
    Resolved(T),
    Ambiguous,
}

fn resolve_type_domain<T>(
    env: &Environment<'_>,
    type_id: TypeId,
    depth: usize,
    classify_primitive: impl Copy + Fn(PrimitiveType) -> TypeDomain<T>,
) -> TypeDomain<T>
where
    T: Copy + Eq,
{
    if depth > 32 {
        return TypeDomain::Ambiguous;
    }

    match env.r#type(type_id).kind {
        TypeKind::Primitive(primitive) => classify_primitive(*primitive),
        &TypeKind::Opaque(OpaqueType { name: _, repr }) => {
            resolve_type_domain(env, repr, depth + 1, classify_primitive)
        }
        &TypeKind::Apply(Apply {
            base,
            substitutions: _,
        })
        | &TypeKind::Generic(Generic { base, arguments: _ }) => {
            resolve_type_domain(env, base, depth + 1, classify_primitive)
        }
        TypeKind::Union(union_type) => {
            let mut resolved: Option<T> = None;

            for &variant in union_type.variants {
                match resolve_type_domain(env, variant, depth + 1, classify_primitive) {
                    TypeDomain::Null => {}
                    TypeDomain::Ambiguous => return TypeDomain::Ambiguous,
                    TypeDomain::Resolved(domain) => match resolved {
                        None => resolved = Some(domain),
                        Some(existing) if existing == domain => {}
                        Some(_) => return TypeDomain::Ambiguous,
                    },
                }
            }

            resolved.map_or(TypeDomain::Null, TypeDomain::Resolved)
        }
        TypeKind::Never => TypeDomain::Null,
        TypeKind::Struct(_)
        | TypeKind::Tuple(_)
        | TypeKind::Intrinsic(_)
        | TypeKind::Intersection(_)
        | TypeKind::Closure(_)
        | TypeKind::Param(_)
        | TypeKind::Infer(_)
        | TypeKind::Unknown => TypeDomain::Ambiguous,
    }
}

/// Distinguishes boolean from integer operands for MIR bitwise and [`SwitchInt`] operations.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum IntegerType {
    Boolean,
    Integer,
}

impl IntegerType {
    pub(crate) fn of_type(env: &Environment<'_>, type_id: TypeId) -> Option<Self> {
        match resolve_type_domain(env, type_id, 0, |primitive| match primitive {
            PrimitiveType::Boolean => TypeDomain::Resolved(Self::Boolean),
            PrimitiveType::Integer => TypeDomain::Resolved(Self::Integer),
            PrimitiveType::Null => TypeDomain::Null,
            PrimitiveType::Number | PrimitiveType::String => TypeDomain::Ambiguous,
        }) {
            TypeDomain::Resolved(domain) => Some(domain),
            TypeDomain::Null | TypeDomain::Ambiguous => None,
        }
    }

    pub(crate) fn of_operand<'heap>(
        env: &Environment<'heap>,
        body: &Body<'heap>,
        operand: &Operand<'heap>,
    ) -> Option<Self> {
        match operand {
            Operand::Place(place) => Self::of_type(env, place.type_id(&body.local_decls)),
            Operand::Constant(Constant::Int(value)) if value.is_bool() => Some(Self::Boolean),
            Operand::Constant(Constant::Int(_)) => Some(Self::Integer),
            Operand::Constant(Constant::Primitive(Primitive::Boolean(_))) => Some(Self::Boolean),
            Operand::Constant(Constant::Primitive(Primitive::Integer(integer)))
                if integer.as_i128().is_some() =>
            {
                Some(Self::Integer)
            }
            Operand::Constant(
                Constant::Primitive(
                    Primitive::Integer(_)
                    | Primitive::Float(_)
                    | Primitive::String(_)
                    | Primitive::Null,
                )
                | Constant::FnPtr(_)
                | Constant::Unit,
            ) => None,
        }
    }

    pub(crate) const fn of_sql(expression: &Expression) -> Option<Self> {
        match expression.info.r#type {
            ExpressionType::Bool => Some(Self::Boolean),
            ExpressionType::Int4 | ExpressionType::Int8 | ExpressionType::Numeric => {
                Some(Self::Integer)
            }
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Float8
            | ExpressionType::Text { .. }
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonB
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => None,
        }
    }
}

/// Known JSON scalar type shared by two `jsonb` ordering operands.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum ScalarOrderingDomain {
    /// Both operands are JSON numbers and compare as `numeric`.
    Numeric,
    /// Both operands are JSON strings and compare as `text` by code point.
    Text,
    /// Both operands are JSON booleans and compare as `bool`, with `FALSE` before `TRUE`.
    Bool,
}

impl ScalarOrderingDomain {
    pub(crate) fn of_type(env: &Environment<'_>, type_id: TypeId) -> Option<Self> {
        match resolve_type_domain(env, type_id, 0, |primitive| match primitive {
            PrimitiveType::Integer | PrimitiveType::Number => TypeDomain::Resolved(Self::Numeric),
            PrimitiveType::String => TypeDomain::Resolved(Self::Text),
            PrimitiveType::Boolean => TypeDomain::Resolved(Self::Bool),
            PrimitiveType::Null => TypeDomain::Null,
        }) {
            TypeDomain::Resolved(domain) => Some(domain),
            TypeDomain::Null | TypeDomain::Ambiguous => None,
        }
    }

    pub(crate) fn of_operand<'heap>(
        env: &Environment<'heap>,
        body: &Body<'heap>,
        operand: &Operand<'heap>,
    ) -> Option<Self> {
        match operand {
            Operand::Place(place) => Self::of_type(env, place.type_id(&body.local_decls)),
            Operand::Constant(Constant::Int(value)) if value.is_bool() => Some(Self::Bool),
            Operand::Constant(Constant::Int(_)) => Some(Self::Numeric),
            Operand::Constant(Constant::Primitive(Primitive::Boolean(_))) => Some(Self::Bool),
            Operand::Constant(Constant::Primitive(Primitive::Integer(_) | Primitive::Float(_))) => {
                Some(Self::Numeric)
            }
            Operand::Constant(Constant::Primitive(Primitive::String(_))) => Some(Self::Text),
            Operand::Constant(
                Constant::Primitive(Primitive::Null) | Constant::FnPtr(_) | Constant::Unit,
            ) => None,
        }
    }
}

struct Ancestors<'parent> {
    id: TypeId,
    parent: Option<&'parent Self>,
}

impl Ancestors<'_> {
    fn contains(&self, id: TypeId) -> bool {
        let mut current = Some(self);

        while let Some(ancestor) = current {
            if ancestor.id == id {
                return true;
            }

            current = ancestor.parent;
        }

        false
    }
}

/// Reports whether HashQL `null` is a value of `type_id`.
///
/// Looks through opaque types, generics, type applications and the variants of a union.
fn admits_null(env: &Environment<'_>, type_id: TypeId, parent: Option<&Ancestors<'_>>) -> bool {
    // a type that contains itself through opaque types and unions alone has no values beyond
    // those of its other members.
    if parent.is_some_and(|ancestors| ancestors.contains(type_id)) {
        return false;
    }

    let ancestors = Ancestors {
        id: type_id,
        parent,
    };

    match env.r#type(type_id).kind {
        TypeKind::Primitive(primitive) => *primitive == PrimitiveType::Null,
        &TypeKind::Opaque(OpaqueType {
            name: _,
            repr: base,
        })
        | &TypeKind::Generic(Generic { base, arguments: _ })
        | &TypeKind::Apply(Apply {
            base,
            substitutions: _,
        }) => admits_null(env, base, Some(&ancestors)),
        TypeKind::Union(union_type) => union_type
            .variants
            .iter()
            .any(|&variant| admits_null(env, variant, Some(&ancestors))),
        TypeKind::Intersection(_)
        | TypeKind::Struct(_)
        | TypeKind::Tuple(_)
        | TypeKind::Intrinsic(_)
        | TypeKind::Closure(_)
        | TypeKind::Param(_)
        | TypeKind::Infer(_)
        | TypeKind::Never
        | TypeKind::Unknown => false,
    }
}

/// Value that SQL `NULL` stands for in an operand of [`super::compare::equality()`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum NullDomain {
    /// The operand has no value, and a comparison with it evaluates to `NULL`.
    Unknown,
    /// HashQL `null`, the value `jsonb` encodes as `'null'::jsonb`.
    ///
    /// A nullable column stores `null` as `NULL`, and a `jsonb` path evaluates to `NULL` for a key
    /// the object omits.
    Null,
}

impl NullDomain {
    pub(crate) fn of_type(env: &Environment<'_>, type_id: TypeId) -> Self {
        if admits_null(env, type_id, None) {
            Self::Null
        } else {
            Self::Unknown
        }
    }

    pub(crate) fn of_operand<'heap>(
        env: &Environment<'heap>,
        body: &Body<'heap>,
        operand: &Operand<'heap>,
    ) -> Self {
        match operand {
            Operand::Place(place) => Self::of_type(env, place.type_id(&body.local_decls)),
            Operand::Constant(Constant::Primitive(Primitive::Null) | Constant::Unit) => Self::Null,
            Operand::Constant(
                Constant::Int(_)
                | Constant::Primitive(
                    Primitive::Boolean(_)
                    | Primitive::Integer(_)
                    | Primitive::Float(_)
                    | Primitive::String(_),
                )
                | Constant::FnPtr(_),
            ) => Self::Unknown,
        }
    }
}

/// Numeric precision domain chosen for arithmetic and unary negation in SQL.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum ArithmeticDomain {
    ExactNumeric,
    Float8,
}

impl ArithmeticDomain {
    pub(crate) fn of_type(env: &Environment<'_>, type_id: TypeId) -> Self {
        match resolve_type_domain(env, type_id, 0, |primitive| match primitive {
            PrimitiveType::Number => TypeDomain::Resolved(Self::Float8),
            PrimitiveType::Integer => TypeDomain::Resolved(Self::ExactNumeric),
            PrimitiveType::Null => TypeDomain::Null,
            PrimitiveType::String | PrimitiveType::Boolean => TypeDomain::Ambiguous,
        }) {
            TypeDomain::Resolved(domain) => domain,
            TypeDomain::Null | TypeDomain::Ambiguous => Self::ExactNumeric,
        }
    }

    pub(crate) fn of_operand<'heap>(
        env: &Environment<'heap>,
        body: &Body<'heap>,
        operand: &Operand<'heap>,
    ) -> Self {
        match operand {
            Operand::Place(place) => Self::of_type(env, place.type_id(&body.local_decls)),
            Operand::Constant(Constant::Primitive(Primitive::Float(_))) => Self::Float8,
            Operand::Constant(Constant::Primitive(Primitive::Integer(integer)))
                if integer.as_i128().is_none() =>
            {
                Self::Float8
            }
            Operand::Constant(
                Constant::Int(_)
                | Constant::Primitive(
                    Primitive::Integer(_)
                    | Primitive::Boolean(_)
                    | Primitive::String(_)
                    | Primitive::Null,
                )
                | Constant::FnPtr(_)
                | Constant::Unit,
            ) => Self::ExactNumeric,
        }
    }
}

#[cfg(test)]
mod tests {
    use hash_graph_postgres_store::store::postgres::query::{Constant, Expression, PostgresType};
    use hashql_core::{
        heap::{Heap, SymbolAllocator as _},
        symbol::sym,
        r#type::{TypeBuilder, builder::lazy, environment::Environment},
        value::{Integer, Primitive},
    };
    use hashql_mir::{
        body::{constant, operand::Operand},
        builder::body,
        intern::Interner,
    };

    use super::{ArithmeticDomain, IntegerType, NullDomain, ScalarOrderingDomain};

    #[test]
    fn integer_domain_unions_and_opaques() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let types = TypeBuilder::synthetic(&env);

        let nullable_bool = types.union([types.boolean(), types.null()]);
        let nullable_int = types.union([types.integer(), types.null()]);
        let mixed_int_bool = types.union([types.integer(), types.boolean()]);
        let opaque_int = types.opaque(
            sym::path::graph::types::knowledge::entity::Entity,
            nullable_int,
        );

        assert_eq!(
            IntegerType::of_type(&env, nullable_bool),
            Some(IntegerType::Boolean)
        );
        assert_eq!(
            IntegerType::of_type(&env, opaque_int),
            Some(IntegerType::Integer)
        );
        assert_eq!(IntegerType::of_type(&env, mixed_int_bool), None);
        assert_eq!(IntegerType::of_type(&env, types.null()), None);
    }

    #[test]
    fn integer_domain_sql_expressions() {
        assert_eq!(
            IntegerType::of_sql(&Expression::from(Constant::Boolean(true))),
            Some(IntegerType::Boolean)
        );
        assert_eq!(
            IntegerType::of_sql(&Expression::from(Constant::U32(7))),
            Some(IntegerType::Integer)
        );
        assert_eq!(
            IntegerType::of_sql(&Expression::from(Constant::U32(7)).cast(PostgresType::Float8)),
            None
        );
    }

    #[test]
    fn integer_domain_wide_integer_operands() {
        let heap = Heap::new();
        let interner = Interner::new(&heap);
        let env = Environment::new(&heap);
        let mir_body = body!(interner, env; fn@0/0 -> Bool {
            decl flag: Bool;

            bb0() {
                flag = load true;
                return flag;
            }
        });

        let max_i128 = Operand::Constant(constant::Constant::Primitive(Primitive::Integer(
            Integer::new_unchecked(heap.alloc_symbol("170141183460469231731687303715884105727")),
        )));
        let over_i128 = Operand::Constant(constant::Constant::Primitive(Primitive::Integer(
            Integer::new_unchecked(heap.alloc_symbol("170141183460469231731687303715884105728")),
        )));

        assert_eq!(
            IntegerType::of_operand(&env, &mir_body, &max_i128),
            Some(IntegerType::Integer)
        );
        assert_eq!(IntegerType::of_operand(&env, &mir_body, &over_i128), None);
    }

    #[test]
    fn ordering_domain_unions() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let types = TypeBuilder::synthetic(&env);

        let numeric_union = types.union([types.integer(), types.number(), types.null()]);
        let nullable_string = types.union([types.string(), types.null()]);
        let mismatched = types.union([types.string(), types.integer()]);

        assert_eq!(
            ScalarOrderingDomain::of_type(&env, numeric_union),
            Some(ScalarOrderingDomain::Numeric)
        );
        assert_eq!(
            ScalarOrderingDomain::of_type(&env, nullable_string),
            Some(ScalarOrderingDomain::Text)
        );
        assert_eq!(ScalarOrderingDomain::of_type(&env, mismatched), None);
    }

    #[test]
    fn arithmetic_domain_unions() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let types = TypeBuilder::synthetic(&env);

        let nullable_number = types.union([types.number(), types.null()]);
        let mixed_number_int = types.union([types.number(), types.integer()]);

        assert_eq!(
            ArithmeticDomain::of_type(&env, nullable_number),
            ArithmeticDomain::Float8
        );
        assert_eq!(
            ArithmeticDomain::of_type(&env, mixed_number_int),
            ArithmeticDomain::ExactNumeric
        );
        assert_eq!(
            ArithmeticDomain::of_type(&env, types.unknown()),
            ArithmeticDomain::ExactNumeric
        );
    }

    #[test]
    fn null_domain_below_opaques() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let types = TypeBuilder::synthetic(&env);

        let mut nullable = types.union([types.string(), types.null()]);
        let mut string = types.string();

        for _ in 0..64 {
            nullable = types.opaque("Box", nullable);
            string = types.opaque("Box", string);
        }

        assert_eq!(NullDomain::of_type(&env, nullable), NullDomain::Null);
        assert_eq!(NullDomain::of_type(&env, string), NullDomain::Unknown);
    }

    /// `newtype Chain = Chain | Null`: every value is some number of `Chain` around `null`.
    #[test]
    fn null_domain_of_recursive_opaque() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let types = TypeBuilder::synthetic(&env);

        let null = types.null();
        let chain = types.opaque(
            "Chain",
            lazy(|chain, types| types.union([chain.value(), null])),
        );
        let string = types.string();
        let endless = types.opaque(
            "Endless",
            lazy(|endless, types| types.union([endless.value(), string])),
        );

        assert_eq!(NullDomain::of_type(&env, chain), NullDomain::Null);
        assert_eq!(NullDomain::of_type(&env, endless), NullDomain::Unknown);
    }
}
