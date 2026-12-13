use hashql_core::r#type::{
    TypeId,
    environment::Environment,
    kind::{Apply, Generic, OpaqueType, PrimitiveType, TypeKind, UnionType},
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

/// The JSON scalar types that the values of a type serialize to in jsonb.
///
/// jsonb keeps the value that an opaque type wraps and drops the name of the type. Types whose sets
/// are disjoint have no JSON value in common. A JSON value therefore decodes as at most one of
/// them, and jsonb never compares a value of one as equal to a value of another.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct JsonKindSet(u8);

impl JsonKindSet {
    pub const BOOLEAN: Self = Self(0b0010);
    pub const EMPTY: Self = Self(0);
    pub const NULL: Self = Self(0b0001);
    /// `Integer` and `Number` both serialize to a JSON number.
    pub const NUMBER: Self = Self(0b0100);
    pub const STRING: Self = Self(0b1000);

    #[must_use]
    pub const fn contains(self, other: Self) -> bool {
        self.0 & other.0 == other.0 && other.0 != 0
    }

    #[must_use]
    pub const fn union(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    #[must_use]
    pub const fn is_disjoint(self, other: Self) -> bool {
        self.0 & other.0 == 0
    }

    const fn from_primitive(primitive: PrimitiveType) -> Self {
        match primitive {
            PrimitiveType::Null => Self::NULL,
            PrimitiveType::Boolean => Self::BOOLEAN,
            PrimitiveType::Integer | PrimitiveType::Number => Self::NUMBER,
            PrimitiveType::String => Self::STRING,
        }
    }

    /// Returns the JSON scalar types that the values of `id` serialize to.
    ///
    /// The set is the union over the primitive types that `id` reaches through opaque types and
    /// unions. Returns `None` when `id` reaches any other type that way, such as a struct, a list
    /// or an unresolved type.
    #[must_use]
    pub fn of(env: &Environment<'_>, id: TypeId) -> Option<Self> {
        Self::collect(env, id, None)
    }

    fn collect(env: &Environment<'_>, id: TypeId, parent: Option<&Ancestors<'_>>) -> Option<Self> {
        // A type that contains itself through opaque types and unions alone has no values beyond
        // those of its other members.
        if parent.is_some_and(|ancestors| ancestors.contains(id)) {
            return Some(Self::EMPTY);
        }

        let ancestors = Ancestors { id, parent };

        match env.r#type(id).kind {
            &TypeKind::Primitive(primitive) => Some(Self::from_primitive(primitive)),
            &TypeKind::Opaque(OpaqueType { repr: base, .. })
            | &TypeKind::Apply(Apply { base, .. })
            | &TypeKind::Generic(Generic { base, .. }) => {
                Self::collect(env, base, Some(&ancestors))
            }
            TypeKind::Union(UnionType { variants }) => {
                variants.iter().try_fold(Self::EMPTY, |kinds, &variant| {
                    Self::collect(env, variant, Some(&ancestors))
                        .map(|variant| kinds.union(variant))
                })
            }
            TypeKind::Never => Some(Self::EMPTY),
            TypeKind::Intersection(_)
            | TypeKind::Struct(_)
            | TypeKind::Tuple(_)
            | TypeKind::Intrinsic(_)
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
            builder::{TypeBuilder, lazy},
            environment::Environment,
        },
    };

    use super::JsonKindSet;

    #[test]
    fn of_primitive() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        assert_eq!(
            JsonKindSet::of(&env, builder.null()),
            Some(JsonKindSet::NULL)
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.boolean()),
            Some(JsonKindSet::BOOLEAN)
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.integer()),
            Some(JsonKindSet::NUMBER)
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.number()),
            Some(JsonKindSet::NUMBER)
        );
        assert_eq!(
            JsonKindSet::of(&env, builder.string()),
            Some(JsonKindSet::STRING)
        );
    }

    #[test]
    fn of_nested_opaque() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        let uuid = builder.opaque("Uuid", builder.string());
        let draft_id = builder.opaque("DraftId", uuid);

        assert_eq!(JsonKindSet::of(&env, draft_id), Some(JsonKindSet::STRING));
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
            Some(
                JsonKindSet::STRING
                    .union(JsonKindSet::NULL)
                    .union(JsonKindSet::NUMBER)
            )
        );
    }

    #[test]
    fn of_composite() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        let pair = builder.tuple([builder.integer(), builder.string()]);
        let wrapped = builder.opaque("Pair", pair);

        assert_eq!(JsonKindSet::of(&env, pair), None);
        assert_eq!(
            JsonKindSet::of(&env, builder.union([wrapped, builder.null()])),
            None
        );
        assert_eq!(JsonKindSet::of(&env, builder.unknown()), None);
    }

    #[test]
    fn of_never() {
        let heap = Heap::new();
        let env = Environment::new(&heap);
        let builder = TypeBuilder::synthetic(&env);

        assert_eq!(
            JsonKindSet::of(&env, builder.never()),
            Some(JsonKindSet::EMPTY)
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

        assert_eq!(JsonKindSet::of(&env, chain), Some(JsonKindSet::NULL));
    }
}
