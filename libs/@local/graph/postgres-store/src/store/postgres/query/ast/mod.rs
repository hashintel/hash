//! The SQL statement AST: statements, clauses, and expressions that transpile to Postgres SQL.
//!
//! Node shapes follow Postgres' grammar (`gram.y`): at most the grammar per node, completeness
//! on demand. Names follow, in order of preference: the SQL keyword (`OrderByClause`), the
//! synopsis term of the SQL documentation (`GroupingElement`), and only where neither exists
//! the gram.y nonterminal (`SortBy`, `SimpleSelect`). Doc comments name gram.y productions
//! where the structure would otherwise be surprising and in "not representable yet" lists.

mod assembly;
mod clause;
mod column_reference;
pub(crate) mod expression;
pub mod fold;
mod identifier;
mod non_empty;
mod parameter;
mod set_quantifier;
mod statement;
mod table_reference;
pub mod visit;

pub use self::{
    assembly::{Aliased, AliasedCorrelation, Binder, BoundStatement, Correlation, SelectList},
    clause::{
        CommonTableExpression, FromItem, FromItemFunctionBuilder, FromItemJoinBuilder,
        FromItemSubqueryBuilder, FromItemTableBuilder, GroupByClause, GroupingElement, JoinType,
        Materialization, NullPadded, NullsOrder, OrderByClause, PercentageOutOfRange,
        SamplePercentage, SamplingMethod, SelectExpression, SortBy, SortDirection, TableSample,
        WithClause,
    },
    column_reference::{ColumnName, ColumnReference},
    expression::{
        BinaryExpression, BinaryOperator, Collation, Constant, EqualityOperator, Expression,
        ExpressionCardinality, ExpressionCollation, ExpressionFallibility, ExpressionInfo,
        ExpressionKind, ExpressionNullability, ExpressionReferences, ExpressionType,
        ExpressionVolatility, Function, FunctionKind, QuantifiedExpression, QuantifiedOperand,
        QuantifiedOperator, Quantifier, TextFormat, TextLiteral, UnaryExpression, UnaryOperator,
        VariadicExpression, VariadicOperator, WindowDefinition,
    },
    fold::Fold,
    identifier::Identifier,
    non_empty::{EmptyVecError, NonEmptyVec},
    parameter::{Parameter, ParameterIndex, ZeroParameterIndexError},
    set_quantifier::SetQuantifier,
    statement::{
        OnConflict, SelectClause, SelectQuantifier, SelectStatement, SetOperator, SimpleSelect,
        Statement, bulk_insert,
    },
    table_reference::{TableName, TableReference},
    visit::{Visitor, VisitorMut},
};
