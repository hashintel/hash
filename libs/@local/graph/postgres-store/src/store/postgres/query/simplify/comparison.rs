use core::{
    cmp::{Ordering, Reverse},
    num::NonZero,
};

use crate::store::postgres::query::{
    BinaryOperator, Collation, Constant, Expression, ExpressionKind, PostgresType,
};

/// An integer between `i128::MIN` and `u128::MAX`, the range of the integer [`Constant`]s.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum IntegerConstant {
    /// An integer below zero by its magnitude, where the larger magnitude is the lesser integer.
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

    /// Reports whether `T` holds this integer.
    fn fits<T: TryFrom<i128> + TryFrom<u128>>(self) -> bool {
        match self {
            Self::Negative(Reverse(magnitude)) => 0_i128
                .checked_sub_unsigned(magnitude.get())
                .is_some_and(|value| T::try_from(value).is_ok()),
            Self::NonNegative(value) => T::try_from(value).is_ok(),
        }
    }
}

/// A text constant and the collation that a `COLLATE` around it states.
struct TextConstant {
    value: &'static str,
    collation: Option<Collation>,
}

impl TextConstant {
    /// Returns the text constant `expression` evaluates to, looking through casts to `text`.
    fn of(mut expression: &Expression) -> Option<Self> {
        let mut collation = None;

        while let ExpressionKind::Grouped(inner)
        | ExpressionKind::Cast(inner, PostgresType::Text)
        | ExpressionKind::Collate(inner, _) = &expression.kind
        {
            // the outermost `COLLATE` is the one that applies.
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

    /// Returns the order of `self` and `other`, if a collation that either states decides it.
    fn ordering(&self, other: &Self) -> Option<Ordering> {
        match self.collation.or(other.collation)? {
            // `"C"` orders text by the bytes of its encoding, as `str` does for UTF-8.
            // - https://www.postgresql.org/docs/current/collation.html#COLLATION-MANAGING-STANDARD
            Collation::C => Some(self.value.cmp(other.value)),
        }
    }
}

/// A [`BinaryOperator`] that compares its operands.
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

    /// Returns the result of this comparison for operands in the given `ordering`.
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

    /// Returns the integer constant `expression` evaluates to.
    ///
    /// A cast is looked through if the integer fits its target type.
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

    /// Evaluates this comparison if `left` and `right` are constants it can decide.
    pub(super) fn evaluate(self, left: &Expression, right: &Expression) -> Option<bool> {
        // TRUE = FALSE => FALSE
        if let (Some(&Constant::Boolean(left)), Some(&Constant::Boolean(right))) =
            (left.as_constant(), right.as_constant())
        {
            return Some(self.holds(left.cmp(&right)));
        }

        if let (Some(left), Some(right)) = (TextConstant::of(left), TextConstant::of(right)) {
            // 'a' = 'b' => FALSE
            //
            // two texts are equal exactly when their bytes are, under every deterministic
            // collation.
            // - https://www.postgresql.org/docs/current/collation.html#COLLATION-NONDETERMINISTIC
            if matches!(self, Self::Equal | Self::NotEqual) {
                return Some((left.value == right.value) == (self == Self::Equal));
            }

            // 'a' COLLATE "C" < 'b' => TRUE
            //
            // the order of two texts depends on their collation, and is decided where one is
            // stated.
            return left.ordering(&right).map(|ordering| self.holds(ordering));
        }

        // 1 < 2 => TRUE
        if let (Some(left), Some(right)) = (Self::integer(left), Self::integer(right)) {
            return Some(self.holds(left.cmp(&right)));
        }

        None
    }
}
