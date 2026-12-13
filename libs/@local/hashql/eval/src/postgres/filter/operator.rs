use hash_graph_postgres_store::store::postgres::query::{self, EqualityOperator, Expression};
use hashql_core::{
    span::SpanId,
    r#type::{TypeId, environment::Environment},
};
use hashql_mir::body::{
    Body,
    rvalue::{BinOp, UnOp},
};

use super::{
    arithmetic::{ArithmeticLowering, ArithmeticOp},
    bitwise::{BitwiseLowering, BitwiseOp},
    operand::CompiledOperand,
};
use crate::{
    error::EvalDiagnosticIssues,
    postgres::{
        compare::{self, ComparisonOrdering, ScalarOrderingDomain},
        error::ambiguous_integer_type,
    },
};

/// SQL binary operator category classified from MIR [`BinOp`].
pub(super) enum SqlBinOp {
    Arithmetic(ArithmeticOp),
    Bitwise(BitwiseOp),
    Equality(EqualityOperator),
    Ordering(ComparisonOrdering),
}

impl From<BinOp> for SqlBinOp {
    fn from(value: BinOp) -> Self {
        match value {
            BinOp::Add => Self::Arithmetic(ArithmeticOp::Add),
            BinOp::Sub => Self::Arithmetic(ArithmeticOp::Subtract),
            BinOp::BitAnd => Self::Bitwise(BitwiseOp::And),
            BinOp::BitOr => Self::Bitwise(BitwiseOp::Or),
            BinOp::Eq => Self::Equality(EqualityOperator::Equal),
            BinOp::Ne => Self::Equality(EqualityOperator::NotEqual),
            BinOp::Lt => Self::Ordering(ComparisonOrdering::Less),
            BinOp::Lte => Self::Ordering(ComparisonOrdering::LessOrEqual),
            BinOp::Gt => Self::Ordering(ComparisonOrdering::Greater),
            BinOp::Gte => Self::Ordering(ComparisonOrdering::GreaterOrEqual),
        }
    }
}

/// Consuming lowering context for MIR unary and binary operator rvalues.
pub(super) struct OperatorLowering<'ctx, 'heap> {
    pub env: &'ctx Environment<'heap>,
    pub body: &'ctx Body<'heap>,
    pub diagnostics: &'ctx mut EvalDiagnosticIssues,
    pub span: SpanId,
    pub expected_type: Option<TypeId>,
}

impl<'ctx, 'heap> OperatorLowering<'ctx, 'heap> {
    const fn arithmetic(&self) -> ArithmeticLowering<'ctx, 'heap> {
        ArithmeticLowering {
            env: self.env,
            body: self.body,
            expected_type: self.expected_type,
        }
    }

    const fn bitwise(&self) -> BitwiseLowering<'ctx, 'heap> {
        BitwiseLowering {
            env: self.env,
            body: self.body,
            expected_type: self.expected_type,
        }
    }

    fn ordering(
        self,
        operator: ComparisonOrdering,
        left: CompiledOperand<'_, 'heap>,
        right: CompiledOperand<'_, 'heap>,
    ) -> Expression {
        let domain = match (
            ScalarOrderingDomain::of_operand(self.env, self.body, left.operand),
            ScalarOrderingDomain::of_operand(self.env, self.body, right.operand),
        ) {
            (Some(left_domain), Some(right_domain)) if left_domain == right_domain => {
                Some(left_domain)
            }
            (Some(domain), None) | (None, Some(domain)) => Some(domain),
            (Some(_), Some(_)) | (None, None) => None,
        };

        compare::ordering(operator, left.expression, right.expression, domain)
    }

    pub(super) fn unary(self, op: UnOp, operand: CompiledOperand<'_, 'heap>) -> Expression {
        match op {
            UnOp::BitNot => self.bitwise().not(operand).unwrap_or_else(|| {
                self.diagnostics
                    .push(ambiguous_integer_type(self.span, UnOp::BitNot.as_str()));
                Expression::from(query::Constant::Null)
            }),
            UnOp::Neg => self.arithmetic().negate(operand),
        }
    }

    pub(super) fn binary(
        self,
        op: SqlBinOp,
        left: CompiledOperand<'_, 'heap>,
        right: CompiledOperand<'_, 'heap>,
    ) -> Expression {
        match op {
            SqlBinOp::Arithmetic(operation) => self.arithmetic().binary(operation, left, right),
            SqlBinOp::Bitwise(operation) => self
                .bitwise()
                .binary(operation, left, right)
                .unwrap_or_else(|| {
                    self.diagnostics
                        .push(ambiguous_integer_type(self.span, operation.as_str()));
                    Expression::from(query::Constant::Null)
                }),
            SqlBinOp::Equality(operator) => {
                compare::equality(operator, left.expression, right.expression)
            }
            SqlBinOp::Ordering(operator) => self.ordering(operator, left, right),
        }
    }
}
