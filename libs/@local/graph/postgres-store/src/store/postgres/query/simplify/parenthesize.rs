use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, Constant, Expression, ExpressionKind, ExpressionType, Fold,
    Function, NonEmptyVec, SelectStatement, Statement, UnaryExpression, UnaryOperator,
    VariadicExpression, VariadicOperator, fold,
};

/// Operator precedence tiers from Postgres `gram.y`, ordered loosest to tightest.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Precedence {
    Lowest,
    And,
    Not,
    Is,
    Comparison,
    GenericOperator,
    Additive,
    Multiplicative,
    Collate,
    UnaryMinus,
    Typecast,
    Atom,
}

impl Precedence {
    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other function prints as a call"
    )]
    const fn of_function(function: &Function) -> Self {
        match function {
            Function::JsonExtract(..) | Function::JsonExtractAsText(..) => Self::GenericOperator,
            Function::ExtractEpochMs(_) | Function::ArrayLiteral { .. } => Self::Typecast,
            _ => Self::Atom,
        }
    }

    const fn of_binary(operator: BinaryOperator) -> Self {
        match operator {
            BinaryOperator::Equal
            | BinaryOperator::NotEqual
            | BinaryOperator::Greater
            | BinaryOperator::GreaterOrEqual
            | BinaryOperator::Less
            | BinaryOperator::LessOrEqual
            | BinaryOperator::In => Self::Comparison,
            BinaryOperator::RegexMatch
            | BinaryOperator::BitwiseAnd
            | BinaryOperator::BitwiseOr
            | BinaryOperator::JsonAccess
            | BinaryOperator::JsonAccessAsText
            | BinaryOperator::Concatenate
            | BinaryOperator::Contains
            | BinaryOperator::Overlap
            | BinaryOperator::HammingDistance => Self::GenericOperator,
            BinaryOperator::Add | BinaryOperator::Subtract => Self::Additive,
            BinaryOperator::Multiply | BinaryOperator::Divide | BinaryOperator::Modulo => {
                Self::Multiplicative
            }
        }
    }

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "`NOT` prints every other operand the same way"
    )]
    fn of_unary(UnaryExpression { op, expr }: &UnaryExpression) -> Self {
        match op {
            UnaryOperator::Not => match &expr.kind {
                ExpressionKind::Unary(UnaryExpression {
                    op: UnaryOperator::IsNull,
                    ..
                }) => Self::Is,
                ExpressionKind::Unary(UnaryExpression {
                    op: UnaryOperator::Not,
                    expr,
                }) if expr.info.r#type == ExpressionType::Bool => Self::of(expr),
                _ => Self::Not,
            },
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse => Self::Is,
            UnaryOperator::Negate => Self::UnaryMinus,
            // `gram.y` parses prefix `~` at `%left Op`, below `+` and `*`.
            UnaryOperator::BitwiseNot => Self::GenericOperator,
        }
    }

    fn of(expression: &Expression) -> Self {
        match &expression.kind {
            ExpressionKind::Select(_) => Self::Lowest,
            ExpressionKind::Variadic(VariadicExpression {
                op: VariadicOperator::And,
                exprs,
            }) if exprs.len() > 1 => Self::And,
            ExpressionKind::Unary(unary) => Self::of_unary(unary),
            ExpressionKind::Binary(binary) => Self::of_binary(binary.op),
            ExpressionKind::InSubquery { .. }
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => Self::Comparison,
            // both transpile with a trailing `::type` cast.
            ExpressionKind::Constant(Constant::JsonNull | Constant::Text(_)) => Self::Typecast,
            ExpressionKind::Function(function) => Self::of_function(function),
            ExpressionKind::Variadic(_)
            | ExpressionKind::Constant(
                Constant::Null
                | Constant::Boolean(_)
                | Constant::U32(_)
                | Constant::U128(_)
                | Constant::I128(_),
            )
            | ExpressionKind::ColumnReference(_)
            | ExpressionKind::Parameter(_)
            | ExpressionKind::Cast(..)
            | ExpressionKind::Collate(..)
            | ExpressionKind::CaseWhen { .. }
            | ExpressionKind::Grouped(_)
            | ExpressionKind::Window(..)
            | ExpressionKind::FieldAccess { .. }
            | ExpressionKind::ArrayElement { .. }
            | ExpressionKind::ArraySlice { .. }
            | ExpressionKind::Row(_)
            | ExpressionKind::Exists(_)
            | ExpressionKind::StartsWith(..) => Self::Atom,
        }
    }
}

/// Rewrites [`ExpressionKind::Grouped`] wrappers so only grammar-required parentheses remain.
///
/// Strips existing wrappers, then wraps any operand whose precedence is too loose for its parent
/// and any scalar subquery.
pub struct Parenthesizer;

impl Parenthesizer {
    /// Parenthesizes every expression in `statement`.
    #[must_use]
    pub fn parenthesize_statement(statement: Statement) -> Statement {
        let Ok(parenthesized) = Self.fold_statement(statement);

        parenthesized
    }

    /// Parenthesizes every expression in `statement`.
    #[must_use]
    pub fn parenthesize_select_statement(statement: SelectStatement) -> SelectStatement {
        let Ok(parenthesized) = Self.fold_select_statement(statement);

        parenthesized
    }

    /// Parenthesizes `expression`.
    #[must_use]
    pub fn parenthesize_expression(expression: Expression) -> Expression {
        let Ok(parenthesized) = Self.fold_expression(expression);

        parenthesized
    }

    fn group_if(expression: Expression, predicate: impl FnOnce(Precedence) -> bool) -> Expression {
        if !matches!(expression.kind, ExpressionKind::Grouped(_))
            && predicate(Precedence::of(&expression))
        {
            expression.grouped()
        } else {
            expression
        }
    }

    fn group_select(expression: Expression) -> Expression {
        if matches!(expression.kind, ExpressionKind::Select(_)) {
            expression.grouped()
        } else {
            expression
        }
    }

    /// Removes outer wrappers from an operand already delimited by its parent.
    fn strip_group(expression: Expression) -> Expression {
        if matches!(expression.kind, ExpressionKind::Grouped(_)) {
            Self::group_select(expression.into_ungrouped())
        } else {
            expression
        }
    }

    /// Reports whether `left` chains into `parent` without parentheses, like `a -> b -> c`.
    #[expect(clippy::wildcard_enum_match_arm, reason = "no other expression chains")]
    const fn chains_left(left: &Expression, parent: BinaryOperator) -> bool {
        match &left.kind {
            ExpressionKind::Binary(BinaryExpression { op: child, .. }) => matches!(
                (parent, child),
                (BinaryOperator::BitwiseAnd, BinaryOperator::BitwiseAnd)
                    | (BinaryOperator::BitwiseOr, BinaryOperator::BitwiseOr)
                    | (BinaryOperator::Concatenate, BinaryOperator::Concatenate)
                    | (
                        BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText,
                        BinaryOperator::JsonAccess
                    )
            ),
            ExpressionKind::Function(Function::JsonExtract(..)) => matches!(
                parent,
                BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText
            ),
            _ => false,
        }
    }

    fn group_generic_left(left: Expression, chains: bool) -> Expression {
        Self::group_if(left, |precedence| {
            precedence < Precedence::GenericOperator
                || (precedence == Precedence::GenericOperator && !chains)
        })
    }

    fn group_json_extract_target(target: Expression) -> Expression {
        let chains = matches!(
            target.kind,
            ExpressionKind::Function(Function::JsonExtract(..))
                | ExpressionKind::Binary(BinaryExpression {
                    op: BinaryOperator::JsonAccess,
                    ..
                })
        );

        Self::group_generic_left(target, chains)
    }

    /// Parenthesizes functions that transpile as infix JSON operators (`->`, `->>`, `#>>`).
    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other function delimits its arguments"
    )]
    fn parenthesize_function(function: Function) -> Function {
        match function {
            Function::JsonExtract(target, token) => {
                Function::JsonExtract(Box::new(Self::group_json_extract_target(*target)), token)
            }
            Function::JsonExtractAsText(target, token) => Function::JsonExtractAsText(
                Box::new(Self::group_json_extract_target(*target)),
                token,
            ),
            Function::JsonExtractText(target) => {
                Function::JsonExtractText(Box::new(Self::strip_group(*target)))
            }
            function => function,
        }
    }

    fn parenthesize_unary(UnaryExpression { op, expr }: UnaryExpression) -> UnaryExpression {
        let expr = match op {
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse => {
                Self::group_if(*expr, |precedence| precedence <= Precedence::Comparison)
            }
            UnaryOperator::Not | UnaryOperator::Negate | UnaryOperator::BitwiseNot => {
                Self::group_select(*expr)
            }
        };

        UnaryExpression {
            op,
            expr: Box::new(expr),
        }
    }

    fn parenthesize_variadic(
        VariadicExpression { op, exprs }: VariadicExpression,
    ) -> VariadicExpression {
        let exprs = match op {
            VariadicOperator::And | VariadicOperator::Or => {
                exprs.into_iter().map(Self::strip_group).collect()
            }
        };

        VariadicExpression { op, exprs }
    }

    fn parenthesize_binary(
        BinaryExpression {
            op,
            left,
            right,
            operator,
        }: BinaryExpression,
    ) -> BinaryExpression {
        let (left, right) = match op {
            BinaryOperator::In => (
                Self::group_if(*left, |precedence| precedence <= Precedence::Comparison),
                right.into_ungrouped(),
            ),
            // comparisons are non-associative: `a = b = c` is a syntax error.
            BinaryOperator::Equal
            | BinaryOperator::NotEqual
            | BinaryOperator::Greater
            | BinaryOperator::GreaterOrEqual
            | BinaryOperator::Less
            | BinaryOperator::LessOrEqual => (
                Self::group_if(*left, |precedence| precedence <= Precedence::Comparison),
                Self::group_if(*right, |precedence| precedence <= Precedence::Comparison),
            ),
            BinaryOperator::RegexMatch
            | BinaryOperator::BitwiseAnd
            | BinaryOperator::BitwiseOr
            | BinaryOperator::JsonAccess
            | BinaryOperator::JsonAccessAsText
            | BinaryOperator::Concatenate
            | BinaryOperator::Contains
            | BinaryOperator::Overlap
            | BinaryOperator::HammingDistance => {
                let chains = Self::chains_left(&left, op);

                (
                    Self::group_generic_left(*left, chains),
                    Self::group_if(*right, |precedence| {
                        precedence <= Precedence::GenericOperator
                    }),
                )
            }
            // remaining arithmetic operators are left-associative: `a - b - c` parses as `(a - b) -
            // c`.
            BinaryOperator::Add | BinaryOperator::Subtract => (
                Self::group_if(*left, |precedence| precedence < Precedence::Additive),
                Self::group_if(*right, |precedence| precedence <= Precedence::Additive),
            ),
            BinaryOperator::Multiply | BinaryOperator::Divide | BinaryOperator::Modulo => (
                Self::group_if(*left, |precedence| precedence < Precedence::Multiplicative),
                Self::group_if(*right, |precedence| {
                    precedence <= Precedence::Multiplicative
                }),
            ),
        };

        // grouping an operand keeps its type, and with it the resolved operator.
        BinaryExpression {
            op,
            left: Box::new(left),
            right: Box::new(right),
            operator,
        }
    }

    fn parenthesize_children(Expression { kind, info }: Expression) -> Expression {
        let kind = match kind {
            ExpressionKind::Cast(inner, target) => ExpressionKind::Cast(
                Box::new(Self::group_if(*inner, |precedence| {
                    precedence < Precedence::Typecast
                })),
                target,
            ),
            ExpressionKind::Collate(inner, collation) => ExpressionKind::Collate(
                Box::new(Self::group_if(*inner, |precedence| {
                    precedence < Precedence::Collate
                })),
                collation,
            ),
            ExpressionKind::Window(inner, definition) => ExpressionKind::Window(
                Box::new(Self::group_if(*inner, |precedence| {
                    precedence < Precedence::Atom
                })),
                definition,
            ),
            ExpressionKind::Unary(unary) => ExpressionKind::Unary(Self::parenthesize_unary(unary)),
            ExpressionKind::Binary(binary) => {
                ExpressionKind::Binary(Self::parenthesize_binary(binary))
            }
            ExpressionKind::Variadic(variadic) => {
                ExpressionKind::Variadic(Self::parenthesize_variadic(variadic))
            }
            ExpressionKind::EndsWith(left, right) => ExpressionKind::EndsWith(
                Box::new(Self::group_select(*left)),
                Box::new(Self::group_if(*right, |precedence| {
                    precedence <= Precedence::Comparison
                })),
            ),
            ExpressionKind::FieldAccess { expr, field } => ExpressionKind::FieldAccess {
                expr: Box::new(Self::strip_group(*expr)),
                field,
            },
            ExpressionKind::ArrayElement { expr, index } => ExpressionKind::ArrayElement {
                expr: Box::new(Self::strip_group(*expr)),
                index,
            },
            ExpressionKind::ArraySlice { expr, lower, upper } => ExpressionKind::ArraySlice {
                expr: Box::new(Self::strip_group(*expr)),
                lower: Box::new(Self::group_select(*lower)),
                upper: Box::new(Self::group_select(*upper)),
            },
            ExpressionKind::Row(elements) => {
                ExpressionKind::Row(elements.into_iter().map(Self::group_select).collect())
            }
            ExpressionKind::InSubquery {
                expressions,
                subquery,
            } => {
                let (first, rest) = expressions.into_first_and_rest();
                let mut rest = rest.peekable();

                // a single expression is the left operand of `=`, more than one are delimited by
                // `ROW(...)`.
                let expressions = if rest.peek().is_none() {
                    NonEmptyVec::from(Self::group_if(first, |precedence| {
                        precedence <= Precedence::Comparison
                    }))
                } else {
                    let mut expressions = NonEmptyVec::from(Self::group_select(first));
                    for expression in rest {
                        expressions.push(Self::group_select(expression));
                    }

                    expressions
                };

                ExpressionKind::InSubquery {
                    expressions,
                    subquery,
                }
            }
            ExpressionKind::CaseWhen {
                conditions,
                else_result,
            } => ExpressionKind::CaseWhen {
                conditions: conditions
                    .into_iter()
                    .map(|(condition, result)| {
                        (Self::group_select(condition), Self::group_select(result))
                    })
                    .collect(),
                else_result: else_result.map(|result| Box::new(Self::group_select(*result))),
            },
            ExpressionKind::StartsWith(left, right) => ExpressionKind::StartsWith(
                Box::new(Self::group_select(*left)),
                Box::new(Self::group_select(*right)),
            ),
            ExpressionKind::ContainsSegment(left, right) => ExpressionKind::ContainsSegment(
                Box::new(Self::group_select(*left)),
                Box::new(Self::group_select(*right)),
            ),
            kind @ (ExpressionKind::ColumnReference(_)
            | ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_)
            | ExpressionKind::Function(_)
            | ExpressionKind::Select(_)
            | ExpressionKind::Exists(_)
            | ExpressionKind::Grouped(_)) => kind,
        };

        Expression { kind, info }
    }

    fn not(inner: Expression) -> Expression {
        Expression::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::Not,
            expr: Box::new(inner),
        }))
    }

    /// Parenthesizes `NOT`, keeping `NOT (x IS NULL)` aligned with its `x IS NOT NULL` rendering.
    fn fold_not(&mut self, inner: Expression) -> Expression {
        match inner.into_ungrouped() {
            Expression {
                kind:
                    ExpressionKind::Unary(UnaryExpression {
                        op: UnaryOperator::IsNull,
                        expr,
                    }),
                ..
            } => {
                let operand = Self::group_if(self.fold_inner(*expr), |precedence| {
                    precedence <= Precedence::Comparison
                });

                Self::not(operand.is_null())
            }
            Expression {
                kind:
                    ExpressionKind::Unary(UnaryExpression {
                        op: UnaryOperator::Not,
                        expr,
                    }),
                ..
            } => Self::not(Self::not(Self::group_select(self.fold_inner(*expr)))),
            inner => Self::not(Self::group_select(self.fold_inner(inner))),
        }
    }

    fn fold_inner(&mut self, expression: Expression) -> Expression {
        let stated = expression.info.nullability;
        let expression = expression.into_ungrouped();

        let mut parenthesized = if let ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::Not,
            expr,
        }) = expression.kind
        {
            self.fold_not(*expr)
        } else {
            let Ok(walked) = fold::walk_expression(self, expression);

            Self::parenthesize_children(walked)
        };

        parenthesized.info.nullability = parenthesized.info.nullability.meet(stated);
        parenthesized
    }
}

impl Fold for Parenthesizer {
    type Output<T> = Result<T, !>;
    type Residual = Result<!, !>;

    fn fold_expression(&mut self, expression: Expression) -> Result<Expression, !> {
        Ok(Self::group_select(self.fold_inner(expression)))
    }

    fn fold_function(&mut self, function: Function) -> Result<Function, !> {
        let Ok(walked) = fold::walk_function(self, function);

        Ok(Self::parenthesize_function(walked))
    }
}
