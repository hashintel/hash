#![expect(dead_code, reason = "Work in progress")]

//! Postgres implementation to compile queries.

use core::{
    convert::identity,
    error::Error,
    fmt::{self, Display, Formatter},
};

use error_stack::Report;
use hash_graph_store::{
    entity::{EntityQueryCursor, EntityQuerySorting},
    filter::{ParameterConversionError, QueryRecord},
    query::{CursorField, Sorting},
    subgraph::temporal_axes::QueryTemporalAxes,
};
use tokio_postgres::Row;
use type_system::knowledge::{Entity, PropertyValue};

use crate::store::postgres::crud::QueryRecordDecode;

mod ast;
mod compile;
mod data_type;
mod entity;
mod entity_type;
mod nullability;
mod operator;
pub mod postgres_type;
mod property_type;
pub(crate) mod rows;
pub mod simplify;
pub mod table;

pub use self::{
    ast::{
        Aliased, AliasedCorrelation, BinaryExpression, BinaryOperator, Binder, BoundStatement,
        Collation, ColumnName, ColumnReference, CommonTableExpression, Constant, Correlation,
        EmptyVecError, EqualityOperator, Expression, ExpressionCardinality, ExpressionCollation,
        ExpressionFallibility, ExpressionInfo, ExpressionKind, ExpressionNullability,
        ExpressionReferences, ExpressionType, ExpressionVolatility, Fold, FromItem,
        FromItemFunctionBuilder, FromItemJoinBuilder, FromItemSubqueryBuilder,
        FromItemTableBuilder, Function, FunctionKind, GroupByClause, GroupingElement, Identifier,
        JoinType, Materialization, NonEmptyVec, NullPadded, NullsOrder, OnConflict, OrderByClause,
        Parameter, ParameterIndex, PercentageOutOfRange, QuantifiedExpression, QuantifiedOperand,
        QuantifiedOperator, Quantifier, SamplePercentage, SamplingMethod, SelectClause,
        SelectExpression, SelectList, SelectQuantifier, SelectStatement, SetOperator,
        SetQuantifier, SimpleSelect, SortBy, SortDirection, Statement, TableName, TableReference,
        TableSample, TextFormat, TextLiteral, UnaryExpression, UnaryOperator, VariadicExpression,
        VariadicOperator, Visitor, VisitorMut, WindowDefinition, WithClause,
        ZeroParameterIndexError, bulk_insert, fold, visit,
    },
    compile::{Distinctness, SelectCompiler, SelectCompilerError, StatementShape},
    nullability::Nullability,
    operator::{CatalogType, Operator, OperatorName, ScalarType},
    postgres_type::{BitWidth, PostgresType},
    simplify::{ParameterCompactor, Parenthesizer, RetainedParameters, Simplifier, SimplifierMode},
    table::{
        Alias, Column, DatabaseColumn, ForeignKeyReference, JsonField, ReferenceTable, Relation,
        Table,
    },
};

pub trait PostgresRecord: QueryRecord + QueryRecordDecode<Output = Self> {
    type CompilationParameters: Send + 'static;

    /// The [`Table`] used for this `Query`.
    fn base_table() -> Table;

    fn parameters() -> Self::CompilationParameters;

    fn compile<'p, 'q: 'p>(
        compiler: &mut SelectCompiler<'p, 'q, Self>,
        paths: &'p Self::CompilationParameters,
    ) -> Self::Indices;
}

/// An absolute path inside of a query pointing to an attribute.
pub trait PostgresQueryPath: Sized {
    /// Lists the [`Relation`]s required to traverse this path.
    fn relations(&self) -> Vec<Relation>;

    /// The [`Column`] where this path ends.
    fn terminating_column(&self) -> (Column, Option<JsonField<'_>>);

    #[expect(unused_variables, reason = "No-op")]
    #[must_use]
    fn label_property_path(inheritance_depth: Option<u32>) -> Option<Self> {
        None
    }
}

/// Renders the object into a Postgres compatible format.
pub trait Transpile {
    /// Renders the value using the given [`Formatter`].
    ///
    /// # Errors
    ///
    /// Returns an error if the value cannot be formatted or written to the formatter.
    fn transpile(&self, fmt: &mut Formatter) -> fmt::Result;

    /// Adapts the value into a [`Display`] that renders the transpiled SQL.
    fn display(&self) -> impl Display {
        struct Transpiler<'a, T: ?Sized>(&'a T);
        impl<T: Transpile + ?Sized> Display for Transpiler<'_, T> {
            fn fmt(&self, fmt: &mut Formatter<'_>) -> fmt::Result {
                self.0.transpile(fmt)
            }
        }

        Transpiler(self)
    }

    fn transpile_to_string(&self) -> String {
        self.display().to_string()
    }
}

pub trait PostgresSorting<'s, R: QueryRecord>:
    Sorting + QueryRecordDecode<Output = Self::Cursor>
{
    type CompilationParameters: Send;

    type Error: Error + Send + Sync + 'static;

    /// Encodes the sorting parameters for use in the query.
    ///
    /// # Errors
    ///
    /// Returns an error if the sorting parameters cannot be encoded.
    fn encode(&'s self) -> Result<Option<Self::CompilationParameters>, Self::Error>;

    /// Compiles the sorting into column selections and ordering expressions.
    ///
    /// # Errors
    ///
    /// Returns an error if the sorting cannot be compiled into valid SQL expressions.
    fn compile<'p, 'q: 'p>(
        &'p self,
        compiler: &mut SelectCompiler<'p, 'q, R>,
        parameters: Option<&'p Self::CompilationParameters>,
        temporal_axes: &QueryTemporalAxes,
    ) -> Result<Self::Indices, Report<SelectCompilerError>>
    where
        's: 'q;
}

impl<'s> QueryRecordDecode for EntityQuerySorting<'s> {
    type Indices = Vec<usize>;
    type Output = EntityQueryCursor<'s>;

    fn decode(row: &Row, indices: &Self::Indices) -> Self::Output {
        EntityQueryCursor {
            values: indices
                .iter()
                .map(|i| {
                    // Sort keys can be NULL (e.g. the label of an unlabeled entity);
                    // `Json(Null)` is the sentinel `compile` turns into the `IS NULL`
                    // cursor continuation.
                    row.get::<_, Option<CursorField>>(i)
                        .unwrap_or(CursorField::Json(PropertyValue::Null))
                })
                .collect(),
        }
    }
}

const fn cursor_type(field: &CursorField<'_>) -> PostgresType {
    match field {
        CursorField::Bool(_) => PostgresType::Bool,
        CursorField::I32(_) => PostgresType::Int4,
        CursorField::F64(_) => PostgresType::Float8,
        CursorField::String(_) => PostgresType::Text,
        CursorField::Timestamp(_) => PostgresType::TimestampTz,
        CursorField::TimeInterval(_) => PostgresType::TstzRange,
        CursorField::Json(_) => PostgresType::JsonB,
        CursorField::Uuid(_) => PostgresType::Uuid,
    }
}

impl<'s, 'e> PostgresSorting<'s, Entity> for EntityQuerySorting<'e>
where
    'e: 's,
{
    type CompilationParameters = ();
    type Error = ParameterConversionError;

    fn encode(&self) -> Result<Option<Self::CompilationParameters>, Self::Error> {
        Ok(Some(()))
    }

    fn compile<'p, 'q: 'p>(
        &'p self,
        compiler: &mut SelectCompiler<'p, 'q, Entity>,
        _: Option<&'p Self::CompilationParameters>,
        _: &QueryTemporalAxes,
    ) -> Result<Self::Indices, Report<SelectCompilerError>>
    where
        's: 'q,
    {
        if let Some(cursor) = self.cursor() {
            self.paths
                .iter()
                .zip(&cursor.values)
                .map(|(sorting_record, parameter)| {
                    let expression = (*parameter != CursorField::Json(PropertyValue::Null))
                        .then(|| compiler.add_parameter(parameter, cursor_type(parameter)));

                    compiler.add_cursor_selection(
                        &sorting_record.path,
                        identity,
                        expression,
                        sorting_record.ordering,
                        sorting_record.nulls,
                    )
                })
                .collect()
        } else {
            Ok(self
                .paths
                .iter()
                .map(|sorting_record| {
                    compiler.add_distinct_selection_with_ordering(
                        &sorting_record.path,
                        Distinctness::Distinct,
                        Some((sorting_record.ordering, sorting_record.nulls)),
                    )
                })
                .collect())
        }
    }
}

#[cfg(test)]
pub(crate) mod test_helper {
    use hash_graph_store::data_type::DataTypeQueryPath;

    use crate::store::postgres::query::{
        Alias, Expression, Function, PostgresQueryPath as _, WindowDefinition,
    };

    pub fn trim_whitespace(string: &str) -> String {
        string.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    pub fn max_version_expression() -> Expression {
        Expression::window(
            Expression::from(Function::Max(Box::new(Expression::from(
                DataTypeQueryPath::Version
                    .terminating_column()
                    .0
                    .aliased(Alias {
                        condition_index: 0,
                        chain_depth: 0,
                        number: 0,
                    }),
            )))),
            WindowDefinition::builder().partition_by(Expression::from(
                DataTypeQueryPath::BaseUrl
                    .terminating_column()
                    .0
                    .aliased(Alias {
                        condition_index: 0,
                        chain_depth: 0,
                        number: 0,
                    }),
            )),
        )
    }
}
