use core::{
    cmp::{Ordering, Reverse},
    num::NonZero,
};

use crate::store::postgres::query::{
    BinaryOperator, Collation, Constant, Expression, ExpressionKind, PostgresType,
};

/// Signed or unsigned integer constant spanning `i128::MIN..=u128::MAX`.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum IntegerConstant {
    /// Negative integer stored by reversed magnitude so larger magnitudes sort smaller.
    Negative(Reverse<NonZero<u128>>),
    NonNegative(u128),
}

impl IntegerConstant {
    const fn from_signed(value: i128) -> Self {
        match NonZero::new(value.unsigned_abs()) {
            Some(magnitude) if value < 0 => Self::Negative(Reverse(magnitude)),
            Some(_) | None => Self::NonNegative(value.unsigned_abs()),
        }
    }

    fn from_constant(constant: &Constant) -> Option<Self> {
        match *constant {
            Constant::U32(value) => Some(Self::NonNegative(u128::from(value))),
            Constant::U128(value) => Some(Self::NonNegative(value)),
            Constant::I128(value) => Some(Self::from_signed(value)),
            Constant::Null | Constant::Boolean(_) | Constant::Text(_) | Constant::JsonNull => None,
        }
    }

    /// Reports whether this integer fits in `T`.
    fn fits<T: TryFrom<i128> + TryFrom<u128>>(self) -> bool {
        match self {
            Self::Negative(Reverse(magnitude)) => 0_i128
                .checked_sub_unsigned(magnitude.get())
                .is_some_and(|value| T::try_from(value).is_ok()),
            Self::NonNegative(value) => T::try_from(value).is_ok(),
        }
    }
}

/// Static text constant paired with its outermost `COLLATE` clause, if any.
struct TextConstant {
    value: &'static str,
    collation: Option<Collation>,
}

impl TextConstant {
    /// Extracts the text constant from `expression`, looking through `text` casts and `COLLATE`.
    fn of(mut expression: &Expression) -> Option<Self> {
        let mut collation = None;

        while let ExpressionKind::Grouped(inner)
        | ExpressionKind::Cast(inner, PostgresType::Text)
        | ExpressionKind::Collate(inner, _) = &expression.kind
        {
            // outermost `COLLATE` wins.
            if let ExpressionKind::Collate(_, stated) = &expression.kind {
                collation = collation.or(Some(*stated));
            }

            expression = inner;
        }

        if let ExpressionKind::Constant(Constant::Text(text)) = expression.kind {
            Some(Self {
                value: text.as_str(),
                collation,
            })
        } else {
            None
        }
    }

    /// Compares `self` and `other` if either carries an explicit collation.
    fn ordering(&self, other: &Self) -> Option<Ordering> {
        match self.collation.or(other.collation)? {
            // `"C"` collation compares UTF-8 byte order, matching Rust's `str::cmp`.
            // - https://www.postgresql.org/docs/current/collation.html#COLLATION-MANAGING-STANDARD
            Collation::C => Some(self.value.cmp(other.value)),
        }
    }
}

/// Comparison subset of [`BinaryOperator`].
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Comparison {
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

impl Comparison {
    pub(super) const fn from_operator(operator: BinaryOperator) -> Option<Self> {
        match operator {
            BinaryOperator::Equal => Some(Self::Equal),
            BinaryOperator::NotEqual => Some(Self::NotEqual),
            BinaryOperator::Less => Some(Self::Less),
            BinaryOperator::LessOrEqual => Some(Self::LessOrEqual),
            BinaryOperator::Greater => Some(Self::Greater),
            BinaryOperator::GreaterOrEqual => Some(Self::GreaterOrEqual),
            BinaryOperator::Add
            | BinaryOperator::Subtract
            | BinaryOperator::Multiply
            | BinaryOperator::Divide
            | BinaryOperator::Modulo
            | BinaryOperator::In
            | BinaryOperator::RegexMatch
            | BinaryOperator::BitwiseAnd
            | BinaryOperator::BitwiseOr
            | BinaryOperator::JsonAccess
            | BinaryOperator::JsonAccessAsText
            | BinaryOperator::JsonDelete
            | BinaryOperator::TimeIntervalContainsTimestamp
            | BinaryOperator::ArrayContains
            | BinaryOperator::Overlap
            | BinaryOperator::HammingDistance => None,
        }
    }

    /// Returns whether this comparison holds for `ordering`.
    pub(super) const fn holds(self, ordering: Ordering) -> bool {
        match self {
            Self::Equal => ordering.is_eq(),
            Self::NotEqual => ordering.is_ne(),
            Self::Less => ordering.is_lt(),
            Self::LessOrEqual => ordering.is_le(),
            Self::Greater => ordering.is_gt(),
            Self::GreaterOrEqual => ordering.is_ge(),
        }
    }

    /// Extracts an [`IntegerConstant`] from `expression`, looking through valid integer casts.
    fn integer(expression: &Expression) -> Option<IntegerConstant> {
        let (constant, target) =
            if let ExpressionKind::Cast(inner, target) = &expression.ungrouped().kind {
                (inner.as_constant()?, Some(target))
            } else {
                (expression.as_constant()?, None)
            };

        let integer = IntegerConstant::from_constant(constant)?;

        let fits = match target {
            None | Some(PostgresType::Numeric) => true,
            Some(PostgresType::Int4) => integer.fits::<i32>(),
            Some(PostgresType::Int8) => integer.fits::<i64>(),
            Some(_) => false,
        };

        fits.then_some(integer)
    }

    /// Evaluates this comparison statically when both operands are supported constants.
    ///
    /// ```sql
    /// TRUE = FALSE          => FALSE
    /// 'a' = 'b'             => FALSE  -- equality under any deterministic collation
    /// 'a' COLLATE "C" < 'b' => TRUE   -- ordering only when a collation is explicit
    /// 1 < 2                 => TRUE   -- integers, including valid int4/int8/numeric casts
    /// ```
    pub(super) fn evaluate(self, left: &Expression, right: &Expression) -> Option<bool> {
        // TRUE = FALSE => FALSE
        if let (Some(&Constant::Boolean(left)), Some(&Constant::Boolean(right))) =
            (left.as_constant(), right.as_constant())
        {
            return Some(self.holds(left.cmp(&right)));
        }

        if let (Some(left), Some(right)) = (TextConstant::of(left), TextConstant::of(right)) {
            // 'a' = 'b' => FALSE
            // deterministic collations compare strings equal iff their bytes match.
            // - https://www.postgresql.org/docs/current/collation.html#COLLATION-NONDETERMINISTIC
            if matches!(self, Self::Equal | Self::NotEqual) {
                return Some((left.value == right.value) == (self == Self::Equal));
            }

            // 'a' COLLATE "C" < 'b' => TRUE
            // text ordering depends on collation, so only fold when a collation is explicit.
            return left.ordering(&right).map(|ordering| self.holds(ordering));
        }

        // 1 < 2 => TRUE
        if let (Some(left), Some(right)) = (Self::integer(left), Self::integer(right)) {
            return Some(self.holds(left.cmp(&right)));
        }

        None
    }
}
