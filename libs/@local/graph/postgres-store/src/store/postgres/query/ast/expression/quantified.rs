use core::fmt::{self, Write as _};

use crate::store::postgres::query::{
    BinaryOperator, CatalogType, Expression, ExpressionKind, ExpressionType, Operator, ScalarType,
    SelectStatement, Transpile, ast::expression::derive,
};

/// Quantifier of a [`QuantifiedExpression`].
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
    Array(Box<Expression>),
    /// Subquery whose rows are each compared with the left operand.
    ///
    /// A left operand that is an [`ExpressionKind::Row`] is compared field by field with the output
    /// columns. Any other left operand is compared with the single output column.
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
#[derive(Debug, Clone, PartialEq)]
pub struct QuantifiedExpression {
    pub op: BinaryOperator,
    pub quantifier: Quantifier,
    pub left: Box<Expression>,
    pub right: QuantifiedOperand,
    /// Operator resolved for a single comparison (see [`Self::resolve`]).
    pub operator: Option<&'static Operator>,
}

impl QuantifiedExpression {
    /// Builds `<left> <op> <quantifier>(<right>)` and resolves [`Self::operator`].
    #[must_use]
    pub fn new(
        op: BinaryOperator,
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
    /// non-boolean operator or nested array, or when comparing a multi-field row against a subquery
    /// (which resolves one operator per column).
    #[must_use]
    pub fn resolve(
        op: BinaryOperator,
        left: &Expression,
        right: &QuantifiedOperand,
    ) -> Option<&'static Operator> {
        const BOOL: CatalogType = CatalogType {
            scalar: ScalarType::Bool,
            array: false,
        };

        let operator = match right {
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
                (!operator.right_argument.array).then_some(operator)?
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

                op.resolve(&field.info.r#type, &column.r#type)?
            }
        };

        // Postgres rejects an operator that does not yield `bool`.
        // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_oper.c
        // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_expr.c
        (operator.result == BOOL).then_some(operator)
    }
}

impl Transpile for QuantifiedExpression {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        self.left.transpile(fmt)?;
        self.op.transpile(fmt)?;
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
