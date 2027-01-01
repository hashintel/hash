use hashql_core::{
    id::bit_vec::{BitRelations as _, FiniteBitSet},
    r#type::{
        TypeId,
        environment::Environment,
        kind::{
            Apply, Generic, IntrinsicType, OpaqueType, PrimitiveType, TupleType, TypeKind,
            UnionType,
        },
    },
};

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

#[derive(Debug, Copy, Clone, hashql_core::id::Id)]
#[id(const)]
pub(crate) enum JsonKind {
    Null,
    Boolean,
    Number,
    String,
    Array,
    Object,
}

const impl From<PrimitiveType> for JsonKind {
    fn from(primitive: PrimitiveType) -> Self {
        match primitive {
            PrimitiveType::Null => Self::Null,
            PrimitiveType::Boolean => Self::Boolean,
            PrimitiveType::Integer | PrimitiveType::Number => Self::Number,
            PrimitiveType::String => Self::String,
        }
    }
}

/// JSON types that values of a HashQL type serialize to in `jsonb`.
///
/// `jsonb` keeps the value an opaque type wraps and drops the type's name. Types with disjoint
/// sets share no JSON value. A JSON value decodes as at most one of them, and `jsonb` never
/// compares a value of one equal to a value of another.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct JsonKindSet(FiniteBitSet<JsonKind, u8>);

impl JsonKindSet {
    #[must_use]
    pub const fn empty() -> Self {
        Self::from_slice(&[])
    }

    #[must_use]
    const fn from_slice(kinds: &[JsonKind]) -> Self {
        Self(FiniteBitSet::from_slice(kinds))
    }

    /// Collects the JSON types that values of `id` serialize to.
    ///
    /// Unions the types reachable from `id` through opaque types and unions. Structs and dicts
    /// serialize to objects, while lists and tuples serialize to arrays. The empty tuple (`()`)
    /// counts as both `null` and an array because it serializes to `null` and also decodes from
    /// `[]`. Yields `None` when `id` reaches a closure, an intersection, or an unresolved type.
    #[must_use]
    pub fn of(env: &Environment<'_>, id: TypeId) -> Option<Self> {
        Self::collect(env, id, None)
    }

    #[must_use]
    pub const fn contains(self, other: Self) -> bool {
        self.0.is_superset(&other.0)
    }

    #[must_use]
    pub const fn union(mut self, other: Self) -> Self {
        self.0.union(&other.0);
        self
    }

    #[must_use]
    pub const fn is_disjoint(mut self, other: Self) -> bool {
        self.0.intersect(&other.0);
        self.0.is_empty()
    }

    fn collect(env: &Environment<'_>, id: TypeId, parent: Option<&Ancestors<'_>>) -> Option<Self> {
        // revisiting a type through opaque types and unions can't reach any new JSON type.
        if parent.is_some_and(|ancestors| ancestors.contains(id)) {
            return Some(Self::empty());
        }

        let ancestors = Ancestors { id, parent };

        match env.r#type(id).kind {
            &TypeKind::Primitive(primitive) => Some(Self::from_slice(&[primitive.into()])),
            &TypeKind::Opaque(OpaqueType { repr: base, .. })
            | &TypeKind::Apply(Apply { base, .. })
            | &TypeKind::Generic(Generic { base, .. }) => {
                Self::collect(env, base, Some(&ancestors))
            }
            TypeKind::Union(UnionType { variants }) => {
                variants.iter().try_fold(Self::empty(), |kinds, &variant| {
                    Self::collect(env, variant, Some(&ancestors))
                        .map(|variant| kinds.union(variant))
                })
            }
            TypeKind::Never => Some(Self::empty()),
            TypeKind::Tuple(TupleType { fields }) if fields.is_empty() => {
                Some(Self::from_slice(&[JsonKind::Null, JsonKind::Array]))
            }
            TypeKind::Tuple(_) | TypeKind::Intrinsic(IntrinsicType::List(_)) => {
                Some(Self::from_slice(&[JsonKind::Array]))
            }
            TypeKind::Struct(_) | TypeKind::Intrinsic(IntrinsicType::Dict(_)) => {
                Some(Self::from_slice(&[JsonKind::Object]))
            }
            TypeKind::Intersection(_)
            | TypeKind::Closure(_)
            | TypeKind::Param(_)
            | TypeKind::Infer(_)
            | TypeKind::Unknown => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use hashql_core::{
        heap::Heap,
        r#type::{
            TypeId,
            builder::{TypeBuilder, lazy},
            environment::Environment,
        },
    };

    use super::{JsonKind, JsonKindSet};

    #[test]
    fn of_primitive() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        assert_eq!(
            JsonKindSet::of(&env, builder.null()),
            Some(JsonKindSet::from_slice(&[JsonKind::Null]))
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.boolean()),
            Some(JsonKindSet::from_slice(&[JsonKind::Boolean]))
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.integer()),
            Some(JsonKindSet::from_slice(&[JsonKind::Number]))
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.number()),
            Some(JsonKindSet::from_slice(&[JsonKind::Number]))
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.string()),
            Some(JsonKindSet::from_slice(&[JsonKind::String]))
        );
    }

    #[test]
    fn of_nested_opaque() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        let uuid = builder.opaque("Uuid", builder.string());
        let draft_id = builder.opaque("DraftId", uuid);

        assert_eq!(
            JsonKindSet::of(&env, draft_id),
            Some(JsonKindSet::from_slice(&[JsonKind::String]))
        );
    }

    #[test]
    fn of_union_in_opaque() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        let none = builder.opaque("None", builder.null());
        let some = builder.opaque("Some", builder.string());
        let outer = builder.opaque("Some", builder.union([some, none]));

        assert_eq!(
            JsonKindSet::of(&env, builder.union([outer, builder.integer()])),
            Some(JsonKindSet::from_slice(&[
                JsonKind::String,
                JsonKind::Null,
                JsonKind::Number,
            ]))
        );
    }

    #[test]
    fn of_composite() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        let array = Some(JsonKindSet::from_slice(&[JsonKind::Array]));
        let object = Some(JsonKindSet::from_slice(&[JsonKind::Object]));

        let pair = builder.tuple([builder.integer(), builder.string()]);
        let wrapped = builder.opaque("Pair", pair);

        assert_eq!(JsonKindSet::of(&env, pair), array);
        assert_eq!(
            JsonKindSet::of(&env, builder.list(builder.integer())),
            array
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.r#struct([("a", builder.integer())])),
            object
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.dict(builder.string(), builder.integer())),
            object
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.union([wrapped, builder.null()])),
            Some(JsonKindSet::from_slice(&[JsonKind::Array, JsonKind::Null]))
        );
    }

    /// Unit serializes to `null` and also decodes from `[]`.
    #[test]
    fn of_empty_tuple() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        assert_eq!(
            JsonKindSet::of(&env, builder.tuple([] as [TypeId; 0])),
            Some(JsonKindSet::from_slice(&[JsonKind::Null, JsonKind::Array]))
        );
    }

    #[test]
    fn of_unresolved() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        assert_eq!(JsonKindSet::of(&env, builder.unknown()), None);
        assert_eq!(
            JsonKindSet::of(
                &env,
                builder.union([builder.opaque("Id", builder.string()), builder.unknown()])
            ),
            None
        );
    }

    #[test]
    fn of_never() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        assert_eq!(
            JsonKindSet::of(&env, builder.never()),
            Some(JsonKindSet::empty())
        );
    }

    /// `newtype Chain = Chain | Null`: every value is some number of `Chain` around `null`.
    #[test]
    fn of_recursive_opaque() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        let null = builder.null();
        let chain = builder.opaque(
            "Chain",
            lazy(|chain, builder| builder.union([chain.value(), null])),
        );

        assert_eq!(
            JsonKindSet::of(&env, chain),
            Some(JsonKindSet::from_slice(&[JsonKind::Null]))
        );
    }
}
