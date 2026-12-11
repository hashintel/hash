//! By-value folders over SQL [`Expression`] trees.
//!
//! Folding consumes an [`Expression`] tree by value and assembles replacement nodes:
//!
//! - [`Fold`] supports fallible or short-circuiting rewrites parameterized over any [`Try`] carrier
//!   (`Result<T, E>`, `Option<T>`, or `ControlFlow<B, T>`).
//! - [`InfallibleFold`] expresses total `Expression -> Expression` rewrites without wrapping each
//!   step in [`Result`].
//!
//! For read-only inspection or in-place mutation without rebuilding nodes, implement [`Visitor`] or
//! [`VisitorMut`].
//!
//! [`Visitor`]: super::Visitor
//! [`VisitorMut`]: super::VisitorMut

use core::ops::{ControlFlow, FromResidual, Try};

use crate::store::postgres::query::{
    ParameterIndex,
    ast::{
        BinaryExpression, ColumnReference, Constant, Expression, Function, NonEmptyVec,
        OrderByClause, SelectStatement, SortBy, UnaryExpression, VariadicExpression,
        WindowDefinition,
    },
};

pub impl(self) trait Absurd {
    fn absurd(self) -> !;
}

impl Absurd for ! {
    fn absurd(self) -> ! {
        self
    }
}

impl<T, E> Absurd for Result<T, E>
where
    T: Absurd,
    E: Absurd,
{
    fn absurd(self) -> ! {
        match self {
            Ok(ok) => ok.absurd(),
            Err(err) => err.absurd(),
        }
    }
}

impl<B, C> Absurd for ControlFlow<B, C>
where
    B: Absurd,
    C: Absurd,
{
    fn absurd(self) -> ! {
        match self {
            Self::Break(r#break) => r#break.absurd(),
            Self::Continue(r#continue) => r#continue.absurd(),
        }
    }
}

/// Fallible by-value folder over SQL [`Expression`] trees.
///
/// Each `fold_*` method consumes its AST node by value and returns a transformed node inside
/// [`Self::Output`]. Default implementations delegate to the companion `walk_*` helpers in this
/// module, propagating residuals early through [`Try`].
///
/// For transformations that cannot fail, implement [`InfallibleFold`].
///
/// # Implementation Note
///
/// Specify [`Self::Residual`] and [`Self::Output`], then override the `fold_*` methods for the AST
/// nodes your pass rewrites. Call the matching `walk_*` helper first for bottom-up rewriting or
/// last for top-down rewriting.
///
/// # Example
///
/// ```rust
/// use core::convert::Infallible;
///
/// use hash_graph_postgres_store::store::postgres::query::{
///     Constant, Expression, Fold, ParameterIndex, Transpile as _,
/// };
///
/// #[derive(Debug, PartialEq, Eq)]
/// struct ParameterOverflowError;
///
/// struct ShiftParameters {
///     offset: usize,
/// }
///
/// impl Fold for ShiftParameters {
///     type Output<T> = Result<T, ParameterOverflowError>;
///     type Residual = Result<Infallible, ParameterOverflowError>;
///
///     fn fold_parameter(&mut self, index: ParameterIndex) -> Self::Output<ParameterIndex> {
///         index.checked_add(self.offset).ok_or(ParameterOverflowError)
///     }
/// }
///
/// fn shift(expression: Expression, offset: usize) -> Result<Expression, ParameterOverflowError> {
///     expression.try_fold(&mut ShiftParameters { offset })
/// }
///
/// assert_eq!(
///     shift(
///         ParameterIndex::MIN
///             .into_expr()
///             .equal(Expression::Constant(Constant::U32(5))),
///         2,
///     )?
///     .transpile_to_string(),
///     "$3 = 5"
/// );
/// # Ok::<_, ParameterOverflowError>(())
/// ```
pub trait Fold {
    /// Residual type carried across early exits.
    ///
    /// For `Result<T, E>`, this is `Result<!, E>`.
    type Residual;

    /// Output carrier implementing [`Try`] with [`Self::Residual`].
    type Output<T>: Try<Output = T, Residual = Self::Residual>;

    /// Folds an [`Expression`], recursively folding its child expressions by default.
    fn fold_expression(&mut self, expression: Expression) -> Self::Output<Expression> {
        walk_expression(self, expression)
    }

    /// Folds a 1-based `$n` [`ParameterIndex`] leaf.
    fn fold_parameter(&mut self, index: ParameterIndex) -> Self::Output<ParameterIndex> {
        Try::from_output(index)
    }

    /// Folds an inline SQL [`Constant`] literal leaf.
    fn fold_constant(&mut self, constant: Constant) -> Self::Output<Constant> {
        Try::from_output(constant)
    }

    /// Folds a [`ColumnReference`] leaf.
    fn fold_column_reference(
        &mut self,
        column: ColumnReference<'static>,
    ) -> Self::Output<ColumnReference<'static>> {
        Try::from_output(column)
    }

    /// Folds a [`Function`] call, folding its arguments and optional ordering by default.
    fn fold_function(&mut self, function: Function) -> Self::Output<Function> {
        walk_function(self, function)
    }

    /// Folds a [`BinaryExpression`], folding both operands by default.
    fn fold_binary_expression(
        &mut self,
        binary: BinaryExpression,
    ) -> Self::Output<BinaryExpression> {
        walk_binary_expression(self, binary)
    }

    /// Folds a [`UnaryExpression`], folding its operand by default.
    fn fold_unary_expression(&mut self, unary: UnaryExpression) -> Self::Output<UnaryExpression> {
        walk_unary_expression(self, unary)
    }

    /// Folds a [`VariadicExpression`], folding its operands in order by default.
    fn fold_variadic_expression(
        &mut self,
        variadic: VariadicExpression,
    ) -> Self::Output<VariadicExpression> {
        walk_variadic_expression(self, variadic)
    }

    /// Folds a [`WindowDefinition`], folding its partition and ordering keys by default.
    fn fold_window_definition(
        &mut self,
        window: WindowDefinition,
    ) -> Self::Output<WindowDefinition> {
        walk_window_definition(self, window)
    }

    /// Folds an [`OrderByClause`], folding each [`SortBy`] entry in order by default.
    fn fold_order_by_clause(&mut self, order_by: OrderByClause) -> Self::Output<OrderByClause> {
        walk_order_by_clause(self, order_by)
    }

    /// Folds a [`SortBy`] item, folding its key expression by default.
    fn fold_sort_by(&mut self, sort_by: SortBy) -> Self::Output<SortBy> {
        walk_sort_by(self, sort_by)
    }

    /// Folds a subquery boundary at [`Expression::Select`] or [`Expression::Exists`].
    ///
    /// Returns `subquery` unchanged by default.
    fn fold_subquery(&mut self, subquery: SelectStatement) -> Self::Output<SelectStatement> {
        Try::from_output(subquery)
    }
}

fn from_control_flow<F, T>(flow: ControlFlow<F::Residual, T>) -> F::Output<T>
where
    F: Fold + ?Sized,
{
    match flow {
        ControlFlow::Continue(value) => Try::from_output(value),
        ControlFlow::Break(residual) => FromResidual::from_residual(residual),
    }
}

fn try_map_box<F, T>(
    folder: &mut F,
    boxed: Box<T>,
    func: impl FnOnce(&mut F, T) -> F::Output<T>,
) -> F::Output<Box<T>>
where
    F: Fold + ?Sized,
{
    from_control_flow::<F, _>(Box::try_map(boxed, |value| func(folder, value).branch()))
}

/// Folds the direct children of `expression` using `folder` and reassembles the node.
///
/// Subqueries inside [`Expression::Select`] and [`Expression::Exists`] route to
/// [`Fold::fold_subquery`], which preserves the subquery boundary unless overridden.
pub fn walk_expression<F>(folder: &mut F, expression: Expression) -> F::Output<Expression>
where
    F: Fold + ?Sized,
{
    let rebuilt = match expression {
        Expression::ColumnReference(column) => {
            Expression::ColumnReference(folder.fold_column_reference(column)?)
        }
        Expression::Parameter(index) => Expression::Parameter(folder.fold_parameter(index)?),
        Expression::Constant(constant) => Expression::Constant(folder.fold_constant(constant)?),
        Expression::Function(function) => Expression::Function(folder.fold_function(function)?),
        Expression::Window(target, window) => Expression::Window(
            try_map_box(folder, target, Fold::fold_expression)?,
            folder.fold_window_definition(window)?,
        ),
        Expression::Cast(inner, target_type) => Expression::Cast(
            try_map_box(folder, inner, Fold::fold_expression)?,
            target_type,
        ),
        Expression::Collate(inner, collation) => Expression::Collate(
            try_map_box(folder, inner, Fold::fold_expression)?,
            collation,
        ),
        Expression::FieldAccess { expr, field } => Expression::FieldAccess {
            expr: try_map_box(folder, expr, Fold::fold_expression)?,
            field,
        },
        Expression::ArrayElement { expr, index } => Expression::ArrayElement {
            expr: try_map_box(folder, expr, Fold::fold_expression)?,
            index,
        },
        Expression::ArraySlice { expr, lower, upper } => Expression::ArraySlice {
            expr: try_map_box(folder, expr, Fold::fold_expression)?,
            lower: try_map_box(folder, lower, Fold::fold_expression)?,
            upper: try_map_box(folder, upper, Fold::fold_expression)?,
        },
        Expression::Row(expressions) => Expression::Row(fold_expression_vec(folder, expressions)?),
        Expression::Select(subquery) => {
            Expression::Select(try_map_box(folder, subquery, Fold::fold_subquery)?)
        }
        Expression::Exists(subquery) => {
            Expression::Exists(try_map_box(folder, subquery, Fold::fold_subquery)?)
        }
        Expression::CaseWhen {
            conditions,
            else_result,
        } => {
            let mut folded_conditions = Vec::with_capacity(conditions.len());

            for (condition, result) in conditions {
                let condition = folder.fold_expression(condition)?;
                let result = folder.fold_expression(result)?;

                folded_conditions.push((condition, result));
            }

            let folded_else = match else_result {
                Some(else_expression) => {
                    Some(try_map_box(folder, else_expression, Fold::fold_expression)?)
                }
                None => None,
            };

            Expression::CaseWhen {
                conditions: folded_conditions,
                else_result: folded_else,
            }
        }
        Expression::Unary(unary) => Expression::Unary(folder.fold_unary_expression(unary)?),
        Expression::Binary(binary) => Expression::Binary(folder.fold_binary_expression(binary)?),
        Expression::Variadic(variadic) => {
            Expression::Variadic(folder.fold_variadic_expression(variadic)?)
        }
        Expression::Grouped(inner) => {
            Expression::Grouped(try_map_box(folder, inner, Fold::fold_expression)?)
        }
        Expression::StartsWith(left, right) => Expression::StartsWith(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
        Expression::EndsWith(left, right) => Expression::EndsWith(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
        Expression::ContainsSegment(left, right) => Expression::ContainsSegment(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
    };

    Try::from_output(rebuilt)
}

/// Folds the arguments and optional `ORDER BY` clause of `function` in evaluation order.
#[expect(
    clippy::too_many_lines,
    reason = "exhaustive variant reconstruction across every SQL function node"
)]
pub fn walk_function<F>(folder: &mut F, function: Function) -> F::Output<Function>
where
    F: Fold + ?Sized,
{
    let rebuilt = match function {
        Function::Min(expression) => {
            Function::Min(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Max(expression) => {
            Function::Max(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::JsonAgg(expression) => {
            Function::JsonAgg(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::JsonExtractText(expression) => {
            Function::JsonExtractText(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::JsonExtractAsText(expression, token) => Function::JsonExtractAsText(
            try_map_box(folder, expression, Fold::fold_expression)?,
            token,
        ),
        Function::JsonExtract(expression, token) => Function::JsonExtract(
            try_map_box(folder, expression, Fold::fold_expression)?,
            token,
        ),
        Function::JsonExtractPath(expressions) => {
            Function::JsonExtractPath(fold_expression_vec(folder, expressions)?)
        }
        Function::JsonSet {
            target,
            path,
            value,
        } => Function::JsonSet {
            target: try_map_box(folder, target, Fold::fold_expression)?,
            path: try_map_box(folder, path, Fold::fold_expression)?,
            value: try_map_box(folder, value, Fold::fold_expression)?,
        },
        Function::JsonContains(left, right) => Function::JsonContains(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
        Function::JsonTypeof(expression) => {
            Function::JsonTypeof(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::JsonScalar(expression) => {
            Function::JsonScalar(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::JsonBuildArray(expressions) => {
            Function::JsonBuildArray(fold_expression_vec(folder, expressions)?)
        }
        Function::JsonBuildObject(pairs) => {
            let mut folded_pairs = Vec::with_capacity(pairs.len());

            for (key, value) in pairs {
                let key = folder.fold_expression(key)?;
                let value = folder.fold_expression(value)?;
                folded_pairs.push((key, value));
            }

            Function::JsonBuildObject(folded_pairs)
        }
        Function::JsonPathQueryFirst(target, path) => Function::JsonPathQueryFirst(
            try_map_box(folder, target, Fold::fold_expression)?,
            try_map_box(folder, path, Fold::fold_expression)?,
        ),
        Function::JsonPathQueryArray(target, path) => Function::JsonPathQueryArray(
            try_map_box(folder, target, Fold::fold_expression)?,
            try_map_box(folder, path, Fold::fold_expression)?,
        ),
        Function::ArrayLiteral {
            elements,
            element_type,
        } => Function::ArrayLiteral {
            elements: fold_expression_vec(folder, elements)?,
            element_type,
        },
        Function::ToJson(expression) => {
            Function::ToJson(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Coalesce(primary, fallback) => Function::Coalesce(
            try_map_box(folder, primary, Fold::fold_expression)?,
            try_map_box(folder, fallback, Fold::fold_expression)?,
        ),
        Function::Lower(expression) => {
            Function::Lower(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Upper(expression) => {
            Function::Upper(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::LowerInc(expression) => {
            Function::LowerInc(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::UpperInc(expression) => {
            Function::UpperInc(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::LowerInf(expression) => {
            Function::LowerInf(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::UpperInf(expression) => {
            Function::UpperInf(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::ExtractEpochMs(expression) => {
            Function::ExtractEpochMs(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::BinaryQuantize(expression) => {
            Function::BinaryQuantize(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Unnest(expressions) => {
            Function::Unnest(fold_expression_vec(folder, expressions)?)
        }
        Function::ArrayPositions(array, value) => Function::ArrayPositions(
            try_map_box(folder, array, Fold::fold_expression)?,
            try_map_box(folder, value, Fold::fold_expression)?,
        ),
        Function::RowNumber => Function::RowNumber,
        Function::ArrayAgg {
            expression,
            order_by,
        } => {
            let expression = try_map_box(folder, expression, Fold::fold_expression)?;
            let order_by = match order_by {
                Some(clause) => Some(folder.fold_order_by_clause(clause)?),
                None => None,
            };

            Function::ArrayAgg {
                expression,
                order_by,
            }
        }
        Function::JsonObjectAgg { key, value } => Function::JsonObjectAgg {
            key: try_map_box(folder, key, Fold::fold_expression)?,
            value: try_map_box(folder, value, Fold::fold_expression)?,
        },
        Function::JsonArrayElements(expression) => {
            Function::JsonArrayElements(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::JsonArrayElementsText(expression) => {
            Function::JsonArrayElementsText(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Count(Some(expression)) => Function::Count(Some(try_map_box(
            folder,
            expression,
            Fold::fold_expression,
        )?)),
        Function::Count(None) => Function::Count(None),
        Function::Ln(expression) => {
            Function::Ln(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Floor(expression) => {
            Function::Floor(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Trunc(expression) => {
            Function::Trunc(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::PgInputIsValid(expression, target_type) => Function::PgInputIsValid(
            try_map_box(folder, expression, Fold::fold_expression)?,
            target_type,
        ),
        Function::Md5(expression) => {
            Function::Md5(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Btrim(expression) => {
            Function::Btrim(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::CharLength(expression) => {
            Function::CharLength(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::ConcatWs {
            separator,
            expressions,
        } => Function::ConcatWs {
            separator: try_map_box(folder, separator, Fold::fold_expression)?,
            expressions: fold_expression_vec(folder, expressions)?,
        },
        Function::Substring { string, start } => Function::Substring {
            string: try_map_box(folder, string, Fold::fold_expression)?,
            start: try_map_box(folder, start, Fold::fold_expression)?,
        },
        Function::StringToArray(string, delimiter) => Function::StringToArray(
            try_map_box(folder, string, Fold::fold_expression)?,
            try_map_box(folder, delimiter, Fold::fold_expression)?,
        ),
        Function::RegexpReplace {
            string,
            pattern,
            replacement,
        } => Function::RegexpReplace {
            string: try_map_box(folder, string, Fold::fold_expression)?,
            pattern: try_map_box(folder, pattern, Fold::fold_expression)?,
            replacement: try_map_box(folder, replacement, Fold::fold_expression)?,
        },
        Function::JsonEach(expression) => {
            Function::JsonEach(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::L2Normalize(expression) => {
            Function::L2Normalize(try_map_box(folder, expression, Fold::fold_expression)?)
        }
        Function::Subvector {
            vector,
            start,
            count,
        } => Function::Subvector {
            vector: try_map_box(folder, vector, Fold::fold_expression)?,
            start,
            count,
        },
        Function::Now => Function::Now,
    };

    Try::from_output(rebuilt)
}

fn fold_expression_vec<F>(
    folder: &mut F,
    expressions: Vec<Expression>,
) -> F::Output<Vec<Expression>>
where
    F: Fold + ?Sized,
{
    let mut mapped = Vec::with_capacity(expressions.len());

    for expression in expressions {
        mapped.push(folder.fold_expression(expression)?);
    }

    Try::from_output(mapped)
}

/// Folds the left and right operands of `binary` using `folder`.
pub fn walk_binary_expression<F>(
    folder: &mut F,
    BinaryExpression { op, left, right }: BinaryExpression,
) -> F::Output<BinaryExpression>
where
    F: Fold + ?Sized,
{
    let left = try_map_box(folder, left, Fold::fold_expression)?;
    let right = try_map_box(folder, right, Fold::fold_expression)?;

    Try::from_output(BinaryExpression { op, left, right })
}

/// Folds the operand of `unary` using `folder`.
pub fn walk_unary_expression<F>(
    folder: &mut F,
    UnaryExpression { op, expr }: UnaryExpression,
) -> F::Output<UnaryExpression>
where
    F: Fold + ?Sized,
{
    let expr = try_map_box(folder, expr, Fold::fold_expression)?;

    Try::from_output(UnaryExpression { op, expr })
}

/// Folds each operand of `variadic` in order using `folder`.
pub fn walk_variadic_expression<F>(
    folder: &mut F,
    VariadicExpression { op, exprs }: VariadicExpression,
) -> F::Output<VariadicExpression>
where
    F: Fold + ?Sized,
{
    let exprs = fold_expression_vec(folder, exprs)?;

    Try::from_output(VariadicExpression { op, exprs })
}

/// Folds the partition expressions and `ORDER BY` clause of `window` using `folder`.
pub fn walk_window_definition<F>(
    folder: &mut F,
    WindowDefinition {
        partition_by,
        order_by,
    }: WindowDefinition,
) -> F::Output<WindowDefinition>
where
    F: Fold + ?Sized,
{
    let partition_by = match partition_by {
        Some(partitions) => {
            let (first, rest) = partitions.into_first_and_rest();
            let mut mapped = NonEmptyVec::from(folder.fold_expression(first)?);

            for expression in rest {
                mapped.push(folder.fold_expression(expression)?);
            }

            Some(mapped)
        }
        None => None,
    };

    let order_by = match order_by {
        Some(clause) => Some(folder.fold_order_by_clause(clause)?),
        None => None,
    };

    Try::from_output(WindowDefinition {
        partition_by,
        order_by,
    })
}

/// Folds the [`SortBy`] entries of `order_by` using `folder`.
pub fn walk_order_by_clause<F>(
    folder: &mut F,
    OrderByClause { sort_by }: OrderByClause,
) -> F::Output<OrderByClause>
where
    F: Fold + ?Sized,
{
    let (first, rest) = sort_by.into_first_and_rest();
    let mut mapped = NonEmptyVec::from(folder.fold_sort_by(first)?);

    for entry in rest {
        mapped.push(folder.fold_sort_by(entry)?);
    }

    Try::from_output(OrderByClause { sort_by: mapped })
}

/// Folds the key expression of `sort_by` using `folder`.
pub fn walk_sort_by<F>(
    folder: &mut F,
    SortBy {
        expression,
        direction,
        nulls,
    }: SortBy,
) -> F::Output<SortBy>
where
    F: Fold + ?Sized,
{
    let expression = folder.fold_expression(expression)?;

    Try::from_output(SortBy {
        expression,
        direction,
        nulls,
    })
}
