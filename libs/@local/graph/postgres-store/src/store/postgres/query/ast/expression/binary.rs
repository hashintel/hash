use core::fmt::{self, Write as _};

use crate::store::postgres::query::{
    CatalogType, Expression, ExpressionType, Operator, OperatorName, ScalarType, Transpile,
};

/// Binary SQL operator in a [`BinaryExpression`].
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[expect(
    clippy::doc_paragraphs_missing_punctuation,
    reason = "The documentation is only the transpiled symbols"
)]
pub enum BinaryOperator {
    // comparison
    /// `<lhs> = <rhs>`
    Equal,
    /// `<lhs> != <rhs>`
    NotEqual,
    /// `<lhs> > <rhs>`
    Greater,
    /// `<lhs> >= <rhs>`
    GreaterOrEqual,
    /// `<lhs> < <rhs>`
    Less,
    /// `<lhs> <= <rhs>`
    LessOrEqual,
    /// `<lhs> = ANY(<rhs>)`
    In,
    /// `<lhs> ~ <rhs>`
    RegexMatch,

    // arithmetic
    /// `<lhs> + <rhs>`
    Add,
    /// `<lhs> - <rhs>`
    Subtract,
    /// `<lhs> * <rhs>`
    Multiply,
    /// `<lhs> / <rhs>`
    Divide,
    /// `<lhs> % <rhs>`
    Modulo,

    // bitwise
    /// `<lhs> & <rhs>`
    BitwiseAnd,
    /// `<lhs> | <rhs>`
    BitwiseOr,

    // json
    /// `<lhs> -> <rhs>`
    JsonAccess,
    /// `<lhs> ->> <rhs>`
    JsonAccessAsText,
    /// `<lhs> - <rhs>`
    JsonDelete,

    // domain-specific
    /// `<lhs> @> <rhs>::TIMESTAMPTZ`
    TimeIntervalContainsTimestamp,
    /// `<lhs> @> <rhs>`
    ArrayContains,
    /// `<lhs> && <rhs>`
    Overlap,
    /// `<lhs> <~> <rhs>`
    HammingDistance,
}

impl BinaryOperator {
    /// Returns the [`OperatorName`] used to resolve this operator.
    #[must_use]
    pub const fn name(self) -> OperatorName {
        match self {
            Self::Equal => OperatorName::Equal,
            Self::NotEqual => OperatorName::NotEqual,
            Self::Greater => OperatorName::Greater,
            Self::GreaterOrEqual => OperatorName::GreaterOrEqual,
            Self::Less => OperatorName::Less,
            Self::LessOrEqual => OperatorName::LessOrEqual,
            Self::In => OperatorName::In,
            Self::RegexMatch => OperatorName::RegexMatch,
            Self::Add => OperatorName::Add,
            Self::Subtract | Self::JsonDelete => OperatorName::Subtract,
            Self::Multiply => OperatorName::Multiply,
            Self::Divide => OperatorName::Divide,
            Self::Modulo => OperatorName::Modulo,
            Self::BitwiseAnd => OperatorName::BitwiseAnd,
            Self::BitwiseOr => OperatorName::BitwiseOr,
            Self::JsonAccess => OperatorName::JsonAccess,
            Self::JsonAccessAsText => OperatorName::JsonAccessAsText,
            Self::TimeIntervalContainsTimestamp | Self::ArrayContains => OperatorName::Contains,
            Self::Overlap => OperatorName::Overlap,
            Self::HammingDistance => OperatorName::HammingDistance,
        }
    }

    /// Looks up how Postgres resolves this operator for operands of types `left` and `right`.
    ///
    /// Returns `None` when either operand has [`ExpressionType::Unknown`] or Postgres rejects the
    /// combination.
    #[must_use]
    pub fn resolve(
        self,
        left: &ExpressionType,
        right: &ExpressionType,
    ) -> Option<&'static Operator> {
        const TIMESTAMPTZ: CatalogType = CatalogType {
            scalar: ScalarType::TimestampTz,
            array: false,
        };

        // outer `None` means `Unknown` (abort lookup); inner `None` means `Untyped` (pass to
        // `Operator::resolve`).
        let operand = |r#type: &ExpressionType| {
            if matches!(r#type, ExpressionType::Untyped) {
                Some(None)
            } else {
                r#type.to_catalog_type().map(Some)
            }
        };

        let right = if self == Self::TimeIntervalContainsTimestamp {
            // `TimeIntervalContainsTimestamp` transpiles with `::TIMESTAMPTZ` on its right operand.
            Some(TIMESTAMPTZ)
        } else {
            operand(right)?
        };

        Operator::resolve(self.name(), operand(left)?, right)
    }

    fn transpile(self, fmt: &mut fmt::Formatter) -> fmt::Result {
        let string = match self {
            Self::Equal => " = ",
            Self::NotEqual => " != ",
            Self::Greater => " > ",
            Self::GreaterOrEqual => " >= ",
            Self::Less => " < ",
            Self::LessOrEqual => " <= ",
            Self::In => " = ANY(",
            Self::RegexMatch => " ~ ",
            Self::Add => " + ",
            Self::Subtract | Self::JsonDelete => " - ",
            Self::Multiply => " * ",
            Self::Divide => " / ",
            Self::Modulo => " % ",
            Self::BitwiseAnd => " & ",
            Self::BitwiseOr => " | ",
            Self::JsonAccess => " -> ",
            Self::JsonAccessAsText => " ->> ",
            Self::TimeIntervalContainsTimestamp | Self::ArrayContains => " @> ",
            Self::Overlap => " && ",
            Self::HammingDistance => " <~> ",
        };
        fmt.write_str(string)
    }

    fn transpile_post(self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::In => fmt.write_char(')'),
            Self::TimeIntervalContainsTimestamp => fmt.write_str("::TIMESTAMPTZ"),
            Self::Equal
            | Self::NotEqual
            | Self::Greater
            | Self::GreaterOrEqual
            | Self::Less
            | Self::LessOrEqual
            | Self::Add
            | Self::Subtract
            | Self::Multiply
            | Self::Divide
            | Self::Modulo
            | Self::BitwiseAnd
            | Self::BitwiseOr
            | Self::JsonAccess
            | Self::JsonAccessAsText
            | Self::JsonDelete
            | Self::ArrayContains
            | Self::Overlap
            | Self::RegexMatch
            | Self::HammingDistance => Ok(()),
        }
    }
}

/// Binary operator expression (`<left> <op> <right>`).
#[derive(Debug, Clone, PartialEq)]
pub struct BinaryExpression {
    pub op: BinaryOperator,
    pub left: Box<Expression>,
    pub right: Box<Expression>,
    pub operator: Option<&'static Operator>,
}

impl BinaryExpression {
    /// Builds `<left> <op> <right>` and resolves [`Self::operator`].
    #[must_use]
    pub fn new(op: BinaryOperator, left: Box<Expression>, right: Box<Expression>) -> Self {
        let operator = op.resolve(&left.info.r#type, &right.info.r#type);

        Self {
            op,
            left,
            right,
            operator,
        }
    }
}

impl Transpile for BinaryExpression {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        self.left.transpile(fmt)?;
        self.op.transpile(fmt)?;
        self.right.transpile(fmt)?;
        self.op.transpile_post(fmt)
    }
}
