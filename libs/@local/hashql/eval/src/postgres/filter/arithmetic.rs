use hash_graph_postgres_store::store::postgres::query::{Expression, ExpressionType};
use hashql_core::r#type::{TypeId, environment::Environment};
use hashql_mir::body::Body;

use super::operand::CompiledOperand;
use crate::postgres::{
    coerce::{Coerce as _, Float8, Numeric},
    types::ArithmeticDomain,
};

pub(super) enum ArithmeticOp {
    Add,
    Subtract,
}

impl ArithmeticOp {
    fn apply(self, left: Expression, right: Expression) -> Expression {
        match self {
            Self::Add => left.grouped().add(right.grouped()),
            Self::Subtract => left.grouped().subtract(right.grouped()),
        }
    }
}

/// Lowers unary negation and binary addition or subtraction into SQL numeric operations.
pub(super) struct ArithmeticLowering<'ctx, 'heap> {
    pub env: &'ctx Environment<'heap>,
    pub body: &'ctx Body<'heap>,
    pub expected_type: Option<TypeId>,
}

impl<'heap> ArithmeticLowering<'_, 'heap> {
    fn operand_is_float(&self, operand: &CompiledOperand<'_, 'heap>) -> bool {
        operand.expression.info.r#type == ExpressionType::Float8
            || ArithmeticDomain::of_operand(self.env, self.body, operand.operand)
                == ArithmeticDomain::Float8
    }

    fn expected_is_float(&self) -> bool {
        self.expected_type.is_some_and(|type_id| {
            ArithmeticDomain::of_type(self.env, type_id) == ArithmeticDomain::Float8
        })
    }

    fn resolve_domain(
        &self,
        left: &CompiledOperand<'_, 'heap>,
        right: &CompiledOperand<'_, 'heap>,
    ) -> ArithmeticDomain {
        if self.operand_is_float(left) || self.operand_is_float(right) || self.expected_is_float() {
            ArithmeticDomain::Float8
        } else {
            ArithmeticDomain::ExactNumeric
        }
    }

    /// Lowers unary negation into `-(<operand>)` in `float8` or `numeric`.
    ///
    /// ```sql
    /// -(<coerced_operand>)
    /// ```
    pub(super) fn negate(self, operand: CompiledOperand<'_, 'heap>) -> Expression {
        if self.operand_is_float(&operand) || self.expected_is_float() {
            Float8::coerce(operand.expression)
                .into_expression()
                .grouped()
                .negate()
        } else {
            Numeric::coerce(operand.expression)
                .into_expression()
                .grouped()
                .negate()
        }
    }

    /// Lowers addition or subtraction into `float8` or `numeric` arithmetic.
    ///
    /// ```sql
    /// (<left>) + (<right>)
    /// (<left>) - (<right>)
    /// ```
    ///
    /// Keeps an integer right operand uncast when the left operand is already `numeric`, since
    /// Postgres widens `numeric <op> int` to `numeric`.
    pub(super) fn binary(
        self,
        op: ArithmeticOp,
        left: CompiledOperand<'_, 'heap>,
        right: CompiledOperand<'_, 'heap>,
    ) -> Expression {
        match self.resolve_domain(&left, &right) {
            ArithmeticDomain::Float8 => {
                let left_float = Float8::coerce(left.expression).into_expression();
                let right_float = Float8::coerce(right.expression).into_expression();

                op.apply(left_float, right_float)
            }
            ArithmeticDomain::ExactNumeric => {
                let left_numeric = Numeric::coerce(left.expression).into_expression();
                let right_numeric = if right.expression.info.r#type.is_integer() {
                    right.expression
                } else {
                    Numeric::coerce(right.expression).into_expression()
                };

                op.apply(left_numeric, right_numeric)
            }
        }
    }
}
