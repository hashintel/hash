//! Immutable depth-first traversal over the PostgreSQL query AST.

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

/// Read-only depth-first visitor over the PostgreSQL query AST.
///
/// Each `visit_*` method delegates to its companion `walk_*` function by default, visiting children
/// in exact left-to-right order and propagating early exits through [`Try`].
///
/// # Implementation Note
///
/// Override the `visit_*` methods for the AST nodes your pass inspects. Call the matching `walk_*`
/// function inside an override to continue descending into child nodes, or omit the call to prune
/// that subtree.
///
/// # Example
///
/// ```rust
/// use hash_graph_postgres_store::store::postgres::query::{
///     Expression, ExpressionNullability, FromItem, ParameterIndex, PostgresType,
///     SelectExpression, SelectStatement, SimpleSelect, Table, TableName, Visitor,
/// };
///
/// #[derive(Default)]
/// struct AliasRecorder<'ast> {
///     aliases: Vec<&'ast str>,
/// }
///
/// impl<'ast> Visitor<'ast> for AliasRecorder<'ast> {
///     type Result = Result<(), !>;
///
///     fn visit_table_name<'id>(&mut self, table_name: &'ast TableName<'id>) -> Self::Result {
///         self.aliases.push(table_name.as_str());
///         Ok(())
///     }
/// }
///
/// let subquery = SelectStatement::from(
///     SimpleSelect::builder()
///         .selects(vec![SelectExpression::new(Expression::parameter(
///             ParameterIndex::MIN,
///             PostgresType::Uuid,
///             ExpressionNullability::NonNull,
///         ))])
///         .from(
///             FromItem::table(Table::OntologyIds)
///                 .alias("inner_ids")
///                 .build(),
///         )
///         .build(),
/// );
/// let statement = SelectStatement::from(
///     SimpleSelect::builder()
///         .selects(vec![SelectExpression::Asterisk(None)])
///         .from(
///             FromItem::table(Table::DataTypes)
///                 .alias("outer_types")
///                 .build(),
///         )
///         .where_clause(Expression::exists(subquery))
///         .build(),
/// );
///
/// impl<'ast> AliasRecorder<'ast> {
///     fn collect(statement: &'ast SelectStatement) -> Vec<&'ast str> {
///         let mut recorder = Self::default();
///
///         Ok(()) = Visitor::visit_select_statement(&mut recorder, statement);
///
///         let Self { aliases } = recorder;
///         aliases
///     }
/// }
///
/// assert_eq!(
///     AliasRecorder::collect(&statement),
///     ["outer_types", "inner_ids"]
/// );
/// ```
pub trait Visitor<'ast> {
    /// Early-exit outcome returned by every visit step, such as [`ControlFlow`] or [`Result`].
    ///
    /// [`ControlFlow`]: core::ops::ControlFlow
    type Result: Try<Output = ()>;

    /// Traverses a top-level SQL [`Statement`], recursing into its body by default.
    fn visit_statement(&mut self, statement: &'ast Statement) -> Self::Result {
        walk_statement(self, statement)
    }

    /// Traverses a [`SelectStatement`] across `WITH`, [`SelectClause`], and `ORDER BY`.
    fn visit_select_statement(&mut self, select: &'ast SelectStatement) -> Self::Result {
        walk_select_statement(self, select)
    }

    /// Traverses every [`CommonTableExpression`] in a `WITH` clause in declaration order.
    fn visit_with_clause(&mut self, with_clause: &'ast WithClause) -> Self::Result {
        walk_with_clause(self, with_clause)
    }

    /// Traverses a [`CommonTableExpression`] name, optional column list, and query body.
    fn visit_common_table_expression(
        &mut self,
        common_table_expression: &'ast CommonTableExpression,
    ) -> Self::Result {
        walk_common_table_expression(self, common_table_expression)
    }

    /// Traverses a [`SelectClause`], descending left-to-right across set operations.
    fn visit_select_clause(&mut self, select_clause: &'ast SelectClause) -> Self::Result {
        walk_select_clause(self, select_clause)
    }

    /// Traverses a [`SimpleSelect`] in SQL clause render order.
    fn visit_simple_select(&mut self, select: &'ast SimpleSelect) -> Self::Result {
        walk_simple_select(self, select)
    }

    /// Traverses the key expressions of a `DISTINCT ON` [`SelectQuantifier`].
    fn visit_select_quantifier(&mut self, quantifier: &'ast SelectQuantifier) -> Self::Result {
        walk_select_quantifier(self, quantifier)
    }

    /// Traverses a `SELECT` target item and its optional alias or table qualifier.
    fn visit_select_expression(
        &mut self,
        select_expression: &'ast SelectExpression,
    ) -> Self::Result {
        walk_select_expression(self, select_expression)
    }

    /// Traverses a [`FromItem`] source or join tree in SQL render order.
    fn visit_from_item<'id>(&mut self, from_item: &'ast FromItem<'id>) -> Self::Result {
        walk_from_item(self, from_item)
    }

    /// Traverses the grouping elements of a `GROUP BY` clause in order.
    fn visit_group_by_clause(&mut self, group_by: &'ast GroupByClause) -> Self::Result {
        walk_group_by_clause(self, group_by)
    }

    /// Traverses the expressions inside a `GROUP BY` [`GroupingElement`].
    fn visit_grouping_element(&mut self, grouping_element: &'ast GroupingElement) -> Self::Result {
        walk_grouping_element(self, grouping_element)
    }

    /// Traverses the [`SortBy`] keys of an `ORDER BY` clause in order.
    fn visit_order_by_clause(&mut self, order_by: &'ast OrderByClause) -> Self::Result {
        walk_order_by_clause(self, order_by)
    }

    /// Traverses the sort-key expression of a [`SortBy`] item.
    fn visit_sort_by(&mut self, sort_by: &'ast SortBy) -> Self::Result {
        walk_sort_by(self, sort_by)
    }

    /// Traverses an [`Expression`], including nested `SELECT` and `EXISTS` subqueries.
    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        walk_expression(self, expression)
    }

    /// Traverses the left and right operands of a [`QuantifiedExpression`].
    fn visit_quantified_expression(
        &mut self,
        quantified: &'ast QuantifiedExpression,
    ) -> Self::Result {
        walk_quantified_expression(self, quantified)
    }

    /// Traverses the operand of a [`UnaryExpression`].
    fn visit_unary_expression(&mut self, unary: &'ast UnaryExpression) -> Self::Result {
        walk_unary_expression(self, unary)
    }

    /// Traverses the left and right operands of a [`BinaryExpression`].
    fn visit_binary_expression(&mut self, binary: &'ast BinaryExpression) -> Self::Result {
        walk_binary_expression(self, binary)
    }

    /// Traverses the operands of a [`VariadicExpression`] in order.
    fn visit_variadic_expression(&mut self, variadic: &'ast VariadicExpression) -> Self::Result {
        walk_variadic_expression(self, variadic)
    }

    /// Traverses the argument expressions and optional ordering of a [`Function`] call.
    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        walk_function(self, function)
    }

    /// Traverses the `PARTITION BY` and `ORDER BY` clauses of a [`WindowDefinition`].
    fn visit_window_definition(&mut self, window: &'ast WindowDefinition) -> Self::Result {
        walk_window_definition(self, window)
    }

    /// Inspects a 1-based `$n` parameter placeholder index.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_parameter(&mut self, index: &'ast ParameterIndex) -> Self::Result {
        try_ok!()
    }

    /// Inspects an inline SQL [`Constant`] literal.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_constant(&mut self, constant: &'ast Constant) -> Self::Result {
        try_ok!()
    }

    /// Inspects a possibly table-qualified [`ColumnReference`] leaf.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_column_reference<'id>(&mut self, column: &'ast ColumnReference<'id>) -> Self::Result {
        try_ok!()
    }

    /// Inspects a [`TableReference`] in a `FROM` table or qualified `table.*` projection.
    ///
    /// Table qualifiers on a [`ColumnReference`] reach [`Self::visit_column_reference`].
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_table_reference<'id>(&mut self, table: &'ast TableReference<'id>) -> Self::Result {
        try_ok!()
    }

    /// Inspects a [`TableName`] binding a CTE or `FROM` relation alias.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_table_name<'id>(&mut self, table_name: &'ast TableName<'id>) -> Self::Result {
        try_ok!()
    }

    /// Inspects a [`ColumnName`] leaf in a CTE, `FROM` alias, `USING` list, or field access.
    ///
    /// Column names on a [`ColumnReference`] reach [`Self::visit_column_reference`].
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_column_name<'id>(&mut self, column_name: &'ast ColumnName<'id>) -> Self::Result {
        try_ok!()
    }

    /// Inspects an output-column [`Identifier`] alias on a `SELECT` target item.
    #[expect(unused_variables, reason = "default leaf hook does no work")]
    fn visit_identifier<'id>(&mut self, identifier: &'ast Identifier<'id>) -> Self::Result {
        try_ok!()
    }
}

/// Walks the inner query of `statement` using `visitor`.
pub fn walk_statement<'ast, V>(visitor: &mut V, statement: &'ast Statement) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    match statement {
        Statement::Select(select) => visitor.visit_select_statement(select),
    }
}

/// Walks the `WITH`, [`SelectClause`], and `ORDER BY` clauses of `select` using `visitor`.
pub fn walk_select_statement<'ast, V>(
    visitor: &mut V,
    SelectStatement {
        with,
        select_clause,
        order_by,
        limit: _,
        offset: _,
    }: &'ast SelectStatement,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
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

/// Walks each [`CommonTableExpression`] of `with_clause` in order using `visitor`.
pub fn walk_with_clause<'ast, V>(
    visitor: &mut V,
    WithClause {
        recursive: _,
        common_table_expressions,
    }: &'ast WithClause,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    for common_table_expression in common_table_expressions {
        visitor.visit_common_table_expression(common_table_expression)?;
    }

    try_ok!()
}

/// Walks the CTE name, optional column names, and query body of `common_table_expression`.
pub fn walk_common_table_expression<'ast, V>(
    visitor: &mut V,
    CommonTableExpression {
        name,
        columns,
        statement,
        materialization: _,
    }: &'ast CommonTableExpression,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    visitor.visit_table_name(name)?;

    if let Some(columns) = columns {
        for column in columns {
            visitor.visit_column_name(column)?;
        }
    }

    visitor.visit_statement(statement)
}

/// Walks `select_clause`, visiting left and right branches of set operations in order.
pub fn walk_select_clause<'ast, V>(visitor: &mut V, select_clause: &'ast SelectClause) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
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

/// Walks the clauses of `select` in SQL render order using `visitor`.
pub fn walk_simple_select<'ast, V>(
    visitor: &mut V,
    SimpleSelect {
        quantifier,
        selects,
        from,
        where_clause,
        group_by,
        having,
    }: &'ast SimpleSelect,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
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

/// Walks the `DISTINCT ON` expressions of `quantifier` using `visitor`.
pub fn walk_select_quantifier<'ast, V>(
    visitor: &mut V,
    quantifier: &'ast SelectQuantifier,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    match quantifier {
        SelectQuantifier::All | SelectQuantifier::Distinct => try_ok!(),
        SelectQuantifier::DistinctOn(expressions) => {
            for expression in expressions {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
    }
}

/// Walks the target expression, alias, or wildcard qualifier of `select_expression`.
pub fn walk_select_expression<'ast, V>(
    visitor: &mut V,
    select_expression: &'ast SelectExpression,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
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

/// Walks the sources, subqueries, functions, conditions, and aliases of `from_item`.
pub fn walk_from_item<'ast, 'id, V>(visitor: &mut V, from_item: &'ast FromItem<'id>) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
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

/// Walks each [`GroupingElement`] of `group_by` in order using `visitor`.
pub fn walk_group_by_clause<'ast, V>(
    visitor: &mut V,
    GroupByClause {
        quantifier: _,
        grouping_elements,
    }: &'ast GroupByClause,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    for grouping_element in grouping_elements {
        visitor.visit_grouping_element(grouping_element)?;
    }

    try_ok!()
}

/// Walks the grouped expressions of `grouping_element` using `visitor`.
pub fn walk_grouping_element<'ast, V>(
    visitor: &mut V,
    grouping_element: &'ast GroupingElement,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    match grouping_element {
        GroupingElement::Empty => try_ok!(),
        GroupingElement::Expressions(expressions) => {
            for expression in expressions {
                visitor.visit_expression(expression)?;
            }

            try_ok!()
        }
    }
}

/// Walks the [`SortBy`] entries of `order_by` in order using `visitor`.
pub fn walk_order_by_clause<'ast, V>(
    visitor: &mut V,
    OrderByClause { sort_by }: &'ast OrderByClause,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    for entry in sort_by {
        visitor.visit_sort_by(entry)?;
    }

    try_ok!()
}

/// Walks the key expression of `sort_by` using `visitor`.
pub fn walk_sort_by<'ast, V>(
    visitor: &mut V,
    SortBy {
        expression,
        direction: _,
        nulls: _,
    }: &'ast SortBy,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    visitor.visit_expression(expression)
}

/// Walks the direct children of `expression` in evaluation order using `visitor`.
///
/// Subqueries inside [`ExpressionKind::Select`], [`ExpressionKind::Exists`], and
/// [`QuantifiedOperand::Subquery`] enter [`Visitor::visit_select_statement`].
pub fn walk_expression<'ast, V>(visitor: &mut V, expression: &'ast Expression) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    walk_expression_kind(visitor, &expression.kind)
}

/// Walks the direct children of `kind` in evaluation order using `visitor`.
///
/// Visits the same children as [`walk_expression`] for an expression that is not built yet.
pub fn walk_expression_kind<'ast, V>(visitor: &mut V, kind: &'ast ExpressionKind) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    match kind {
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

/// Walks the operand of `unary` using `visitor`.
pub fn walk_unary_expression<'ast, V>(
    visitor: &mut V,
    UnaryExpression { op: _, expr }: &'ast UnaryExpression,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    visitor.visit_expression(expr)
}

/// Walks the left and right operands of `binary` using `visitor`.
pub fn walk_binary_expression<'ast, V>(
    visitor: &mut V,
    BinaryExpression {
        op: _,
        left,
        right,
        operator: _,
    }: &'ast BinaryExpression,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    visitor.visit_expression(left)?;
    visitor.visit_expression(right)
}

/// Walks the left and right operands of `quantified` using `visitor`.
///
/// A [`QuantifiedOperand::Subquery`] enters [`Visitor::visit_select_statement`].
pub fn walk_quantified_expression<'ast, V>(
    visitor: &mut V,
    QuantifiedExpression {
        op: _,
        quantifier: _,
        left,
        right,
        operator: _,
    }: &'ast QuantifiedExpression,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    visitor.visit_expression(left)?;

    match right {
        QuantifiedOperand::Array(array) => visitor.visit_expression(array),
        QuantifiedOperand::Subquery(subquery) => visitor.visit_select_statement(subquery),
    }
}

/// Walks each operand of `variadic` in order using `visitor`.
pub fn walk_variadic_expression<'ast, V>(
    visitor: &mut V,
    VariadicExpression { op: _, exprs }: &'ast VariadicExpression,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    for expression in exprs {
        visitor.visit_expression(expression)?;
    }

    try_ok!()
}

/// Walks the arguments and optional `ORDER BY` clause of `function` using `visitor`.
#[expect(
    clippy::too_many_lines,
    reason = "exhaustive child dispatch across every SQL function node"
)]
pub fn walk_function<'ast, V>(visitor: &mut V, function: &'ast Function) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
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

/// Walks the `PARTITION BY` expressions and `ORDER BY` clause of `window` using `visitor`.
pub fn walk_window_definition<'ast, V>(
    visitor: &mut V,
    WindowDefinition {
        partition_by,
        order_by,
    }: &'ast WindowDefinition,
) -> V::Result
where
    V: Visitor<'ast> + ?Sized,
{
    if let Some(partitions) = partition_by {
        for partition in partitions {
            visitor.visit_expression(partition)?;
        }
    }

    if let Some(order_by) = order_by {
        visitor.visit_order_by_clause(order_by)?;
    }

    try_ok!()
}
