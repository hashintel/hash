use core::fmt::{self, Write as _};

use crate::store::postgres::query::{
    Expression, ExpressionKind, ExpressionType, Operator, OperatorName, Transpile,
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
    /// `<lhs> = ANY(<rhs>)`, for an array `<rhs>`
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

    // concatenation
    /// `<lhs> || <rhs>`
    Concatenate,

    // domain-specific
    /// `<lhs> @> <rhs>`
    Contains,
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
            Self::Subtract => OperatorName::Subtract,
            Self::Multiply => OperatorName::Multiply,
            Self::Divide => OperatorName::Divide,
            Self::Modulo => OperatorName::Modulo,
            Self::BitwiseAnd => OperatorName::BitwiseAnd,
            Self::BitwiseOr => OperatorName::BitwiseOr,
            Self::JsonAccess => OperatorName::JsonAccess,
            Self::JsonAccessAsText => OperatorName::JsonAccessAsText,
            Self::Concatenate => OperatorName::Concatenate,
            Self::Contains => OperatorName::Contains,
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
        ExpressionType::resolve_operator(self.name(), left, right)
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
            Self::Subtract => " - ",
            Self::Multiply => " * ",
            Self::Divide => " / ",
            Self::Modulo => " % ",
            Self::BitwiseAnd => " & ",
            Self::BitwiseOr => " | ",
            Self::JsonAccess => " -> ",
            Self::JsonAccessAsText => " ->> ",
            Self::Concatenate => " || ",
            Self::Contains => " @> ",
            Self::Overlap => " && ",
            Self::HammingDistance => " <~> ",
        };
        fmt.write_str(string)
    }

    fn transpile_post(self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::In => fmt.write_char(')'),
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
            | Self::Concatenate
            | Self::Contains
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

impl BinaryExpression {
    // Postgres compares two row constructors field by field, yielding `NULL` at a `NULL` field,
    // instead of calling the `record` operator.
    // - https://www.postgresql.org/docs/current/functions-comparisons.html#ROW-WISE-COMPARISON
    fn is_row_wise(&self) -> bool {
        let is_comparison = matches!(
            self.op,
            BinaryOperator::Equal
                | BinaryOperator::NotEqual
                | BinaryOperator::Greater
                | BinaryOperator::GreaterOrEqual
                | BinaryOperator::Less
                | BinaryOperator::LessOrEqual
        );
        let is_row =
            |operand: &Expression| matches!(operand.ungrouped().kind, ExpressionKind::Row(_));

        is_comparison && is_row(&self.left) && is_row(&self.right)
    }
}

impl Transpile for BinaryExpression {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        self.left.transpile(fmt)?;
        // a cast turns the left row constructor into a `record` value.
        if self.is_row_wise() {
            fmt.write_str("::record")?;
        }
        // `ANY((SELECT ...))` reads the parenthesized `SELECT` as the set of its rows. a cast to
        // `anyarray` keeps it a scalar subquery, and Postgres adds no conversion for it.
        // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
        // - https://www.postgresql.org/docs/current/extend-type-system.html#EXTEND-TYPES-POLYMORPHIC
        if self.op == BinaryOperator::In
            && let ExpressionKind::Select(select) = &self.right.ungrouped().kind
        {
            fmt.write_str(" = ANY((")?;
            select.transpile(fmt)?;

            return fmt.write_str(")::anyarray)");
        }

        self.op.transpile(fmt)?;
        self.right.transpile(fmt)?;
        self.op.transpile_post(fmt)
    }
}
