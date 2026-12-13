//! Mutable in-place depth-first traversal over the PostgreSQL query AST.

use core::ops::Try;

use crate::store::postgres::query::{
    Parameter, ParameterIndex,
    ast::{
        BinaryExpression, ColumnName, ColumnReference, CommonTableExpression, Constant, Expression,
        ExpressionKind, FromItem, Function, GroupByClause, GroupingElement, Identifier,
        OrderByClause, QuantifiedExpression, QuantifiedOperand, SelectClause, SelectExpression,
        SelectQuantifier, SelectStatement, SimpleSelect, SortBy, Statement, TableName,
        TableReference, UnaryExpression, VariadicExpression, WindowDefinition, WithClause,
    },
};

macro_rules! try_ok {
    () => {
        Try::from_output(())
    };
}

/// Mutable in-place depth-first visitor over the PostgreSQL query AST.
///
/// Each `visit_*` method receives a mutable borrow of its AST node and delegates to the matching
/// `walk_*` helper by default, visiting children in SQL render order and terminating early whenever
/// a step returns a residual through [`Try`].
///
/// # Implementation Note
///
/// Override the `visit_*` methods for the AST nodes your pass mutates. Call the matching `walk_*`
/// function before or after your mutation to control pre-order versus post-order rewriting, or
/// skip `walk_*` to leave children untouched.
///
/// # Example
///
/// ```rust
/// use hash_graph_postgres_store::store::postgres::query::{
///     Expression, ExpressionNullability, FromItem, ParameterIndex, PostgresType,
///     SelectExpression, SelectStatement, SimpleSelect, Table, Transpile as _, VisitorMut,
/// };
///
/// struct ShiftParameters {
///     offset: usize,
/// }
///
/// impl VisitorMut for ShiftParameters {
///     type Result = Result<(), !>;
///
///     fn visit_parameter(&mut self, index: &mut ParameterIndex) -> Self::Result {
///         index.increment_by(self.offset);
///
///         Ok(())
///     }
/// }
///
/// let parameter = |index| {
///     Expression::parameter(
///         ParameterIndex::new(index).expect("non-zero"),
///         PostgresType::Uuid,
///         ExpressionNullability::NonNull,
///     )
/// };
/// let subquery = SelectStatement::from(
///     SimpleSelect::builder()
///         .selects(vec![SelectExpression::new(parameter(2))])
///         .from(FromItem::table(Table::OntologyIds).build())
///         .build(),
/// );
/// let statement = SelectStatement::from(
///     SimpleSelect::builder()
///         .selects(vec![SelectExpression::new(parameter(1))])
///         .where_clause(Expression::exists(subquery))
///         .build(),
/// );
///
/// fn shift_parameters(mut statement: SelectStatement, offset: usize) -> SelectStatement {
///     Ok(()) = ShiftParameters { offset }.visit_select_statement(&mut statement);
///
///     statement
/// }
///
/// assert_eq!(
///     shift_parameters(statement, 5).transpile_to_string(),
///     "SELECT ($6::uuid)\nWHERE EXISTS (SELECT ($7::uuid)\nFROM \"ontology_ids\")"
/// );
/// ```
pub trait VisitorMut {
    /// Early-exit outcome of each mutable visit step, such as [`ControlFlow`] or [`Result`].
    ///
    /// [`ControlFlow`]: core::ops::ControlFlow
    type Result: Try<Output = ()>;

    /// Traverses a top-level SQL [`Statement`] mutably, recursing into its body by default.
    fn visit_statement(&mut self, statement: &mut Statement) -> Self::Result {
        walk_statement(self, statement)
    }

    /// Traverses a [`SelectStatement`] mutably across `WITH`, select, and `ORDER BY` clauses.
    fn visit_select_statement(&mut self, select: &mut SelectStatement) -> Self::Result {
        walk_select_statement(self, select)
    }

    /// Traverses every [`CommonTableExpression`] in a `WITH` clause mutably in order.
    fn visit_with_clause(&mut self, with_clause: &mut WithClause) -> Self::Result {
        walk_with_clause(self, with_clause)
    }

    /// Traverses a [`CommonTableExpression`] name, column list, and query body mutably.
    fn visit_common_table_expression(
        &mut self,
        common_table_expression: &mut CommonTableExpression,
    ) -> Self::Result {
        walk_common_table_expression(self, common_table_expression)
    }

    /// Traverses a [`SelectClause`] mutably, descending left-to-right across set operations.
    fn visit_select_clause(&mut self, select_clause: &mut SelectClause) -> Self::Result {
        walk_select_clause(self, select_clause)
    }

    /// Traverses a [`SimpleSelect`] mutably in SQL clause render order.
    fn visit_simple_select(&mut self, select: &mut SimpleSelect) -> Self::Result {
        walk_simple_select(self, select)
    }

    /// Traverses the key expressions of a `DISTINCT ON` [`SelectQuantifier`] mutably.
    fn visit_select_quantifier(&mut self, quantifier: &mut SelectQuantifier) -> Self::Result {
        walk_select_quantifier(self, quantifier)
    }

    /// Traverses a `SELECT` target item and its optional alias or table qualifier mutably.
    fn visit_select_expression(
        &mut self,
        select_expression: &mut SelectExpression,
    ) -> Self::Result {
        walk_select_expression(self, select_expression)
    }

    /// Traverses a [`FromItem`] source or join tree mutably in SQL render order.
    fn visit_from_item(&mut self, from_item: &mut FromItem<'_>) -> Self::Result {
        walk_from_item(self, from_item)
    }

    /// Traverses the grouping elements of a `GROUP BY` clause mutably in order.
    fn visit_group_by_clause(&mut self, group_by: &mut GroupByClause) -> Self::Result {
        walk_group_by_clause(self, group_by)
    }

    /// Traverses the expressions inside a `GROUP BY` [`GroupingElement`] mutably.
    fn visit_grouping_element(&mut self, grouping_element: &mut GroupingElement) -> Self::Result {
        walk_grouping_element(self, grouping_element)
    }

    /// Traverses the [`SortBy`] keys of an `ORDER BY` clause mutably in order.
    fn visit_order_by_clause(&mut self, order_by: &mut OrderByClause) -> Self::Result {
        walk_order_by_clause(self, order_by)
    }

    /// Traverses the sort-key expression of a [`SortBy`] item mutably.
    fn visit_sort_by(&mut self, sort_by: &mut SortBy) -> Self::Result {
        walk_sort_by(self, sort_by)
    }

    /// Traverses an [`Expression`] mutably, including nested `SELECT` and `EXISTS` subqueries.
    fn visit_expression(&mut self, expression: &mut Expression) -> Self::Result {
        walk_expression(self, expression)
    }

    /// Traverses the left and right operands of a [`QuantifiedExpression`] mutably.
    fn visit_quantified_expression(
        &mut self,
        quantified: &mut QuantifiedExpression,
    ) -> Self::Result {
        walk_quantified_expression(self, quantified)
    }

    /// Traverses the operand of a [`UnaryExpression`] mutably.
    fn visit_unary_expression(&mut self, unary: &mut UnaryExpression) -> Self::Result {
        walk_unary_expression(self, unary)
    }

    /// Traverses the left and right operands of a [`BinaryExpression`] mutably.
    fn visit_binary_expression(&mut self, binary: &mut BinaryExpression) -> Self::Result {
        walk_binary_expression(self, binary)
    }

    /// Traverses the operands of a [`VariadicExpression`] mutably in order.
    fn visit_variadic_expression(&mut self, variadic: &mut VariadicExpression) -> Self::Result {
        walk_variadic_expression(self, variadic)
    }

    /// Traverses the arguments and optional ordering of a [`Function`] call mutably.
    fn visit_function(&mut self, function: &mut Function) -> Self::Result {
        walk_function(self, function)
    }

    /// Traverses the `PARTITION BY` and `ORDER BY` clauses of a [`WindowDefinition`] mutably.
    fn visit_window_definition(&mut self, window: &mut WindowDefinition) -> Self::Result {
        walk_window_definition(self, window)
    }

    /// Inspects or rewrites a 1-based `$n` parameter placeholder index in place.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_parameter(&mut self, index: &mut ParameterIndex) -> Self::Result {
        try_ok!()
    }

    /// Inspects or rewrites an inline SQL [`Constant`] literal in place.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_constant(&mut self, constant: &mut Constant) -> Self::Result {
        try_ok!()
    }

    /// Inspects or rewrites a possibly table-qualified [`ColumnReference`] leaf in place.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_column_reference(&mut self, column: &mut ColumnReference<'_>) -> Self::Result {
        try_ok!()
    }

    /// Inspects or rewrites a [`TableReference`] in a `FROM` table or `table.*` projection.
    ///
    /// Table qualifiers on a [`ColumnReference`] reach [`Self::visit_column_reference`].
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_table_reference(&mut self, table: &mut TableReference<'_>) -> Self::Result {
        try_ok!()
    }

    /// Inspects or rewrites a [`TableName`] binding a CTE or `FROM` relation alias.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_table_name(&mut self, table_name: &mut TableName<'_>) -> Self::Result {
        try_ok!()
    }

    /// Inspects or rewrites a [`ColumnName`] in a CTE, `FROM` alias, `USING`, or field.
    ///
    /// Column names on a [`ColumnReference`] reach [`Self::visit_column_reference`].
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_column_name(&mut self, column_name: &mut ColumnName<'_>) -> Self::Result {
        try_ok!()
    }

    /// Inspects or rewrites an output-column [`Identifier`] alias in place.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_identifier(&mut self, identifier: &mut Identifier<'_>) -> Self::Result {
        try_ok!()
    }
}

/// Walks the inner query of `statement` mutably using `visitor`.
pub fn walk_statement<V>(visitor: &mut V, statement: &mut Statement) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match statement {
        Statement::Select(select) => visitor.visit_select_statement(select),
    }
}

/// Walks the `WITH`, [`SelectClause`], and `ORDER BY` clauses of `select` mutably.
pub fn walk_select_statement<V>(
    visitor: &mut V,
    SelectStatement {
        with,
        select_clause,
        order_by,
        limit: _,
        offset: _,
    }: &mut SelectStatement,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    if let Some(with_clause) = with {
        visitor.visit_with_clause(with_clause)?;
    }

    visitor.visit_select_clause(select_clause)?;

    if let Some(order_by) = order_by {
        visitor.visit_order_by_clause(order_by)?;
    }

    try_ok!()
}

/// Walks each [`CommonTableExpression`] of `with_clause` mutably in order using `visitor`.
pub fn walk_with_clause<V>(
    visitor: &mut V,
    WithClause {
        recursive: _,
        common_table_expressions,
    }: &mut WithClause,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    for common_table_expression in common_table_expressions.as_mut() {
        visitor.visit_common_table_expression(common_table_expression)?;
    }

    try_ok!()
}

/// Walks the name, optional columns, and query body of `common_table_expression` mutably.
pub fn walk_common_table_expression<V>(
    visitor: &mut V,
    CommonTableExpression {
        name,
        columns,
        statement,
        materialization: _,
    }: &mut CommonTableExpression,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    visitor.visit_table_name(name)?;

    if let Some(columns) = columns {
        for column in columns.as_mut() {
            visitor.visit_column_name(column)?;
        }
    }

    visitor.visit_statement(statement)
}

/// Walks `select_clause` mutably, visiting left and right branches of set operations in order.
pub fn walk_select_clause<V>(visitor: &mut V, select_clause: &mut SelectClause) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match select_clause {
        SelectClause::Simple(select) => visitor.visit_simple_select(select),
        SelectClause::SetOperation {
            left,
            operator: _,
            quantifier: _,
            right,
        } => {
            visitor.visit_select_clause(left)?;
            visitor.visit_select_clause(right)
        }
    }
}

/// Walks the clauses of `select` mutably in SQL render order using `visitor`.
pub fn walk_simple_select<V>(
    visitor: &mut V,
    SimpleSelect {
        quantifier,
        selects,
        from,
        where_clause,
        group_by,
        having,
    }: &mut SimpleSelect,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    if let Some(quantifier) = quantifier {
        visitor.visit_select_quantifier(quantifier)?;
    }

    for select_expression in selects {
        visitor.visit_select_expression(select_expression)?;
    }

    if let Some(from_item) = from {
        visitor.visit_from_item(from_item)?;
    }

    if let Some(where_clause) = where_clause {
        visitor.visit_expression(where_clause)?;
    }

    if let Some(group_by) = group_by {
        visitor.visit_group_by_clause(group_by)?;
    }

    if let Some(having) = having {
        visitor.visit_expression(having)?;
    }

    try_ok!()
}

/// Walks the `DISTINCT ON` expressions of `quantifier` mutably using `visitor`.
pub fn walk_select_quantifier<V>(visitor: &mut V, quantifier: &mut SelectQuantifier) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match quantifier {
        SelectQuantifier::All | SelectQuantifier::Distinct => try_ok!(),
        SelectQuantifier::DistinctOn(expressions) => {
            for expression in expressions.as_mut() {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
    }
}

/// Walks the target expression, alias, or wildcard qualifier of `select_expression` mutably.
pub fn walk_select_expression<V>(
    visitor: &mut V,
    select_expression: &mut SelectExpression,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match select_expression {
        SelectExpression::Expression {
            expression,
            output_name,
        } => {
            visitor.visit_expression(expression)?;

            if let Some(output_name) = output_name {
                visitor.visit_identifier(output_name)?;
            }

            try_ok!()
        }
        SelectExpression::Asterisk(None) => try_ok!(),
        SelectExpression::Asterisk(Some(table)) => visitor.visit_table_reference(table),
    }
}

/// Walks the sources, subqueries, functions, conditions, and aliases of `from_item` mutably.
pub fn walk_from_item<V>(visitor: &mut V, from_item: &mut FromItem<'_>) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match from_item {
        FromItem::Table {
            only: _,
            table,
            alias,
            column_aliases,
            tablesample: _,
        } => {
            visitor.visit_table_reference(table)?;

            if let Some(alias) = alias {
                visitor.visit_table_name(alias)?;
            }

            for column_alias in column_aliases {
                visitor.visit_column_name(column_alias)?;
            }

            try_ok!()
        }
        FromItem::Subquery {
            lateral: _,
            statement,
            alias,
            column_aliases,
        } => {
            visitor.visit_select_statement(statement)?;

            if let Some(alias) = alias {
                visitor.visit_table_name(alias)?;
            }

            for column_alias in column_aliases {
                visitor.visit_column_name(column_alias)?;
            }

            try_ok!()
        }
        FromItem::Function {
            lateral: _,
            function,
            with_ordinality: _,
            alias,
            column_aliases,
        } => {
            visitor.visit_function(function)?;

            if let Some(alias) = alias {
                visitor.visit_table_name(alias)?;
            }

            for column_alias in column_aliases {
                visitor.visit_column_name(column_alias)?;
            }

            try_ok!()
        }
        FromItem::JoinOn {
            left,
            join_type: _,
            right,
            condition,
        } => {
            visitor.visit_from_item(left)?;
            visitor.visit_from_item(right)?;

            for expression in condition {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
        FromItem::JoinUsing {
            left,
            join_type: _,
            right,
            columns,
            alias,
        } => {
            visitor.visit_from_item(left)?;
            visitor.visit_from_item(right)?;

            for column in columns {
                visitor.visit_column_name(column)?;
            }

            if let Some(alias) = alias {
                visitor.visit_table_name(alias)?;
            }

            try_ok!()
        }
        FromItem::CrossJoin { left, right }
        | FromItem::NaturalJoin {
            left,
            join_type: _,
            right,
        } => {
            visitor.visit_from_item(left)?;
            visitor.visit_from_item(right)
        }
    }
}

/// Walks each [`GroupingElement`] of `group_by` mutably in order using `visitor`.
pub fn walk_group_by_clause<V>(
    visitor: &mut V,
    GroupByClause {
        quantifier: _,
        grouping_elements,
    }: &mut GroupByClause,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    for grouping_element in grouping_elements.as_mut() {
        visitor.visit_grouping_element(grouping_element)?;
    }

    try_ok!()
}

/// Walks the grouped expressions of `grouping_element` mutably using `visitor`.
pub fn walk_grouping_element<V>(
    visitor: &mut V,
    grouping_element: &mut GroupingElement,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match grouping_element {
        GroupingElement::Empty => try_ok!(),
        GroupingElement::Expressions(expressions) => {
            for expression in expressions.as_mut() {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
    }
}

/// Walks the [`SortBy`] entries of `order_by` mutably in order using `visitor`.
pub fn walk_order_by_clause<V>(
    visitor: &mut V,
    OrderByClause { sort_by }: &mut OrderByClause,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    for entry in sort_by.as_mut() {
        visitor.visit_sort_by(entry)?;
    }

    try_ok!()
}

/// Walks the key expression of `sort_by` mutably using `visitor`.
pub fn walk_sort_by<V>(
    visitor: &mut V,
    SortBy {
        expression,
        direction: _,
        nulls: _,
    }: &mut SortBy,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    visitor.visit_expression(expression)
}

/// Walks the direct children of `expression` mutably in evaluation order using `visitor`.
///
/// Subqueries inside [`ExpressionKind::Select`], [`ExpressionKind::Exists`], and
/// [`QuantifiedOperand::Subquery`] enter [`VisitorMut::visit_select_statement`].
pub fn walk_expression<V>(visitor: &mut V, expression: &mut Expression) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match &mut expression.kind {
        ExpressionKind::ColumnReference(column) => visitor.visit_column_reference(column),
        ExpressionKind::Parameter(Parameter { index, r#type: _ }) => visitor.visit_parameter(index),
        ExpressionKind::Constant(constant) => visitor.visit_constant(constant),
        ExpressionKind::Function(function) => visitor.visit_function(function),
        ExpressionKind::Window(target, window) => {
            visitor.visit_expression(target)?;
            visitor.visit_window_definition(window)
        }
        ExpressionKind::FieldAccess { expr, field } => {
            visitor.visit_expression(expr)?;
            visitor.visit_column_name(field)
        }
        ExpressionKind::Cast(inner, _)
        | ExpressionKind::Collate(inner, _)
        | ExpressionKind::ArrayElement {
            expr: inner,
            index: _,
        }
        | ExpressionKind::Grouped(inner) => visitor.visit_expression(inner),
        ExpressionKind::ArraySlice { expr, lower, upper } => {
            visitor.visit_expression(expr)?;
            visitor.visit_expression(lower)?;
            visitor.visit_expression(upper)
        }
        ExpressionKind::Row(expressions) => {
            for item in expressions {
                visitor.visit_expression(item)?;
            }

            try_ok!()
        }
        ExpressionKind::Select(statement) | ExpressionKind::Exists(statement) => {
            visitor.visit_select_statement(statement)
        }
        ExpressionKind::CaseWhen {
            conditions,
            else_result,
        } => {
            for (condition, result) in conditions {
                visitor.visit_expression(condition)?;
                visitor.visit_expression(result)?;
            }

            if let Some(else_expression) = else_result {
                visitor.visit_expression(else_expression)?;
            }

            try_ok!()
        }
        ExpressionKind::Unary(unary) => visitor.visit_unary_expression(unary),
        ExpressionKind::Binary(binary) => visitor.visit_binary_expression(binary),
        ExpressionKind::Quantified(quantified) => visitor.visit_quantified_expression(quantified),
        ExpressionKind::Variadic(variadic) => visitor.visit_variadic_expression(variadic),
        ExpressionKind::StartsWith(left, right)
        | ExpressionKind::EndsWith(left, right)
        | ExpressionKind::ContainsSegment(left, right) => {
            visitor.visit_expression(left)?;
            visitor.visit_expression(right)
        }
    }
}

/// Walks the operand of `unary` mutably using `visitor`.
pub fn walk_unary_expression<V>(
    visitor: &mut V,
    UnaryExpression { op: _, expr }: &mut UnaryExpression,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    visitor.visit_expression(expr)
}

/// Walks the left and right operands of `binary` mutably using `visitor`.
pub fn walk_binary_expression<V>(
    visitor: &mut V,
    BinaryExpression {
        op: _,
        left,
        right,
        operator: _,
    }: &mut BinaryExpression,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    visitor.visit_expression(left)?;
    visitor.visit_expression(right)
}

/// Walks the left and right operands of `quantified` mutably using `visitor`.
///
/// A [`QuantifiedOperand::Subquery`] enters [`VisitorMut::visit_select_statement`].
pub fn walk_quantified_expression<V>(
    visitor: &mut V,
    QuantifiedExpression {
        op: _,
        quantifier: _,
        left,
        right,
        operator: _,
    }: &mut QuantifiedExpression,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    visitor.visit_expression(left)?;

    match right {
        QuantifiedOperand::Array(array) => visitor.visit_expression(array),
        QuantifiedOperand::Subquery(subquery) => visitor.visit_select_statement(subquery),
    }
}

/// Walks each operand of `variadic` mutably in order using `visitor`.
pub fn walk_variadic_expression<V>(
    visitor: &mut V,
    VariadicExpression { op: _, exprs }: &mut VariadicExpression,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    for expression in exprs {
        visitor.visit_expression(expression)?;
    }

    try_ok!()
}

/// Walks the arguments and optional `ORDER BY` clause of `function` mutably using `visitor`.
#[expect(
    clippy::too_many_lines,
    reason = "exhaustive child dispatch across every SQL function node"
)]
pub fn walk_function<V>(visitor: &mut V, function: &mut Function) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    match function {
        Function::Count(Some(expression))
        | Function::Min(expression)
        | Function::Max(expression)
        | Function::JsonAgg(expression)
        | Function::JsonExtractText(expression)
        | Function::JsonExtractAsText(expression, _)
        | Function::JsonExtract(expression, _)
        | Function::JsonTypeof(expression)
        | Function::JsonScalar(expression)
        | Function::JsonArrayElements(expression)
        | Function::JsonArrayElementsText(expression)
        | Function::JsonEach(expression)
        | Function::ToJson(expression)
        | Function::Lower(expression)
        | Function::Upper(expression)
        | Function::LowerInc(expression)
        | Function::UpperInc(expression)
        | Function::LowerInf(expression)
        | Function::UpperInf(expression)
        | Function::ExtractEpochMs(expression)
        | Function::BinaryQuantize(expression)
        | Function::L2Normalize(expression)
        | Function::Ln(expression)
        | Function::Floor(expression)
        | Function::Trunc(expression)
        | Function::PgInputIsValid(expression, _)
        | Function::Md5(expression)
        | Function::Btrim(expression)
        | Function::CharLength(expression)
        | Function::Subvector {
            vector: expression,
            start: _,
            count: _,
        } => visitor.visit_expression(expression),
        Function::JsonContains(left, right)
        | Function::ArrayPositions(left, right)
        | Function::JsonPathQueryFirst(left, right)
        | Function::JsonPathQueryArray(left, right)
        | Function::Coalesce(left, right)
        | Function::StringToArray(left, right)
        | Function::JsonObjectAgg {
            key: left,
            value: right,
        }
        | Function::Substring {
            string: left,
            start: right,
        } => {
            visitor.visit_expression(left)?;
            visitor.visit_expression(right)
        }
        Function::RegexpReplace {
            string: first,
            pattern: second,
            replacement: third,
        }
        | Function::JsonSet {
            target: first,
            path: second,
            value: third,
        } => {
            visitor.visit_expression(first)?;
            visitor.visit_expression(second)?;
            visitor.visit_expression(third)
        }
        Function::JsonExtractPath(expressions)
        | Function::JsonBuildArray(expressions)
        | Function::Unnest(expressions)
        | Function::ArrayLiteral {
            elements: expressions,
            element_type: _,
        } => {
            for expression in expressions {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
        Function::ConcatWs {
            separator,
            expressions,
        } => {
            visitor.visit_expression(separator)?;

            for expression in expressions {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
        Function::JsonBuildObject(pairs) => {
            for (key, value) in pairs {
                visitor.visit_expression(key)?;
                visitor.visit_expression(value)?;
            }

            try_ok!()
        }
        Function::ArrayAgg {
            expression,
            order_by,
        } => {
            visitor.visit_expression(expression)?;

            if let Some(order_by) = order_by {
                visitor.visit_order_by_clause(order_by)?;
            }

            try_ok!()
        }
        Function::Count(None) | Function::Now | Function::RowNumber => try_ok!(),
    }
}

/// Walks the `PARTITION BY` and `ORDER BY` clauses of `window` mutably using `visitor`.
pub fn walk_window_definition<V>(
    visitor: &mut V,
    WindowDefinition {
        partition_by,
        order_by,
    }: &mut WindowDefinition,
) -> V::Result
where
    V: VisitorMut + ?Sized,
{
    if let Some(partitions) = partition_by {
        for partition in partitions.as_mut() {
            visitor.visit_expression(partition)?;
        }
    }

    if let Some(order_by) = order_by {
        visitor.visit_order_by_clause(order_by)?;
    }

    try_ok!()
}
