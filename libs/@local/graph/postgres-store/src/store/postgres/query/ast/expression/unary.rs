use core::fmt::{self, Write as _};

use crate::store::postgres::query::{Expression, ExpressionKind, Transpile};

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[expect(
    clippy::doc_paragraphs_missing_punctuation,
    reason = "The documentation is only the transpiled symbols"
)]
pub enum UnaryOperator {
    /// `NOT(<expr>)`
    Not,
    /// `<expr> IS NULL`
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
                    fmt.write_str(" IS NOT NULL")
                }
                ExpressionKind::Unary(Self {
                    op: UnaryOperator::Not,
                    expr,
                }) => expr.transpile(fmt),
                _ => {
                    fmt.write_str("NOT(")?;
                    self.expr.transpile(fmt)?;
                    fmt.write_char(')')
                }
            },
            UnaryOperator::IsNull => {
                self.expr.transpile(fmt)?;
                fmt.write_str(" IS NULL")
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
