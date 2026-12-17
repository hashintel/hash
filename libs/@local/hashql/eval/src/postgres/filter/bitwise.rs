use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, ExpressionType, PostgresType,
};
use hashql_core::r#type::{TypeId, environment::Environment};
use hashql_mir::body::{Body, rvalue::BinOp};

use super::operand::CompiledOperand;
use crate::postgres::{
    SIMPLIFIER,
    coerce::{BitwiseInt8, BitwiseNumeric, Bool, Coerce as _, JsonType, Jsonb, json_type_is},
    types::IntegerType,
};

#[derive(Copy, Clone)]
pub(super) enum BitwiseOp {
    And,
    Or,
}

impl BitwiseOp {
    pub(super) const fn as_str(self) -> &'static str {
        match self {
            Self::And => BinOp::BitAnd.as_str(),
            Self::Or => BinOp::BitOr.as_str(),
        }
    }

    fn apply_boolean(self, left: Expression, right: Expression) -> Expression {
        match self {
            Self::And => SIMPLIFIER.conjunction([left, right]),
            Self::Or => SIMPLIFIER.disjunction([left, right]),
        }
    }

    fn apply_integer(self, left: Expression, right: Expression) -> Expression {
        match self {
            Self::And => left.grouped().bitwise_and(right.grouped()),
            Self::Or => left.grouped().bitwise_or(right.grouped()),
        }
    }

    /// Dispatches bitwise `&` or `|` on `jsonb` operands at run time by `jsonb_typeof`.
    ///
    /// ```sql
    /// CASE
    ///   WHEN jsonb_typeof(<left>) = 'boolean' AND jsonb_typeof(<right>) = 'boolean'
    ///     THEN to_jsonb((<left>)::bool AND (<right>)::bool)
    ///   WHEN jsonb_typeof(<left>) IN ('boolean', 'number')
    ///        AND jsonb_typeof(<right>) IN ('boolean', 'number')
    ///     THEN to_jsonb(<int8(left)> & <int8(right)>)
    /// END
    /// ```
    ///
    /// [`Self::Or`] substitutes `OR` and `|` in place of `AND` and `&`.
    pub(super) fn dynamic_jsonb(self, left: Expression, right: Expression) -> Expression {
        let left_jsonb = Jsonb::coerce(left).into_expression();
        let right_jsonb = Jsonb::coerce(right).into_expression();

        let both_boolean = Expression::all(vec![
            json_type_is(&left_jsonb, JsonType::Boolean),
            json_type_is(&right_jsonb, JsonType::Boolean),
        ]);

        let both_boolean_or_number = Expression::all(vec![
            Expression::any(vec![
                json_type_is(&left_jsonb, JsonType::Boolean),
                json_type_is(&left_jsonb, JsonType::Number),
            ]),
            Expression::any(vec![
                json_type_is(&right_jsonb, JsonType::Boolean),
                json_type_is(&right_jsonb, JsonType::Number),
            ]),
        ]);

        let boolean_result = self
            .apply_boolean(
                left_jsonb.clone().grouped().cast(PostgresType::Bool),
                right_jsonb.clone().grouped().cast(PostgresType::Bool),
            )
            .to_jsonb();

        let integer_result = self
            .apply_integer(
                BitwiseInt8::coerce(left_jsonb).into_expression(),
                BitwiseInt8::coerce(right_jsonb).into_expression(),
            )
            .to_jsonb();

        Expression::case_when(
            [
                (both_boolean, boolean_result),
                (both_boolean_or_number, integer_result),
            ],
            None,
        )
    }
}

/// Computes two's-complement bitwise NOT on `numeric` as `-x - 1`.
///
/// ```sql
/// -(<numeric>) - 1
/// ```
///
/// Postgres defines no `~` on `numeric`, whereas `-x - 1` works for integral `numeric` values of
/// any width, up to the limit of `numeric` itself.
fn numeric_bitwise_not(numeric: Expression) -> Expression {
    numeric
        .grouped()
        .negate()
        .grouped()
        .subtract(Expression::from(query::Constant::U32(1)))
}

/// Lowers MIR logical and integer bitwise operations into SQL boolean or bitwise expressions.
pub(super) struct BitwiseLowering<'ctx, 'heap> {
    pub env: &'ctx Environment<'heap>,
    pub body: &'ctx Body<'heap>,
    pub expected_type: Option<TypeId>,
}

impl<'heap> BitwiseLowering<'_, 'heap> {
    fn expected_integer_type(&self) -> Option<IntegerType> {
        IntegerType::of_type(self.env, self.expected_type?)
    }

    fn operand_integer_type(&self, operand: &CompiledOperand<'_, 'heap>) -> Option<IntegerType> {
        IntegerType::of_operand(self.env, self.body, operand.operand)
            .or_else(|| IntegerType::of_sql(&operand.expression))
    }

    fn resolve_binary_type(
        &self,
        left: &CompiledOperand<'_, 'heap>,
        right: &CompiledOperand<'_, 'heap>,
    ) -> Option<IntegerType> {
        let left_kind = self.operand_integer_type(left);
        let right_kind = self.operand_integer_type(right);

        // MIR `Int` bitwise semantics keep `(Boolean, Boolean)` as `Boolean` and promote booleans
        // to `0` or `1` when paired with an integer.
        match (left_kind, right_kind) {
            (Some(IntegerType::Boolean), Some(IntegerType::Boolean)) => Some(IntegerType::Boolean),
            (Some(IntegerType::Integer), _) | (_, Some(IntegerType::Integer)) => {
                Some(IntegerType::Integer)
            }
            (Some(IntegerType::Boolean), None) | (None, Some(IntegerType::Boolean)) => {
                match self.expected_integer_type() {
                    Some(kind) => Some(kind),
                    None if left.expression.info.r#type == ExpressionType::JsonB
                        || right.expression.info.r#type == ExpressionType::JsonB =>
                    {
                        None
                    }
                    None => Some(IntegerType::Boolean),
                }
            }
            (None, None) => self.expected_integer_type(),
        }
    }

    /// Lowers unary `~` to boolean `NOT`, integer `~`, or runtime `jsonb` dispatch.
    ///
    /// ```sql
    /// -- Boolean:
    /// NOT(<bool>)
    ///
    /// -- Integer (`int4`/`int8` vs wide `numeric`):
    /// ~(<int8>)
    /// -(<numeric>) - 1
    ///
    /// -- Runtime `jsonb`:
    /// CASE
    ///   WHEN jsonb_typeof(<x>) = 'boolean' THEN to_jsonb(NOT((<x>)::bool))
    ///   WHEN jsonb_typeof(<x>) = 'number'
    ///     THEN to_jsonb(
    ///       CASE
    ///         WHEN floor((<x>)::numeric) = (<x>)::numeric THEN -((<x>)::numeric) - 1
    ///       END
    ///     )
    /// END
    /// ```
    pub(super) fn not(self, operand: CompiledOperand<'_, 'heap>) -> Option<Expression> {
        let resolved = IntegerType::of_operand(self.env, self.body, operand.operand)
            .or_else(|| self.expected_integer_type())
            .or_else(|| IntegerType::of_sql(&operand.expression));

        match resolved {
            Some(IntegerType::Boolean) => Some(
                Bool::coerce(operand.expression)
                    .into_expression()
                    .grouped()
                    .not(),
            ),
            Some(IntegerType::Integer) => {
                if operand.expression.info.r#type.is_integer() {
                    Some(
                        BitwiseInt8::coerce(operand.expression)
                            .into_expression()
                            .grouped()
                            .bitwise_not(),
                    )
                } else {
                    Some(numeric_bitwise_not(
                        BitwiseNumeric::coerce(operand.expression).into_expression(),
                    ))
                }
            }
            None if operand.expression.info.r#type == ExpressionType::JsonB => {
                let expression = operand.expression;
                let is_boolean = json_type_is(&expression, JsonType::Boolean);
                let is_number = json_type_is(&expression, JsonType::Number);

                let boolean_not = expression
                    .clone()
                    .grouped()
                    .cast(PostgresType::Bool)
                    .not()
                    .to_jsonb();
                let as_numeric = expression.grouped().cast(PostgresType::Numeric);
                let is_integral = as_numeric.clone().floor().equal(as_numeric.clone());
                let integer_not =
                    Expression::case_when([(is_integral, numeric_bitwise_not(as_numeric))], None)
                        .to_jsonb();

                Some(Expression::case_when(
                    [(is_boolean, boolean_not), (is_number, integer_not)],
                    None,
                ))
            }
            None => None,
        }
    }

    /// Lowers `&` or `|` to boolean `AND`/`OR`, `int8` bitwise `&`/`|`, or runtime `jsonb`.
    ///
    /// Yields `None` when neither operand nor the expected type resolves to boolean or integer and
    /// neither operand is `jsonb`.
    pub(super) fn binary(
        self,
        op: BitwiseOp,
        left: CompiledOperand<'_, 'heap>,
        right: CompiledOperand<'_, 'heap>,
    ) -> Option<Expression> {
        match self.resolve_binary_type(&left, &right) {
            Some(IntegerType::Boolean) => Some(op.apply_boolean(
                Bool::coerce(left.expression).into_expression(),
                Bool::coerce(right.expression).into_expression(),
            )),
            Some(IntegerType::Integer) => Some(op.apply_integer(
                BitwiseInt8::coerce(left.expression).into_expression(),
                BitwiseInt8::coerce(right.expression).into_expression(),
            )),
            None if left.expression.info.r#type == ExpressionType::JsonB
                || right.expression.info.r#type == ExpressionType::JsonB =>
            {
                Some(op.dynamic_jsonb(left.expression, right.expression))
            }
            None => None,
        }
    }
}
