use core::fmt::{self, Write as _};

use crate::store::postgres::query::{
    BinaryOperator, Expression, ExpressionKind, ExpressionType, Operator, SelectStatement,
    Transpile, ast::expression::derive,
};

/// Operator of a [`QuantifiedExpression`].
///
/// Holds every [`BinaryOperator`] that yields `bool`. Postgres accepts any operator in front of
/// `ANY` and `ALL` in its grammar and then rejects one that does not yield a Boolean result.
///
/// SQL only allows the six comparison operators here (ISO/IEC 9075:1992, 8.7 `<quantified
/// comparison predicate>`). The others are Postgres extensions.
///
/// See:
/// - <https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME>
/// - <https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_oper.c>
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[expect(
    clippy::doc_paragraphs_missing_punctuation,
    reason = "The documentation is only the transpiled symbols"
)]
pub enum QuantifiedOperator {
    /// `<lhs> = <quantifier>(<rhs>)`
    Equal,
    /// `<lhs> != <quantifier>(<rhs>)`
    NotEqual,
    /// `<lhs> > <quantifier>(<rhs>)`
    Greater,
    /// `<lhs> >= <quantifier>(<rhs>)`
    GreaterOrEqual,
    /// `<lhs> < <quantifier>(<rhs>)`
    Less,
    /// `<lhs> <= <quantifier>(<rhs>)`
    LessOrEqual,
    /// `<lhs> ~ <quantifier>(<rhs>)`
    RegexMatch,
    /// `<lhs> @> <quantifier>(<rhs>)`
    Contains,
    /// `<lhs> && <quantifier>(<rhs>)`
    Overlap,
}

impl From<QuantifiedOperator> for BinaryOperator {
    fn from(operator: QuantifiedOperator) -> Self {
        match operator {
            QuantifiedOperator::Equal => Self::Equal,
            QuantifiedOperator::NotEqual => Self::NotEqual,
            QuantifiedOperator::Greater => Self::Greater,
            QuantifiedOperator::GreaterOrEqual => Self::GreaterOrEqual,
            QuantifiedOperator::Less => Self::Less,
            QuantifiedOperator::LessOrEqual => Self::LessOrEqual,
            QuantifiedOperator::RegexMatch => Self::RegexMatch,
            QuantifiedOperator::Contains => Self::Contains,
            QuantifiedOperator::Overlap => Self::Overlap,
        }
    }
}

/// Quantifier of a [`QuantifiedExpression`].
///
/// Decides how the results of the single comparisons combine. `ANY` is `TRUE` if a comparison is
/// `TRUE`, and `FALSE` if every comparison is `FALSE` or the array or subquery is empty. `ALL` is
/// `TRUE` if every comparison is `TRUE` or the array or subquery is empty, and `FALSE` if a
/// comparison is `FALSE`. Every other result is `NULL` (ISO/IEC 9075:1992, 8.7 `<quantified
/// comparison predicate>`, General Rule 2).
///
/// SQL also spells [`Self::Any`] as `SOME`.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[expect(
    clippy::doc_paragraphs_missing_punctuation,
    reason = "The documentation is only the transpiled symbols"
)]
pub enum Quantifier {
    /// `<lhs> <op> ANY(<rhs>)`
    Any,
    /// `<lhs> <op> ALL(<rhs>)`
    All,
}

impl Transpile for Quantifier {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::Any => fmt.write_str("ANY"),
            Self::All => fmt.write_str("ALL"),
        }
    }
}

/// Right operand of a [`QuantifiedExpression`].
#[derive(Debug, Clone, PartialEq)]
pub enum QuantifiedOperand {
    /// Array whose elements are each compared with the left operand.
    ///
    /// A Postgres extension. A `NULL` array yields `NULL`.
    ///
    /// See:
    /// - <https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME>
    /// - <https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ALL>
    Array(Box<Expression>),
    /// Subquery whose rows are each compared with the left operand.
    ///
    /// A left operand that is an [`ExpressionKind::Row`] is compared field by field with the output
    /// columns. Any other left operand is compared with the single output column.
    ///
    /// See:
    /// - <https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME>
    /// - <https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ALL>
    Subquery(Box<SelectStatement>),
}

impl From<Expression> for QuantifiedOperand {
    fn from(array: Expression) -> Self {
        Self::Array(Box::new(array))
    }
}

impl From<SelectStatement> for QuantifiedOperand {
    fn from(subquery: SelectStatement) -> Self {
        Self::Subquery(Box::new(subquery))
    }
}

/// Quantified comparison (`<left> <op> ANY(<right>)` or `<left> <op> ALL(<right>)`).
///
/// Compares [`Self::left`] with every element of an array or every row of a subquery using
/// [`Self::op`]. [`Self::quantifier`] combines the results like `OR` ([`Quantifier::Any`]) or `AND`
/// ([`Quantifier::All`]). A comparison that is `NULL` makes the result `NULL` unless another one
/// decides it.
///
/// SQL defines the subquery form as the `<quantified comparison predicate>`, and `IN` as `= ANY`
/// (ISO/IEC 9075:1992, 8.7 and 8.4). Postgres adds the array form, and its `NOT IN` over a subquery
/// is equivalent to `<> ALL`.
///
/// Corresponds to `ScalarArrayOpExpr` for an array and to a `SubLink` of type `ANY_SUBLINK` or
/// `ALL_SUBLINK` for a subquery in Postgres's node tree.
///
/// See:
/// - <https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME>
/// - <https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME>
/// - <https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ALL>
/// - <https://github.com/postgres/postgres/blob/REL_18_1/src/include/nodes/primnodes.h>
///
/// # Example SQL
/// ```sql
/// web_id = ANY($1::uuid[])
/// version < ALL(SELECT version FROM ontology_ids)
/// ROW(base_url, version) = ANY(SELECT base_url, version FROM ontology_ids)
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct QuantifiedExpression {
    pub op: QuantifiedOperator,
    pub quantifier: Quantifier,

    pub left: Box<Expression>,
    pub right: QuantifiedOperand,

    pub operator: Option<&'static Operator>,
}

impl QuantifiedExpression {
    /// Builds `<left> <op> <quantifier>(<right>)` and resolves [`Self::operator`].
    #[must_use]
    pub fn new(
        op: QuantifiedOperator,
        quantifier: Quantifier,
        left: Box<Expression>,
        right: QuantifiedOperand,
    ) -> Self {
        let operator = Self::resolve(op, &left, &right);

        Self {
            op,
            quantifier,
            left,
            right,
            operator,
        }
    }

    /// Looks up how Postgres resolves `op` for a single comparison of `left` with `right`.
    ///
    /// The right side of that comparison is an element of the array or the single output column of
    /// the subquery. Yields `None` when [`BinaryOperator::resolve`] does, when Postgres rejects a
    /// nested array, or when comparing a multi-field row against a subquery (which resolves one
    /// operator per column).
    #[must_use]
    pub fn resolve(
        op: QuantifiedOperator,
        left: &Expression,
        right: &QuantifiedOperand,
    ) -> Option<&'static Operator> {
        let op = BinaryOperator::from(op);

        match right {
            QuantifiedOperand::Array(array) => {
                // an untyped array leaves the right operand of the comparison untyped.
                let element = if array.info.r#type == ExpressionType::Untyped {
                    &array.info.r#type
                } else {
                    array.info.r#type.element()?
                };
                let operator = op.resolve(&left.info.r#type, element)?;

                // Postgres converts the array to an array of the operator's right argument, and an
                // array type has no array type of its own.
                // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_oper.c
                (!operator.right_argument.array).then_some(operator)
            }
            QuantifiedOperand::Subquery(subquery) => {
                // the fields of a row constructor are compared with the output columns one by one.
                // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_expr.c
                let field = if let ExpressionKind::Row(fields) = &left.ungrouped().kind {
                    let [field] = &**fields else {
                        return None;
                    };

                    field
                } else {
                    left
                };
                let column = derive::output_column(subquery)?;

                op.resolve(&field.info.r#type, &column.r#type)
            }
        }
    }
}

impl Transpile for QuantifiedExpression {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        self.left.transpile(fmt)?;
        BinaryOperator::from(self.op).transpile(fmt)?;
        self.quantifier.transpile(fmt)?;
        fmt.write_char('(')?;

        match &self.right {
            QuantifiedOperand::Array(array) => {
                // `ANY((SELECT ...))` reads the parenthesized `SELECT` as the set of its rows. a
                // cast to `anyarray` keeps it a scalar subquery, and Postgres adds no conversion
                // for it.
                // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
                // - https://www.postgresql.org/docs/current/extend-type-system.html#EXTEND-TYPES-POLYMORPHIC
                if let ExpressionKind::Select(select) = &array.ungrouped().kind {
                    fmt.write_char('(')?;
                    select.transpile(fmt)?;
                    fmt.write_str(")::anyarray")?;
                } else {
                    array.transpile(fmt)?;
                }
            }
            QuantifiedOperand::Subquery(subquery) => subquery.transpile(fmt)?,
        }

        fmt.write_char(')')
    }
}
