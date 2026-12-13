//! By-value folders over the PostgreSQL query AST.
//!
//! [`Fold`] supports fallible or short-circuiting rewrites parameterized over any [`Try`] carrier
//! (`Result<T, E>`, `Option<T>`, or `ControlFlow<B, T>`). Infallible folds are expressed through
//! `Result<T, !>`, or `ControlFlow<!, T>`.
//!
//! For read-only inspection or in-place mutation without rebuilding nodes, implement [`Visitor`] or
//! [`VisitorMut`].
//!
//! # Subquery descent
//!
//! Default expression folding ([`Fold::fold_expression`]) enters [`ExpressionKind::Select`],
//! [`ExpressionKind::Exists`], and [`QuantifiedOperand::Subquery`] through
//! [`Fold::fold_select_statement`], as the visitors do. For
//! expression-local folding that stops at subquery boundaries, override `fold_select_statement` to
//! return the statement unchanged. Whole-statement folds observe the SQL scoping rules listed in
//! [`visit`].
//!
//! [`Visitor`]: super::Visitor
//! [`VisitorMut`]: super::VisitorMut
//! [`visit`]: super::visit#subquery-descent-and-scoping

use core::ops::{ControlFlow, FromResidual, Try};

use crate::store::postgres::query::{
    Parameter, ParameterIndex,
    ast::{
        BinaryExpression, ColumnName, ColumnReference, CommonTableExpression, Constant, Expression,
        ExpressionKind, FromItem, Function, GroupByClause, GroupingElement, Identifier,
        NonEmptyVec, OrderByClause, QuantifiedExpression, QuantifiedOperand, SelectClause,
        SelectExpression, SelectQuantifier, SelectStatement, SimpleSelect, SortBy, Statement,
        TableName, TableReference, UnaryExpression, VariadicExpression, WindowDefinition,
        WithClause,
    },
};

/// Uninhabited type proving that an infallible [`Fold`] never short-circuits.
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

/// Fallible by-value folder over the PostgreSQL query AST.
///
/// Each `fold_*` method consumes its AST node by value and returns a transformed node inside
/// [`Self::Output`]. Default implementations delegate to the companion `walk_*` helpers in this
/// module, propagating residuals early through [`Try`].
///
/// For transformations that cannot fail, use `Result<T, !>` as the [`Self::Output`] type, and
/// `Result<!, !>` as the [`Self::Residual`] type.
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
///     Constant, Expression, ExpressionNullability, Fold, ParameterIndex, PostgresType,
///     Transpile as _,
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
/// let parameter = Expression::parameter(
///     ParameterIndex::MIN,
///     PostgresType::Int4,
///     ExpressionNullability::NonNull,
/// );
///
/// assert_eq!(
///     shift(parameter.equal(Constant::U32(5)), 2)?.transpile_to_string(),
///     "($3::int4) = 5"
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

    /// Folds a top-level SQL [`Statement`], folding its body by default.
    fn fold_statement(&mut self, statement: Statement) -> Self::Output<Statement> {
        walk_statement(self, statement)
    }

    /// Folds a [`SelectStatement`], folding its `WITH`, select, and `ORDER BY` clauses by default.
    ///
    /// Subqueries in [`ExpressionKind::Select`], [`ExpressionKind::Exists`],
    /// [`QuantifiedOperand::Subquery`] and [`FromItem::Subquery`] reach this method.
    fn fold_select_statement(&mut self, select: SelectStatement) -> Self::Output<SelectStatement> {
        walk_select_statement(self, select)
    }

    /// Folds a `WITH` clause, folding each [`CommonTableExpression`] in order by default.
    fn fold_with_clause(&mut self, with_clause: WithClause) -> Self::Output<WithClause> {
        walk_with_clause(self, with_clause)
    }

    /// Folds a [`CommonTableExpression`], folding its name, column list, and query body by default.
    fn fold_common_table_expression(
        &mut self,
        common_table_expression: CommonTableExpression,
    ) -> Self::Output<CommonTableExpression> {
        walk_common_table_expression(self, common_table_expression)
    }

    /// Folds a [`SelectClause`], folding the branches of a set operation left to right by default.
    fn fold_select_clause(&mut self, select_clause: SelectClause) -> Self::Output<SelectClause> {
        walk_select_clause(self, select_clause)
    }

    /// Folds a [`SimpleSelect`], folding its clauses in SQL render order by default.
    fn fold_simple_select(&mut self, select: SimpleSelect) -> Self::Output<SimpleSelect> {
        walk_simple_select(self, select)
    }

    /// Folds a [`SelectQuantifier`], folding the key expressions of `DISTINCT ON` by default.
    fn fold_select_quantifier(
        &mut self,
        quantifier: SelectQuantifier,
    ) -> Self::Output<SelectQuantifier> {
        walk_select_quantifier(self, quantifier)
    }

    /// Folds a `SELECT` target item and its optional alias or table qualifier.
    fn fold_select_expression(
        &mut self,
        select_expression: SelectExpression,
    ) -> Self::Output<SelectExpression> {
        walk_select_expression(self, select_expression)
    }

    /// Folds a [`FromItem`] source or join tree in SQL render order by default.
    fn fold_from_item<'id>(&mut self, from_item: FromItem<'id>) -> Self::Output<FromItem<'id>> {
        walk_from_item(self, from_item)
    }

    /// Folds a `GROUP BY` clause, folding each [`GroupingElement`] in order by default.
    fn fold_group_by_clause(&mut self, group_by: GroupByClause) -> Self::Output<GroupByClause> {
        walk_group_by_clause(self, group_by)
    }

    /// Folds a [`GroupingElement`], folding its expressions in order by default.
    fn fold_grouping_element(
        &mut self,
        grouping_element: GroupingElement,
    ) -> Self::Output<GroupingElement> {
        walk_grouping_element(self, grouping_element)
    }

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

    /// Folds a [`TableReference`] leaf in a `FROM` table or `table.*` projection.
    ///
    /// Table qualifiers on a [`ColumnReference`] reach [`Self::fold_column_reference`].
    fn fold_table_reference<'id>(
        &mut self,
        table: TableReference<'id>,
    ) -> Self::Output<TableReference<'id>> {
        Try::from_output(table)
    }

    /// Folds a [`TableName`] leaf binding a CTE or `FROM` relation alias.
    fn fold_table_name<'id>(&mut self, table_name: TableName<'id>) -> Self::Output<TableName<'id>> {
        Try::from_output(table_name)
    }

    /// Folds a [`ColumnName`] leaf in a CTE, `FROM` alias, `USING` list, or field access.
    ///
    /// Column names on a [`ColumnReference`] reach [`Self::fold_column_reference`].
    fn fold_column_name<'id>(
        &mut self,
        column_name: ColumnName<'id>,
    ) -> Self::Output<ColumnName<'id>> {
        Try::from_output(column_name)
    }

    /// Folds an output-column [`Identifier`] alias leaf.
    fn fold_identifier<'id>(
        &mut self,
        identifier: Identifier<'id>,
    ) -> Self::Output<Identifier<'id>> {
        Try::from_output(identifier)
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

    /// Folds a [`QuantifiedExpression`], folding both operands by default.
    fn fold_quantified_expression(
        &mut self,
        quantified: QuantifiedExpression,
    ) -> Self::Output<QuantifiedExpression> {
        walk_quantified_expression(self, quantified)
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

fn try_map_option<F, T>(
    folder: &mut F,
    option: Option<T>,
    func: impl FnOnce(&mut F, T) -> F::Output<T>,
) -> F::Output<Option<T>>
where
    F: Fold + ?Sized,
{
    Try::from_output(match option {
        Some(value) => Some(func(folder, value)?),
        None => None,
    })
}

fn try_map_vec<F, T>(
    folder: &mut F,
    values: Vec<T>,
    mut func: impl FnMut(&mut F, T) -> F::Output<T>,
) -> F::Output<Vec<T>>
where
    F: Fold + ?Sized,
{
    let mut mapped = Vec::with_capacity(values.len());

    for value in values {
        mapped.push(func(folder, value)?);
    }

    Try::from_output(mapped)
}

fn try_map_non_empty<F, T>(
    folder: &mut F,
    values: NonEmptyVec<T>,
    mut func: impl FnMut(&mut F, T) -> F::Output<T>,
) -> F::Output<NonEmptyVec<T>>
where
    F: Fold + ?Sized,
{
    let (first, rest) = values.into_first_and_rest();
    let mut mapped = NonEmptyVec::from(func(folder, first)?);

    for value in rest {
        mapped.push(func(folder, value)?);
    }

    Try::from_output(mapped)
}

/// Folds the inner query of `statement` using `folder`.
pub fn walk_statement<F>(folder: &mut F, statement: Statement) -> F::Output<Statement>
where
    F: Fold + ?Sized,
{
    Try::from_output(match statement {
        Statement::Select(select) => Statement::Select(folder.fold_select_statement(select)?),
    })
}

/// Folds the `WITH`, [`SelectClause`], and `ORDER BY` clauses of `select` using `folder`.
pub fn walk_select_statement<F>(
    folder: &mut F,
    SelectStatement {
        with,
        select_clause,
        order_by,
        limit,
        offset,
    }: SelectStatement,
) -> F::Output<SelectStatement>
where
    F: Fold + ?Sized,
{
    let with = try_map_option(folder, with, Fold::fold_with_clause)?;
    let select_clause = folder.fold_select_clause(select_clause)?;
    let order_by = try_map_option(folder, order_by, Fold::fold_order_by_clause)?;

    Try::from_output(SelectStatement {
        with,
        select_clause,
        order_by,
        limit,
        offset,
    })
}

/// Folds each [`CommonTableExpression`] of `with_clause` in order using `folder`.
pub fn walk_with_clause<F>(
    folder: &mut F,
    WithClause {
        recursive,
        common_table_expressions,
    }: WithClause,
) -> F::Output<WithClause>
where
    F: Fold + ?Sized,
{
    let common_table_expressions = try_map_non_empty(
        folder,
        common_table_expressions,
        Fold::fold_common_table_expression,
    )?;

    Try::from_output(WithClause {
        recursive,
        common_table_expressions,
    })
}

/// Folds the name, optional columns, and query body of `common_table_expression` using `folder`.
pub fn walk_common_table_expression<F>(
    folder: &mut F,
    CommonTableExpression {
        name,
        columns,
        statement,
        materialization,
    }: CommonTableExpression,
) -> F::Output<CommonTableExpression>
where
    F: Fold + ?Sized,
{
    let name = folder.fold_table_name(name)?;
    let columns = try_map_option(folder, columns, |folder, columns| {
        try_map_non_empty(folder, columns, Fold::fold_column_name)
    })?;
    let statement = folder.fold_statement(statement)?;

    Try::from_output(CommonTableExpression {
        name,
        columns,
        statement,
        materialization,
    })
}

/// Folds the branches of `select_clause` left to right using `folder`.
pub fn walk_select_clause<F>(folder: &mut F, select_clause: SelectClause) -> F::Output<SelectClause>
where
    F: Fold + ?Sized,
{
    Try::from_output(match select_clause {
        SelectClause::Simple(select) => {
            SelectClause::Simple(try_map_box(folder, select, Fold::fold_simple_select)?)
        }
        SelectClause::SetOperation {
            left,
            operator,
            quantifier,
            right,
        } => SelectClause::SetOperation {
            left: try_map_box(folder, left, Fold::fold_select_clause)?,
            operator,
            quantifier,
            right: try_map_box(folder, right, Fold::fold_select_clause)?,
        },
    })
}

/// Folds the clauses of `select` in SQL render order using `folder`.
pub fn walk_simple_select<F>(
    folder: &mut F,
    SimpleSelect {
        quantifier,
        selects,
        from,
        where_clause,
        group_by,
        having,
    }: SimpleSelect,
) -> F::Output<SimpleSelect>
where
    F: Fold + ?Sized,
{
    let quantifier = try_map_option(folder, quantifier, Fold::fold_select_quantifier)?;
    let selects = try_map_vec(folder, selects, Fold::fold_select_expression)?;
    let from = try_map_option(folder, from, Fold::fold_from_item)?;
    let where_clause = try_map_option(folder, where_clause, Fold::fold_expression)?;
    let group_by = try_map_option(folder, group_by, Fold::fold_group_by_clause)?;
    let having = try_map_option(folder, having, Fold::fold_expression)?;

    Try::from_output(SimpleSelect {
        quantifier,
        selects,
        from,
        where_clause,
        group_by,
        having,
    })
}

/// Folds the `DISTINCT ON` expressions of `quantifier` using `folder`.
pub fn walk_select_quantifier<F>(
    folder: &mut F,
    quantifier: SelectQuantifier,
) -> F::Output<SelectQuantifier>
where
    F: Fold + ?Sized,
{
    Try::from_output(match quantifier {
        SelectQuantifier::All => SelectQuantifier::All,
        SelectQuantifier::Distinct => SelectQuantifier::Distinct,
        SelectQuantifier::DistinctOn(expressions) => SelectQuantifier::DistinctOn(
            try_map_non_empty(folder, expressions, Fold::fold_expression)?,
        ),
    })
}

/// Folds the expression, alias, or wildcard qualifier of `select_expression` using `folder`.
pub fn walk_select_expression<F>(
    folder: &mut F,
    select_expression: SelectExpression,
) -> F::Output<SelectExpression>
where
    F: Fold + ?Sized,
{
    Try::from_output(match select_expression {
        SelectExpression::Expression {
            expression,
            output_name,
        } => SelectExpression::Expression {
            expression: folder.fold_expression(expression)?,
            output_name: try_map_option(folder, output_name, Fold::fold_identifier)?,
        },
        SelectExpression::Asterisk(table) => {
            SelectExpression::Asterisk(try_map_option(folder, table, Fold::fold_table_reference)?)
        }
    })
}

/// Folds the sources, joins, conditions, and aliases of `from_item` using `folder`.
pub fn walk_from_item<'id, F>(folder: &mut F, from_item: FromItem<'id>) -> F::Output<FromItem<'id>>
where
    F: Fold + ?Sized,
{
    Try::from_output(match from_item {
        FromItem::Table {
            only,
            table,
            alias,
            column_aliases,
            tablesample,
        } => FromItem::Table {
            only,
            table: folder.fold_table_reference(table)?,
            alias: try_map_option(folder, alias, Fold::fold_table_name)?,
            column_aliases: try_map_vec(folder, column_aliases, Fold::fold_column_name)?,
            tablesample,
        },
        FromItem::Subquery {
            lateral,
            statement,
            alias,
            column_aliases,
        } => FromItem::Subquery {
            lateral,
            statement: try_map_box(folder, statement, Fold::fold_select_statement)?,
            alias: try_map_option(folder, alias, Fold::fold_table_name)?,
            column_aliases: try_map_vec(folder, column_aliases, Fold::fold_column_name)?,
        },
        FromItem::Function {
            lateral,
            function,
            with_ordinality,
            alias,
            column_aliases,
        } => FromItem::Function {
            lateral,
            function: folder.fold_function(function)?,
            with_ordinality,
            alias: try_map_option(folder, alias, Fold::fold_table_name)?,
            column_aliases: try_map_vec(folder, column_aliases, Fold::fold_column_name)?,
        },
        FromItem::JoinOn {
            left,
            join_type,
            right,
            condition,
        } => FromItem::JoinOn {
            left: try_map_box(folder, left, Fold::fold_from_item)?,
            join_type,
            right: try_map_box(folder, right, Fold::fold_from_item)?,
            condition: try_map_vec(folder, condition, Fold::fold_expression)?,
        },
        FromItem::JoinUsing {
            left,
            join_type,
            right,
            columns,
            alias,
        } => FromItem::JoinUsing {
            left: try_map_box(folder, left, Fold::fold_from_item)?,
            join_type,
            right: try_map_box(folder, right, Fold::fold_from_item)?,
            columns: try_map_vec(folder, columns, Fold::fold_column_name)?,
            alias: try_map_option(folder, alias, Fold::fold_table_name)?,
        },
        FromItem::CrossJoin { left, right } => FromItem::CrossJoin {
            left: try_map_box(folder, left, Fold::fold_from_item)?,
            right: try_map_box(folder, right, Fold::fold_from_item)?,
        },
        FromItem::NaturalJoin {
            left,
            join_type,
            right,
        } => FromItem::NaturalJoin {
            left: try_map_box(folder, left, Fold::fold_from_item)?,
            join_type,
            right: try_map_box(folder, right, Fold::fold_from_item)?,
        },
    })
}

/// Folds each [`GroupingElement`] of `group_by` in order using `folder`.
pub fn walk_group_by_clause<F>(
    folder: &mut F,
    GroupByClause {
        quantifier,
        grouping_elements,
    }: GroupByClause,
) -> F::Output<GroupByClause>
where
    F: Fold + ?Sized,
{
    let grouping_elements =
        try_map_non_empty(folder, grouping_elements, Fold::fold_grouping_element)?;

    Try::from_output(GroupByClause {
        quantifier,
        grouping_elements,
    })
}

/// Folds the grouped expressions of `grouping_element` using `folder`.
pub fn walk_grouping_element<F>(
    folder: &mut F,
    grouping_element: GroupingElement,
) -> F::Output<GroupingElement>
where
    F: Fold + ?Sized,
{
    Try::from_output(match grouping_element {
        GroupingElement::Empty => GroupingElement::Empty,
        GroupingElement::Expressions(expressions) => GroupingElement::Expressions(
            try_map_non_empty(folder, expressions, Fold::fold_expression)?,
        ),
    })
}

fn fold_case_when<F>(
    folder: &mut F,
    conditions: Vec<(Expression, Expression)>,
    else_result: Option<Box<Expression>>,
) -> F::Output<ExpressionKind>
where
    F: Fold + ?Sized,
{
    let mut folded_conditions = Vec::with_capacity(conditions.len());

    for (condition, result) in conditions {
        let condition = folder.fold_expression(condition)?;
        let result = folder.fold_expression(result)?;

        folded_conditions.push((condition, result));
    }

    let folded_else = match else_result {
        Some(else_expression) => Some(try_map_box(folder, else_expression, Fold::fold_expression)?),
        None => None,
    };

    Try::from_output(ExpressionKind::CaseWhen {
        conditions: folded_conditions,
        else_result: folded_else,
    })
}

/// Folds the direct children of `expression` using `folder` and reassembles the node.
///
/// The reassembled expression derives its info again from the folded children. A column reference
/// and a parameter keep the info that was stated for them.
///
/// Subqueries inside [`ExpressionKind::Select`], [`ExpressionKind::Exists`], and
/// [`QuantifiedOperand::Subquery`] enter [`Fold::fold_select_statement`].
pub fn walk_expression<F>(folder: &mut F, expression: Expression) -> F::Output<Expression>
where
    F: Fold + ?Sized,
{
    let Expression { kind, info } = expression;

    let kind = match kind {
        ExpressionKind::ColumnReference(column) => {
            ExpressionKind::ColumnReference(folder.fold_column_reference(column)?)
        }
        ExpressionKind::Parameter(Parameter { index, r#type }) => {
            ExpressionKind::Parameter(Parameter {
                index: folder.fold_parameter(index)?,
                r#type,
            })
        }
        ExpressionKind::Constant(constant) => {
            ExpressionKind::Constant(folder.fold_constant(constant)?)
        }
        ExpressionKind::Function(function) => {
            ExpressionKind::Function(folder.fold_function(function)?)
        }
        ExpressionKind::Window(target, window) => ExpressionKind::Window(
            try_map_box(folder, target, Fold::fold_expression)?,
            folder.fold_window_definition(window)?,
        ),
        ExpressionKind::Cast(inner, target_type) => ExpressionKind::Cast(
            try_map_box(folder, inner, Fold::fold_expression)?,
            target_type,
        ),
        ExpressionKind::Collate(inner, collation) => ExpressionKind::Collate(
            try_map_box(folder, inner, Fold::fold_expression)?,
            collation,
        ),
        ExpressionKind::FieldAccess { expr, field } => ExpressionKind::FieldAccess {
            expr: try_map_box(folder, expr, Fold::fold_expression)?,
            field: folder.fold_column_name(field)?,
        },
        ExpressionKind::ArrayElement { expr, index } => ExpressionKind::ArrayElement {
            expr: try_map_box(folder, expr, Fold::fold_expression)?,
            index,
        },
        ExpressionKind::ArraySlice { expr, lower, upper } => ExpressionKind::ArraySlice {
            expr: try_map_box(folder, expr, Fold::fold_expression)?,
            lower: try_map_box(folder, lower, Fold::fold_expression)?,
            upper: try_map_box(folder, upper, Fold::fold_expression)?,
        },
        ExpressionKind::Row(expressions) => {
            ExpressionKind::Row(fold_expression_vec(folder, expressions)?)
        }
        ExpressionKind::Select(subquery) => {
            ExpressionKind::Select(try_map_box(folder, subquery, Fold::fold_select_statement)?)
        }
        ExpressionKind::Exists(subquery) => {
            ExpressionKind::Exists(try_map_box(folder, subquery, Fold::fold_select_statement)?)
        }
        ExpressionKind::CaseWhen {
            conditions,
            else_result,
        } => fold_case_when(folder, conditions, else_result)?,
        ExpressionKind::Unary(unary) => ExpressionKind::Unary(folder.fold_unary_expression(unary)?),
        ExpressionKind::Binary(binary) => {
            ExpressionKind::Binary(folder.fold_binary_expression(binary)?)
        }
        ExpressionKind::Quantified(quantified) => {
            ExpressionKind::Quantified(folder.fold_quantified_expression(quantified)?)
        }
        ExpressionKind::Variadic(variadic) => {
            ExpressionKind::Variadic(folder.fold_variadic_expression(variadic)?)
        }
        ExpressionKind::Grouped(inner) => {
            ExpressionKind::Grouped(try_map_box(folder, inner, Fold::fold_expression)?)
        }
        ExpressionKind::StartsWith(left, right) => ExpressionKind::StartsWith(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
        ExpressionKind::EndsWith(left, right) => ExpressionKind::EndsWith(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
        ExpressionKind::ContainsSegment(left, right) => ExpressionKind::ContainsSegment(
            try_map_box(folder, left, Fold::fold_expression)?,
            try_map_box(folder, right, Fold::fold_expression)?,
        ),
    };

    let mut rebuilt = Expression { kind, info };
    rebuilt.recompute_info();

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
    try_map_vec(folder, expressions, Fold::fold_expression)
}

/// Folds the left and right operands of `binary` using `folder`.
pub fn walk_binary_expression<F>(
    folder: &mut F,
    BinaryExpression {
        op,
        left,
        right,
        operator,
    }: BinaryExpression,
) -> F::Output<BinaryExpression>
where
    F: Fold + ?Sized,
{
    let left = try_map_box(folder, left, Fold::fold_expression)?;
    let right = try_map_box(folder, right, Fold::fold_expression)?;

    Try::from_output(BinaryExpression {
        op,
        left,
        right,
        operator,
    })
}

/// Folds the left and right operands of `quantified` using `folder`.
///
/// A [`QuantifiedOperand::Subquery`] enters [`Fold::fold_select_statement`].
pub fn walk_quantified_expression<F>(
    folder: &mut F,
    QuantifiedExpression {
        op,
        quantifier,
        left,
        right,
        operator,
    }: QuantifiedExpression,
) -> F::Output<QuantifiedExpression>
where
    F: Fold + ?Sized,
{
    let left = try_map_box(folder, left, Fold::fold_expression)?;
    let right = match right {
        QuantifiedOperand::Array(array) => {
            QuantifiedOperand::Array(try_map_box(folder, array, Fold::fold_expression)?)
        }
        QuantifiedOperand::Subquery(subquery) => {
            QuantifiedOperand::Subquery(try_map_box(folder, subquery, Fold::fold_select_statement)?)
        }
    };

    Try::from_output(QuantifiedExpression {
        op,
        quantifier,
        left,
        right,
        operator,
    })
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
    let partition_by = try_map_option(folder, partition_by, |folder, partitions| {
        try_map_non_empty(folder, partitions, Fold::fold_expression)
    })?;
    let order_by = try_map_option(folder, order_by, Fold::fold_order_by_clause)?;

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
    let sort_by = try_map_non_empty(folder, sort_by, Fold::fold_sort_by)?;

    Try::from_output(OrderByClause { sort_by })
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
