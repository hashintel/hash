use core::fmt::{self, Write as _};

use crate::store::postgres::query::{Expression, ExpressionKind, ExpressionType, Transpile};

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[expect(
    clippy::doc_paragraphs_missing_punctuation,
    reason = "The documentation is only the transpiled symbols"
)]
pub enum UnaryOperator {
    /// `NOT(<expr>)`
    Not,
    /// `<expr> IS NULL`, or `<expr> IS NOT DISTINCT FROM NULL` for a row
    IsNull,
    /// `-<expr>`
    Negate,
    /// `~<expr>`
    BitwiseNot,
    /// `<expr> IS NOT FALSE`
    IsNotFalse,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UnaryExpression {
    pub op: UnaryOperator,
    pub expr: Box<Expression>,
}

impl UnaryExpression {
    // `IS NULL` on a row tests its fields, while `IS NOT DISTINCT FROM NULL` tests the row itself.
    // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
    const fn is_row(operand: &Expression) -> bool {
        matches!(
            operand.info.r#type,
            ExpressionType::Row(_) | ExpressionType::Continuation
        )
    }
}

impl Transpile for UnaryExpression {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self.op {
            #[expect(clippy::wildcard_enum_match_arm)]
            UnaryOperator::Not => match &self.expr.kind {
                ExpressionKind::Unary(Self {
                    op: UnaryOperator::IsNull,
                    expr,
                }) => {
                    expr.transpile(fmt)?;

                    if Self::is_row(expr) {
                        fmt.write_str(" IS DISTINCT FROM NULL")
                    } else {
                        fmt.write_str(" IS NOT NULL")
                    }
                }
                // `NOT NOT x` is `x` for a `bool`, while an untyped `NULL` would lose its type.
                ExpressionKind::Unary(Self {
                    op: UnaryOperator::Not,
                    expr,
                }) if expr.info.r#type == ExpressionType::Bool => expr.transpile(fmt),
                _ => {
                    fmt.write_str("NOT(")?;
                    self.expr.transpile(fmt)?;
                    fmt.write_char(')')
                }
            },
            UnaryOperator::IsNull => {
                self.expr.transpile(fmt)?;

                if Self::is_row(&self.expr) {
                    fmt.write_str(" IS NOT DISTINCT FROM NULL")
                } else {
                    fmt.write_str(" IS NULL")
                }
            }
            UnaryOperator::Negate => {
                fmt.write_str("-(")?;
                self.expr.transpile(fmt)?;
                fmt.write_char(')')
            }
            UnaryOperator::BitwiseNot => {
                fmt.write_str("~(")?;
                self.expr.transpile(fmt)?;
                fmt.write_char(')')
            }
            UnaryOperator::IsNotFalse => {
                self.expr.transpile(fmt)?;
                fmt.write_str(" IS NOT FALSE")
            }
        }
    }
}
