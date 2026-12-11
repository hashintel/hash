use core::{
    fmt::{self, Display, Formatter, Write as _},
    num::NonZero,
    ops::{ControlFlow, Try as _},
};

use hash_graph_store::filter::PathToken;

use super::{
    ColumnName, ColumnReference, Fold, ParameterIndex, TableReference, Visitor, VisitorMut,
    fold::Absurd, visit,
};
use crate::store::postgres::query::{SelectStatement, Transpile, postgres_type::PostgresType};

mod binary;
mod constant;
mod function;
mod unary;
mod variadic;
mod window;

pub use self::{
    binary::{BinaryExpression, BinaryOperator},
    constant::{Constant, TextLiteral},
    function::Function,
    unary::{UnaryExpression, UnaryOperator},
    variadic::{VariadicExpression, VariadicOperator},
    window::WindowDefinition,
};

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EqualityOperator {
    Equal,
    NotEqual,
}

/// Collation named by an [`Expression::Collate`] clause.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Collation {
    /// The `"C"` collation, which compares text by code point in every database locale.
    #[expect(clippy::min_ident_chars, reason = "`C` is the name of the collation")]
    C,
}

impl Transpile for Collation {
    fn transpile(&self, fmt: &mut Formatter) -> fmt::Result {
        match self {
            Self::C => fmt.write_str("\"C\""),
        }
    }
}

/// A compiled expression in Postgres.
///
/// This type unifies both value expressions and boolean conditions. In SQL, conditions are
/// boolean-valued expressions — there is no fundamental distinction between a "condition" and
/// an "expression". This allows natural composition, e.g. negating any boolean expression.
#[derive(Debug, Clone, PartialEq)]
pub enum Expression {
    ColumnReference(ColumnReference<'static>),
    /// A parameter are transpiled as a placeholder, e.g. `$1`, in order to prevent SQL injection.
    Parameter(ParameterIndex),
    /// [`Constant`]s are directly transpiled into the SQL query. Caution has to be taken to
    /// prevent SQL injection and no user input should ever be used as a [`Constant`].
    Constant(Constant),
    Function(Function),
    Window(Box<Self>, WindowDefinition),
    Cast(Box<Self>, PostgresType),
    /// Explicit PostgreSQL collation clause on a text expression.
    ///
    /// Transpiles to `(<expr> COLLATE <collation>)`.
    Collate(Box<Self>, Collation),
    /// Composite field access - extracts a named field from a composite/row type value.
    ///
    /// Transpiles to `(<expr>)."field"` in PostgreSQL. This is the SQL standard mechanism
    /// for decomposing composite types (created via `ROW(...)::type` or returned from
    /// subqueries) into individual field values.
    ///
    /// Distinct from [`ColumnReference`], which resolves a column name within a table's
    /// namespace. `FieldAccess` operates on a runtime composite *value*.
    ///
    /// Corresponds to `A_Indirection` in PostgreSQL's parse tree and
    /// `CompoundFieldAccess` in sqlparser-rs.
    ///
    /// # Example SQL
    /// ```sql
    /// (f0.c).filter
    /// (ROW(1, 'hello')::my_type).name
    /// ```
    FieldAccess {
        expr: Box<Self>,
        field: ColumnName<'static>,
    },
    /// 1-based array subscript access.
    ///
    /// Transpiles to `(<expr>)[<index>]` in PostgreSQL.
    ArrayElement {
        expr: Box<Self>,
        index: NonZero<usize>,
    },
    /// 1-based array slice access, both bounds inclusive.
    ///
    /// Transpiles to `(<expr>)[<lower>:<upper>]` in PostgreSQL. A slice whose bounds select no
    /// elements is the empty array.
    ArraySlice {
        expr: Box<Self>,
        lower: Box<Self>,
        upper: Box<Self>,
    },
    /// Row constructor - builds a composite row value from individual expressions.
    ///
    /// Transpiles to `ROW(e1, e2, ...)` in PostgreSQL.
    Row(Vec<Self>),
    Select(Box<SelectStatement>),
    /// Subquery existence test.
    ///
    /// Transpiles to `EXISTS (SELECT ...)`, which is true when the subquery delivers at least
    /// one row. Negate with [`not`](Self::not) for `NOT(EXISTS (...))`.
    Exists(Box<SelectStatement>),
    /// Conditional expression.
    ///
    /// Transpiles to `CASE WHEN {cond1} THEN {result1} WHEN {cond2} THEN {result2} ... ELSE
    /// {else_result} END` in PostgreSQL.
    CaseWhen {
        /// List of (condition, result) pairs.
        conditions: Vec<(Self, Self)>,
        /// Optional else result if no condition matches.
        else_result: Option<Box<Self>>,
    },

    Unary(UnaryExpression),
    Binary(BinaryExpression),
    Variadic(VariadicExpression),
    /// Wraps an expression in parentheses to enforce evaluation order.
    ///
    /// Transpiles to `(<expr>)`. Use this when composing expressions where
    /// operator precedence would otherwise produce incorrect SQL.
    Grouped(Box<Self>),

    StartsWith(Box<Self>, Box<Self>),
    EndsWith(Box<Self>, Box<Self>),
    ContainsSegment(Box<Self>, Box<Self>),
}

/// Convenience constructors for condition variants to avoid `Box::new()` boilerplate.
impl Expression {
    /// References the column `name` of the table that `correlation` names.
    ///
    /// Transpiles to `<correlation>.<name>`.
    #[must_use]
    pub fn column(
        correlation: TableReference<'static>,
        name: impl Into<ColumnName<'static>>,
    ) -> Self {
        Self::ColumnReference(ColumnReference {
            correlation: Some(correlation),
            name: name.into(),
        })
    }

    /// Selects the result of the first condition that holds.
    ///
    /// Transpiles to `CASE WHEN <condition> THEN <result> ... ELSE <else_result> END`. Without an
    /// `else_result`, the expression is `NULL` when no condition holds.
    #[must_use]
    pub fn case_when(
        conditions: impl IntoIterator<Item = (Self, Self)>,
        else_result: Option<Self>,
    ) -> Self {
        Self::CaseWhen {
            conditions: conditions.into_iter().collect(),
            else_result: else_result.map(Box::new),
        }
    }

    /// Builds a `jsonb` object from pairs of a key and its value.
    ///
    /// Transpiles to `jsonb_build_object(<key>, <value>, ...)`.
    #[must_use]
    pub fn json_build_object(pairs: impl IntoIterator<Item = (Self, Self)>) -> Self {
        Self::Function(Function::JsonBuildObject(pairs.into_iter().collect()))
    }

    #[must_use]
    pub const fn all(conditions: Vec<Self>) -> Self {
        Self::Variadic(VariadicExpression {
            op: VariadicOperator::And,
            exprs: conditions,
        })
    }

    #[must_use]
    pub const fn any(conditions: Vec<Self>) -> Self {
        Self::Variadic(VariadicExpression {
            op: VariadicOperator::Or,
            exprs: conditions,
        })
    }

    /// Folds conditions into one `AND` expression without wrapping a lone condition.
    #[must_use]
    pub fn conjunction(mut conditions: Vec<Self>) -> Option<Self> {
        match conditions.len() {
            0 => None,
            1 => conditions.pop(),
            _ => Some(Self::all(conditions)),
        }
    }

    /// Folds conditions into one `OR` expression without wrapping a lone condition.
    #[must_use]
    pub fn disjunction(mut conditions: Vec<Self>) -> Option<Self> {
        match conditions.len() {
            0 => None,
            1 => conditions.pop(),
            _ => Some(Self::any(conditions)),
        }
    }

    #[must_use]
    #[expect(clippy::should_implement_trait)]
    pub fn not(self) -> Self {
        Self::Unary(UnaryExpression {
            op: UnaryOperator::Not,
            expr: Box::new(self),
        })
    }

    #[must_use]
    pub fn equal(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Equal,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn not_equal(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::NotEqual,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn exists(statement: SelectStatement) -> Self {
        Self::Exists(Box::new(statement))
    }

    #[must_use]
    #[expect(
        clippy::wrong_self_convention,
        reason = "the SQL predicate is named `IS NULL`, and the builder consumes its expression"
    )]
    pub fn is_null(self) -> Self {
        Self::Unary(UnaryExpression {
            op: UnaryOperator::IsNull,
            expr: Box::new(self),
        })
    }

    #[must_use]
    #[expect(
        clippy::wrong_self_convention,
        reason = "the SQL predicate is named `IS NOT NULL`, and the builder consumes its \
                  expression"
    )]
    pub fn is_not_null(self) -> Self {
        self.is_null().not()
    }

    #[must_use]
    pub fn less(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Less,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn less_or_equal(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::LessOrEqual,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn greater(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Greater,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    /// Creates an `expression OVER ( window_definition )` window function call.
    #[must_use]
    pub fn window(self, definition: impl Into<WindowDefinition>) -> Self {
        Self::Window(Box::new(self), definition.into())
    }

    #[must_use]
    pub fn greater_or_equal(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::GreaterOrEqual,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn r#in(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::In,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn regex_match(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::RegexMatch,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn time_interval_contains_timestamp(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::TimeIntervalContainsTimestamp,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn overlap(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Overlap,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn array_contains(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::ArrayContains,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    /// Hamming distance between two `bit` expressions of equal width.
    #[must_use]
    pub fn hamming_distance(lhs: Self, rhs: Self) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::HammingDistance,
            left: Box::new(lhs),
            right: Box::new(rhs),
        })
    }

    /// Reduces a vector expression to one bit per dimension.
    ///
    /// The argument is pinned to `vector`: `binary_quantize` is overloaded per vector type, so an
    /// untyped parameter fails Postgres' overload resolution.
    #[must_use]
    pub fn binary_quantize(expression: Self) -> Self {
        Self::Function(Function::BinaryQuantize(Box::new(
            expression.cast(PostgresType::Vector { dimensions: None }),
        )))
    }

    #[must_use]
    #[expect(clippy::should_implement_trait)]
    pub fn add(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Add,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn subtract(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Subtract,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn multiply(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Multiply,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn divide(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Divide,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn modulo(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::Modulo,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn bitwise_and(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::BitwiseAnd,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn bitwise_or(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::BitwiseOr,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn json_access(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::JsonAccess,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub fn json_access_as_text(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::JsonAccessAsText,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    /// Reads a field or an array element of a JSON value, keeping the `jsonb` type.
    ///
    /// Transpiles to `<expr>->'<field>'` or `<expr>-><index>`.
    #[must_use]
    pub fn json_extract(self, key: impl Into<PathToken<'static>>) -> Self {
        Self::Function(Function::JsonExtract(Box::new(self), key.into()))
    }

    /// Reads a field or an array element of a JSON value as text.
    ///
    /// Transpiles to `<expr>->>'<field>'` or `<expr>->><index>`.
    #[must_use]
    pub fn json_extract_as_text(self, key: impl Into<PathToken<'static>>) -> Self {
        Self::Function(Function::JsonExtractAsText(Box::new(self), key.into()))
    }

    #[must_use]
    pub fn json_delete(self, rhs: impl Into<Self>) -> Self {
        Self::Binary(BinaryExpression {
            op: BinaryOperator::JsonDelete,
            left: Box::new(self),
            right: Box::new(rhs.into()),
        })
    }

    #[must_use]
    pub const fn concatenate(exprs: Vec<Self>) -> Self {
        Self::Variadic(VariadicExpression {
            op: VariadicOperator::Concatenate,
            exprs,
        })
    }

    #[must_use]
    pub fn negate(self) -> Self {
        Self::Unary(UnaryExpression {
            op: UnaryOperator::Negate,
            expr: Box::new(self),
        })
    }

    #[must_use]
    pub fn bitwise_not(self) -> Self {
        Self::Unary(UnaryExpression {
            op: UnaryOperator::BitwiseNot,
            expr: Box::new(self),
        })
    }

    #[must_use]
    pub fn grouped(self) -> Self {
        Self::Grouped(Box::new(self))
    }

    /// Peels outer [`Expression::Grouped`] wrappers from this expression.
    #[must_use]
    pub const fn ungrouped(&self) -> &Self {
        let mut current = self;

        while let Self::Grouped(inner) = current {
            current = inner;
        }

        current
    }

    /// Unwraps outer [`Expression::Grouped`] wrappers by value.
    #[must_use]
    pub fn into_ungrouped(mut self) -> Self {
        while let Self::Grouped(inner) = self {
            self = *inner;
        }

        self
    }

    /// Returns the boolean value when this expression is a [`Constant::Boolean`] literal,
    /// ignoring outer [`Expression::Grouped`] wrappers.
    #[must_use]
    pub const fn boolean_constant(&self) -> Option<bool> {
        if let &Self::Constant(Constant::Boolean(value)) = self.ungrouped() {
            Some(value)
        } else {
            None
        }
    }

    /// Reports whether this expression is a SQL [`Constant::Null`] literal, ignoring outer
    /// [`Expression::Grouped`] and [`Expression::Cast`] wrappers.
    #[must_use]
    pub const fn is_null_constant(&self) -> bool {
        let mut current = self;

        loop {
            match current {
                Self::Grouped(inner) | Self::Cast(inner, _) => current = inner,
                Self::Constant(Constant::Null) => return true,
                Self::ColumnReference(_)
                | Self::Parameter(_)
                | Self::Constant(_)
                | Self::Function(_)
                | Self::Window(..)
                | Self::Collate(..)
                | Self::FieldAccess { .. }
                | Self::ArrayElement { .. }
                | Self::ArraySlice { .. }
                | Self::Row(_)
                | Self::Select(_)
                | Self::Exists(_)
                | Self::CaseWhen { .. }
                | Self::Unary(_)
                | Self::Binary(_)
                | Self::Variadic(_)
                | Self::StartsWith(..)
                | Self::EndsWith(..)
                | Self::ContainsSegment(..) => return false,
            }
        }
    }

    #[must_use]
    pub fn coalesce(self, fallback: impl Into<Self>) -> Self {
        Self::Function(Function::Coalesce(
            Box::new(self),
            Box::new(fallback.into()),
        ))
    }

    #[must_use]
    pub fn starts_with(self, rhs: impl Into<Self>) -> Self {
        Self::StartsWith(Box::new(self), Box::new(rhs.into()))
    }

    #[must_use]
    pub fn ends_with(self, rhs: impl Into<Self>) -> Self {
        Self::EndsWith(Box::new(self), Box::new(rhs.into()))
    }

    #[must_use]
    pub fn contains_segment(self, rhs: impl Into<Self>) -> Self {
        Self::ContainsSegment(Box::new(self), Box::new(rhs.into()))
    }

    #[must_use]
    pub fn cast(self, r#type: PostgresType) -> Self {
        Self::Cast(Box::new(self), r#type)
    }

    /// Attaches `collation` to this text expression.
    ///
    /// Transpiles to `(<self> COLLATE <collation>)`.
    #[must_use]
    pub fn collate(self, collation: Collation) -> Self {
        Self::Collate(Box::new(self), collation)
    }

    /// Rounds this numeric or floating-point expression down with `floor(<self>)`.
    #[must_use]
    pub fn floor(self) -> Self {
        Self::Function(Function::Floor(Box::new(self)))
    }

    /// Truncates this numeric or floating-point expression toward zero with `trunc(<self>)`.
    #[must_use]
    pub fn trunc(self) -> Self {
        Self::Function(Function::Trunc(Box::new(self)))
    }

    /// Tests whether this text expression parses as `target_type`.
    ///
    /// Transpiles to `pg_input_is_valid(<self>, '<target_type>')`.
    #[must_use]
    pub fn pg_input_is_valid(self, target_type: PostgresType) -> Self {
        Self::Function(Function::PgInputIsValid(Box::new(self), target_type))
    }

    #[must_use]
    pub fn json_scalar(self) -> Self {
        Self::Function(Function::JsonScalar(Box::new(self)))
    }

    /// Reads the `jsonb` type name of this expression via `jsonb_typeof(<self>)`.
    #[must_use]
    pub fn json_typeof(self) -> Self {
        Self::Function(Function::JsonTypeof(Box::new(self)))
    }

    /// Unquotes a scalar `jsonb` value as SQL `text` via `((<self>) #>> '{}'::text[])`.
    #[must_use]
    pub fn json_extract_text(self) -> Self {
        Self::Function(Function::JsonExtractText(Box::new(self)))
    }

    /// Reads a timestamp as milliseconds since the Unix epoch.
    ///
    /// Transpiles to `(extract(epoch from <expr>) * 1000)::int8`.
    #[must_use]
    pub fn extract_epoch_ms(self) -> Self {
        Self::Function(Function::ExtractEpochMs(Box::new(self)))
    }

    #[must_use]
    pub fn array_element(self, index: NonZero<usize>) -> Self {
        Self::ArrayElement {
            expr: Box::new(self),
            index,
        }
    }
}

impl From<ColumnReference<'static>> for Expression {
    fn from(value: ColumnReference<'static>) -> Self {
        Self::ColumnReference(value)
    }
}

impl From<Function> for Expression {
    fn from(value: Function) -> Self {
        Self::Function(value)
    }
}

impl From<Constant> for Expression {
    fn from(value: Constant) -> Self {
        Self::Constant(value)
    }
}

/// Expression-local closure traversal.
///
/// [`visit`](Self::visit) and [`visit_mut`](Self::visit_mut) run in pre-order (visiting an
/// expression before its children) and stop at [`Expression::Select`] and [`Expression::Exists`]
/// subquery boundaries. A caller with no answer for tables inside a subquery matches on either
/// variant and returns [`ControlFlow::Break`]. For traversal that crosses into subqueries and
/// statement clauses, implement [`Visitor`] or [`VisitorMut`].
impl Expression {
    /// Visits this expression and nested sub-expressions in pre-order, stopping at subqueries.
    pub fn visit<B>(&self, visitor: &mut impl FnMut(&Self) -> ControlFlow<B>) -> ControlFlow<B> {
        struct ClosureVisitor<'visitor, F> {
            callback: &'visitor mut F,
        }

        impl<B, F> Visitor<'_> for ClosureVisitor<'_, F>
        where
            F: FnMut(&Expression) -> ControlFlow<B>,
        {
            type Result = ControlFlow<B>;

            fn visit_expression(&mut self, expression: &Expression) -> Self::Result {
                (self.callback)(expression)?;
                visit::r#ref::walk_expression(self, expression)
            }

            fn visit_select_statement(&mut self, _select: &SelectStatement) -> Self::Result {
                ControlFlow::Continue(())
            }
        }

        ClosureVisitor { callback: visitor }.visit_expression(self)
    }

    /// Visits this expression and nested sub-expressions mutably, stopping at subqueries.
    pub fn visit_mut<B>(
        &mut self,
        visitor: &mut impl FnMut(&mut Self) -> ControlFlow<B>,
    ) -> ControlFlow<B> {
        struct ClosureVisitorMut<'visitor, F> {
            callback: &'visitor mut F,
        }

        impl<B, F> VisitorMut for ClosureVisitorMut<'_, F>
        where
            F: FnMut(&mut Expression) -> ControlFlow<B>,
        {
            type Result = ControlFlow<B>;

            fn visit_expression(&mut self, expression: &mut Expression) -> Self::Result {
                (self.callback)(expression)?;
                visit::r#mut::walk_expression(self, expression)
            }

            fn visit_select_statement(&mut self, _select: &mut SelectStatement) -> Self::Result {
                ControlFlow::Continue(())
            }
        }

        ClosureVisitorMut { callback: visitor }.visit_expression(self)
    }

    /// Transforms this expression tree by value using `folder`.
    #[must_use]
    pub fn fold<F>(self, folder: &mut F) -> Self
    where
        F: Fold<Residual: Absurd> + ?Sized,
    {
        match folder.fold_expression(self).branch() {
            ControlFlow::Continue(value) => value,
            ControlFlow::Break(value) => value.absurd(),
        }
    }

    /// Transforms this expression tree fallibly by value using `folder`.
    pub fn try_fold<F>(self, folder: &mut F) -> F::Output<Self>
    where
        F: Fold + ?Sized,
    {
        folder.fold_expression(self)
    }
}

impl Transpile for Expression {
    #[expect(
        clippy::too_many_lines,
        reason = "Pattern match for all Expression variants"
    )]
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self {
            // --- Value expressions ---
            Self::FieldAccess { expr, field } => {
                fmt.write_char('(')?;
                expr.transpile(fmt)?;
                fmt.write_str(").")?;
                field.transpile(fmt)
            }
            Self::ArrayElement { expr, index } => {
                fmt.write_char('(')?;
                expr.transpile(fmt)?;
                write!(fmt, ")[{index}]")
            }
            Self::ArraySlice { expr, lower, upper } => {
                fmt.write_char('(')?;
                expr.transpile(fmt)?;
                fmt.write_str(")[")?;
                lower.transpile(fmt)?;
                fmt.write_char(':')?;
                upper.transpile(fmt)?;
                fmt.write_char(']')
            }
            Self::ColumnReference(column) => column.transpile(fmt),
            Self::Parameter(index) => index.transpile(fmt),
            Self::Constant(constant) => constant.transpile(fmt),
            Self::Function(function) => function.transpile(fmt),
            Self::Window(expression, window) => {
                expression.transpile(fmt)?;
                fmt.write_str(" OVER (")?;
                window.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Cast(expression, cast_type) => {
                fmt.write_char('(')?;
                expression.transpile(fmt)?;
                fmt.write_str("::")?;
                cast_type.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Collate(expression, collation) => {
                fmt.write_char('(')?;
                expression.transpile(fmt)?;
                fmt.write_str(" COLLATE ")?;
                collation.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Row(exprs) => {
                fmt.write_str("ROW(")?;
                for (i, expr) in exprs.iter().enumerate() {
                    if i > 0 {
                        fmt.write_str(", ")?;
                    }
                    expr.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            Self::Select(select) => select.transpile(fmt),
            Self::Exists(select) => {
                fmt.write_str("EXISTS (")?;
                select.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::CaseWhen {
                conditions,
                else_result,
            } => {
                fmt.write_str("CASE")?;
                for (condition, result) in conditions {
                    fmt.write_str(" WHEN ")?;
                    condition.transpile(fmt)?;
                    fmt.write_str(" THEN ")?;
                    result.transpile(fmt)?;
                }
                if let Some(else_expr) = else_result {
                    fmt.write_str(" ELSE ")?;
                    else_expr.transpile(fmt)?;
                }
                fmt.write_str(" END")
            }

            Self::Unary(unary) => unary.transpile(fmt),
            Self::Binary(binary) => binary.transpile(fmt),
            Self::Variadic(variadic) => variadic.transpile(fmt),
            Self::Grouped(inner) => {
                fmt.write_char('(')?;
                inner.transpile(fmt)?;
                fmt.write_char(')')
            }

            Self::StartsWith(lhs, rhs) => {
                fmt.write_str("starts_with(")?;
                lhs.transpile(fmt)?;
                fmt.write_str(", ")?;
                rhs.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::EndsWith(lhs, rhs) => {
                fmt.write_str("right(")?;
                lhs.transpile(fmt)?;
                fmt.write_str(", length(")?;
                rhs.transpile(fmt)?;
                fmt.write_str(")) = ")?;
                rhs.transpile(fmt)
            }
            Self::ContainsSegment(lhs, rhs) => {
                fmt.write_str("strpos(")?;
                lhs.transpile(fmt)?;
                fmt.write_str(", ")?;
                rhs.transpile(fmt)?;
                fmt.write_str(") > 0")
            }
        }
    }
}

pub struct Transpiler<'t, T>(pub &'t T);
impl<T> Display for Transpiler<'_, T>
where
    T: Transpile,
{
    fn fmt(&self, fmt: &mut Formatter<'_>) -> fmt::Result {
        self.0.transpile(fmt)
    }
}

#[cfg(test)]
mod tests {
    use alloc::borrow::Cow;

    use hash_codec::numeric::Real;
    use hash_graph_store::{
        data_type::DataTypeQueryPath,
        filter::{Filter, FilterExpression, Parameter, PathToken},
    };
    use postgres_types::ToSql;
    use type_system::ontology::DataTypeWithMetadata;

    use super::*;
    use crate::store::postgres::query::{
        Alias, FromItem, Identifier, NonEmptyVec, OrderByClause, PostgresQueryPath as _,
        SelectCompiler, SelectExpression, SimpleSelect, SortBy, SortDirection, Table, fold,
        test_helper::max_version_expression,
    };

    macro_rules! param {
        ($index:expr) => {
            const { Expression::Parameter(ParameterIndex::from_usize(NonZero::new($index).unwrap())) }
        };
    }

    macro_rules! nz {
        ($index:expr) => {
            const { NonZero::new($index).unwrap() }
        };
    }

    #[test]
    fn conjunction_folds_without_wrapping_lone_conditions() {
        assert_eq!(Expression::conjunction(vec![]), None);
        assert_eq!(Expression::disjunction(vec![]), None);

        let condition = param!(1);
        assert_eq!(
            Expression::conjunction(vec![condition.clone()]),
            Some(condition.clone())
        );
        assert_eq!(
            Expression::disjunction(vec![condition.clone()])
                .expect("a lone condition should fold to itself")
                .transpile_to_string(),
            "$1"
        );

        assert_eq!(
            Expression::conjunction(vec![condition.clone(), param!(2)])
                .expect("two conditions should fold to an `AND` expression")
                .transpile_to_string(),
            "($1) AND ($2)"
        );
        assert_eq!(
            Expression::disjunction(vec![condition, param!(2)])
                .expect("two conditions should fold to an `OR` expression")
                .transpile_to_string(),
            "(($1) OR ($2))"
        );
    }

    #[test]
    fn transpile_window_expression() {
        assert_eq!(
            max_version_expression().transpile_to_string(),
            r#"MAX("ontology_ids_0_0_0"."version") OVER (PARTITION BY "ontology_ids_0_0_0"."base_url")"#
        );
    }

    #[test]
    fn transpile_function_expression() {
        assert_eq!(
            Expression::Function(Function::Min(Box::new(Expression::ColumnReference(
                DataTypeQueryPath::Version
                    .terminating_column()
                    .0
                    .aliased(Alias {
                        condition_index: 1,
                        chain_depth: 2,
                        number: 3,
                    })
            ),)))
            .transpile_to_string(),
            r#"MIN("ontology_ids_1_2_3"."version")"#
        );
    }

    #[test]
    fn transpile_json_null_constant() {
        assert_eq!(
            Expression::Constant(Constant::JsonNull).transpile_to_string(),
            "'null'::jsonb"
        );
    }

    #[test]
    fn transpile_row_number_over_partition() {
        assert_eq!(
            Expression::Window(
                Box::new(Expression::from(Function::RowNumber)),
                WindowDefinition::builder().partition_by(param!(1)).build(),
            )
            .transpile_to_string(),
            "row_number() OVER (PARTITION BY $1)"
        );
    }

    #[test]
    fn transpile_array_agg_with_ordering() {
        assert_eq!(
            Expression::from(Function::ArrayAgg {
                expression: Box::new(param!(1)),
                order_by: Some(
                    OrderByClause::builder()
                        .sort_by(
                            SortBy::builder()
                                .expression(param!(1))
                                .direction(SortDirection::Ascending),
                        )
                        .build(),
                ),
            })
            .transpile_to_string(),
            "array_agg($1 ORDER BY $1 ASC)"
        );
    }

    #[test]
    fn transpile_array_agg_without_ordering() {
        assert_eq!(
            Expression::from(Function::ArrayAgg {
                expression: Box::new(param!(1)),
                order_by: None,
            })
            .transpile_to_string(),
            "array_agg($1)"
        );
    }

    #[test]
    fn transpile_normalized_subvector_cast() {
        assert_eq!(
            Expression::from(Function::L2Normalize(Box::new(Expression::from(
                Function::Subvector {
                    vector: Box::new(param!(1)),
                    start: 1,
                    count: 512,
                }
            ))))
            .cast(PostgresType::Vector {
                dimensions: Some(512),
            })
            .transpile_to_string(),
            "(l2_normalize(subvector($1, 1, 512))::vector(512))"
        );
    }

    #[test]
    fn transpile_json_array_elements() {
        assert_eq!(
            Expression::from(Function::JsonArrayElements(Box::new(param!(1))))
                .transpile_to_string(),
            "jsonb_array_elements($1)"
        );
        assert_eq!(
            Expression::from(Function::JsonArrayElementsText(Box::new(param!(1))))
                .transpile_to_string(),
            "jsonb_array_elements_text($1)"
        );
    }

    #[test]
    fn transpile_json_typeof() {
        assert_eq!(
            Expression::from(Function::JsonTypeof(Box::new(param!(1)))).transpile_to_string(),
            "jsonb_typeof($1)"
        );
    }

    #[test]
    fn transpile_json_path_query_array() {
        assert_eq!(
            Expression::from(Function::JsonPathQueryArray(
                Box::new(param!(1)),
                Box::new(param!(2)),
            ))
            .transpile_to_string(),
            "jsonb_path_query_array($1, $2)"
        );
    }

    #[test]
    fn transpile_json_object_agg() {
        assert_eq!(
            Expression::from(Function::JsonObjectAgg {
                key: Box::new(param!(1)),
                value: Box::new(param!(2)),
            })
            .transpile_to_string(),
            "jsonb_object_agg($1, $2)"
        );
    }

    #[test]
    fn transpile_count_forms() {
        assert_eq!(
            Expression::Window(
                Box::new(Expression::from(Function::Count(None))),
                WindowDefinition::builder()
                    .partition_by(
                        NonEmptyVec::try_from(vec![param!(1), param!(2),])
                            .expect("the partition list is non-empty"),
                    )
                    .build(),
            )
            .transpile_to_string(),
            "count(*) OVER (PARTITION BY $1, $2)"
        );
        assert_eq!(
            Expression::from(Function::Count(Some(Box::new(param!(1))))).transpile_to_string(),
            "count($1)"
        );
    }

    #[test]
    fn transpile_text_functions() {
        assert_eq!(
            Expression::from(Function::Ln(Box::new(param!(1)))).transpile_to_string(),
            "ln($1)"
        );
        assert_eq!(
            Expression::from(Function::Md5(Box::new(param!(1)))).transpile_to_string(),
            "md5($1)"
        );
        assert_eq!(
            Expression::from(Function::CharLength(Box::new(Expression::from(
                Function::Btrim(Box::new(param!(1)))
            ))))
            .transpile_to_string(),
            "char_length(btrim($1))"
        );
        assert_eq!(
            Expression::from(Function::ConcatWs {
                separator: Box::new(param!(1)),
                expressions: vec![param!(2), param!(3)],
            })
            .transpile_to_string(),
            "concat_ws($1, $2, $3)"
        );
        assert_eq!(
            Expression::from(Function::Substring {
                string: Box::new(param!(1)),
                start: Box::new(Expression::add(
                    param!(2),
                    Expression::Constant(Constant::U32(1)),
                )),
            })
            .transpile_to_string(),
            "substring($1 FROM $2 + 1)"
        );
        assert_eq!(
            Expression::from(Function::RegexpReplace {
                string: Box::new(param!(1)),
                pattern: Box::new(param!(2)),
                replacement: Box::new(param!(3)),
            })
            .transpile_to_string(),
            "regexp_replace($1, $2, $3)"
        );
        assert_eq!(
            Expression::from(Function::StringToArray(
                Box::new(param!(1)),
                Box::new(param!(2)),
            ))
            .array_element(nz!(3))
            .transpile_to_string(),
            "(string_to_array($1, $2))[3]"
        );
    }

    #[test]
    fn transpile_regex_match() {
        assert_eq!(
            Expression::regex_match(param!(1), param!(2)).transpile_to_string(),
            "$1 ~ $2"
        );
    }

    #[test]
    fn transpile_array_slice() {
        assert_eq!(
            Expression::ArraySlice {
                expr: Box::new(param!(1)),
                lower: Box::new(Expression::Constant(Constant::U32(1))),
                upper: Box::new(param!(2)),
            }
            .transpile_to_string(),
            "($1)[1:$2]"
        );
    }

    #[test]
    fn transpile_json_extract_keeps_jsonb() {
        assert_eq!(
            Expression::from(Function::JsonExtract(
                Box::new(param!(1)),
                PathToken::Field(Cow::Borrowed("allOf")),
            ))
            .transpile_to_string(),
            "$1->'allOf'"
        );
    }

    #[test]
    fn transpile_exists_and_its_negation() {
        let statement = || {
            SelectStatement::from(
                SimpleSelect::builder()
                    .selects(vec![SelectExpression::Asterisk(None)])
                    .from(FromItem::table(Table::OntologyIds).build())
                    .build(),
            )
        };

        assert_eq!(
            Expression::exists(statement()).transpile_to_string(),
            "EXISTS (SELECT *\nFROM \"ontology_ids\")"
        );
        assert_eq!(
            Expression::exists(statement()).not().transpile_to_string(),
            "NOT(EXISTS (SELECT *\nFROM \"ontology_ids\"))"
        );
    }

    #[test]
    fn transpile_case_when() {
        let case_expr = Expression::CaseWhen {
            conditions: vec![
                (
                    Expression::Constant(Constant::from(true)),
                    Expression::Constant(Constant::from(1_u32)),
                ),
                (
                    Expression::Constant(Constant::from(false)),
                    Expression::Constant(Constant::from(2_u32)),
                ),
            ],
            else_result: Some(Box::new(Expression::Constant(Constant::from(3_u32)))),
        };
        assert_eq!(
            case_expr.transpile_to_string(),
            "CASE WHEN TRUE THEN 1 WHEN FALSE THEN 2 ELSE 3 END"
        );
    }

    #[test]
    fn transpile_case_when_no_else() {
        let case_expr = Expression::CaseWhen {
            conditions: vec![(
                Expression::Constant(Constant::from(true)),
                Expression::Constant(Constant::from(1_u32)),
            )],
            else_result: None,
        };
        assert_eq!(case_expr.transpile_to_string(), "CASE WHEN TRUE THEN 1 END");
    }

    #[test]
    fn transpile_subtract() {
        let subtract_expr = Expression::subtract(
            param!(1),
            Expression::Function(Function::ArrayLiteral {
                elements: vec![param!(2), param!(3)],
                element_type: PostgresType::Text,
            }),
        );
        assert_eq!(
            subtract_expr.transpile_to_string(),
            "$1 - ARRAY[$2, $3]::text[]"
        );
    }

    #[test]
    fn transpile_concatenate() {
        let concat_expr = Expression::concatenate(vec![
            Expression::Function(Function::ArrayLiteral {
                elements: vec![param!(1)],
                element_type: PostgresType::Text,
            }),
            Expression::Function(Function::ArrayLiteral {
                elements: vec![param!(2)],
                element_type: PostgresType::Text,
            }),
        ]);
        assert_eq!(
            concat_expr.transpile_to_string(),
            "(ARRAY[$1]::text[] || ARRAY[$2]::text[])"
        );
    }

    #[test]
    fn transpile_empty_array() {
        let empty_array = Expression::Function(Function::ArrayLiteral {
            elements: vec![],
            element_type: PostgresType::Text,
        });
        assert_eq!(empty_array.transpile_to_string(), "ARRAY[]::text[]");
    }

    #[test]
    fn transpile_null_constant() {
        assert_eq!(
            Expression::Constant(Constant::Null).transpile_to_string(),
            "NULL"
        );
    }

    #[test]
    fn transpile_u128_constant() {
        assert_eq!(
            Expression::Constant(Constant::U128(0xFFFF_FFFF_FFFF_FFFF_FFFF_FFFF_FFFF_FFFF))
                .transpile_to_string(),
            "340282366920938463463374607431768211455"
        );
    }

    #[test]
    fn transpile_json_agg() {
        assert_eq!(
            Expression::Function(Function::JsonAgg(Box::new(param!(1)))).transpile_to_string(),
            "jsonb_agg($1)"
        );
    }

    #[test]
    fn transpile_unnest_multiple() {
        assert_eq!(
            Expression::Function(Function::Unnest(vec![param!(1), param!(2), param!(3),]))
                .transpile_to_string(),
            "UNNEST($1, $2, $3)"
        );
    }

    #[test]
    fn transpile_field_access() {
        assert_eq!(
            Expression::FieldAccess {
                expr: Box::new(param!(1)),
                field: ColumnName::from(Identifier::from("filter")),
            }
            .transpile_to_string(),
            r#"($1)."filter""#
        );
    }

    #[test]
    fn transpile_is_not_false() {
        assert_eq!(
            Expression::Unary(UnaryExpression {
                op: UnaryOperator::IsNotFalse,
                expr: Box::new(param!(1)),
            })
            .transpile_to_string(),
            "$1 IS NOT FALSE"
        );
    }

    #[test]
    fn transpile_cast_types() {
        assert_eq!(
            param!(1).cast(PostgresType::JsonB).transpile_to_string(),
            "($1::jsonb)"
        );
        assert_eq!(
            param!(1).cast(PostgresType::Numeric).transpile_to_string(),
            "($1::numeric)"
        );
        assert_eq!(
            param!(1).cast(PostgresType::Int4).transpile_to_string(),
            "($1::int4)"
        );
        assert_eq!(
            param!(1).cast(PostgresType::Int8).transpile_to_string(),
            "($1::int8)"
        );
    }

    fn test_condition<'p, 'f: 'p>(
        filter: &'f Filter<'p, DataTypeWithMetadata>,
        rendered: &'static str,
        parameters: &[&'p dyn ToSql],
    ) {
        let mut compiler = SelectCompiler::with_asterisk(None, false);
        let condition = compiler
            .compile_filter(filter)
            .expect("failed to compile filter");

        assert_eq!(condition.transpile_to_string(), rendered);

        let parameter_list = parameters
            .iter()
            .map(|parameter| format!("{parameter:?}"))
            .collect::<Vec<_>>();
        let expected_parameters = compiler
            .compile()
            .1
            .map(|parameter| format!("{parameter:?}"))
            .collect::<Vec<_>>();

        assert_eq!(parameter_list, expected_parameters);
    }

    #[test]
    fn transpile_row_constructor() {
        assert_eq!(Expression::Row(vec![]).transpile_to_string(), "ROW()");
        assert_eq!(
            Expression::Row(vec![param!(1)]).transpile_to_string(),
            "ROW($1)"
        );
        assert_eq!(
            Expression::Row(vec![
                param!(1),
                Expression::Constant(Constant::from(42_u32)),
            ])
            .transpile_to_string(),
            "ROW($1, 42)"
        );
    }

    #[test]
    fn transpile_empty_condition() {
        test_condition(&Filter::All(vec![]), "TRUE", &[]);
        test_condition(&Filter::Any(vec![]), "FALSE", &[]);
    }

    #[test]
    fn transpile_exists_condition() {
        test_condition(
            &Filter::Exists {
                path: DataTypeQueryPath::Description,
            },
            r#""data_types_0_1_0"."schema"->>'description' IS NOT NULL"#,
            &[],
        );

        test_condition(
            &Filter::Not(Box::new(Filter::Exists {
                path: DataTypeQueryPath::Description,
            })),
            r#""data_types_0_1_0"."schema"->>'description' IS NULL"#,
            &[],
        );

        // Double negation (e.g. `Not(IsRemote)`, where `IsRemote` is itself `Not(Exists)`):
        // three nested `Not`s over `IsNull` must still resolve to `IS NOT NULL`.
        test_condition(
            &Filter::Not(Box::new(Filter::Not(Box::new(Filter::Exists {
                path: DataTypeQueryPath::Description,
            })))),
            r#""data_types_0_1_0"."schema"->>'description' IS NOT NULL"#,
            &[],
        );
    }

    #[test]
    fn transpile_all_condition() {
        test_condition(
            &Filter::All(vec![Filter::Equal(
                FilterExpression::Path {
                    path: DataTypeQueryPath::VersionedUrl,
                },
                FilterExpression::Parameter {
                    parameter: Parameter::Text(Cow::Borrowed(
                        "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
                    )),
                    convert: None,
                },
            )]),
            r#""data_types_0_1_0"."schema"->>'$id' = $1"#,
            &[&"https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1"],
        );

        test_condition(
            &Filter::All(vec![
                Filter::Equal(
                    FilterExpression::Path {
                        path: DataTypeQueryPath::BaseUrl,
                    },
                    FilterExpression::Parameter {
                        parameter: Parameter::Text(Cow::Borrowed(
                            "https://blockprotocol.org/@blockprotocol/types/data-type/text/",
                        )),
                        convert: None,
                    },
                ),
                Filter::Equal(
                    FilterExpression::Path {
                        path: DataTypeQueryPath::Version,
                    },
                    FilterExpression::Parameter {
                        parameter: Parameter::Decimal(Real::from_natural(1, 1)),
                        convert: None,
                    },
                ),
            ]),
            r#"("ontology_ids_0_1_0"."base_url" = $1) AND ("ontology_ids_0_1_0"."version" = $2)"#,
            &[
                &"https://blockprotocol.org/@blockprotocol/types/data-type/text/",
                &Real::from_natural(1, 1),
            ],
        );
    }

    #[test]
    fn transpile_any_condition() {
        test_condition(
            &Filter::Any(vec![Filter::Equal(
                FilterExpression::Path {
                    path: DataTypeQueryPath::VersionedUrl,
                },
                FilterExpression::Parameter {
                    parameter: Parameter::Text(Cow::Borrowed(
                        "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
                    )),
                    convert: None,
                },
            )]),
            r#""data_types_0_1_0"."schema"->>'$id' = $1"#,
            &[&"https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1"],
        );

        test_condition(
            &Filter::Any(vec![
                Filter::Equal(
                    FilterExpression::Path {
                        path: DataTypeQueryPath::BaseUrl,
                    },
                    FilterExpression::Parameter {
                        parameter: Parameter::Text(Cow::Borrowed(
                            "https://blockprotocol.org/@blockprotocol/types/data-type/text/",
                        )),
                        convert: None,
                    },
                ),
                Filter::Equal(
                    FilterExpression::Path {
                        path: DataTypeQueryPath::Version,
                    },
                    FilterExpression::Parameter {
                        parameter: Parameter::Decimal(Real::from_natural(1, 1)),
                        convert: None,
                    },
                ),
            ]),
            r#"(("ontology_ids_0_1_0"."base_url" = $1) OR ("ontology_ids_0_1_0"."version" = $2))"#,
            &[
                &"https://blockprotocol.org/@blockprotocol/types/data-type/text/",
                &Real::from_natural(1, 1),
            ],
        );
    }

    #[test]
    fn transpile_not_condition() {
        test_condition(
            &Filter::Not(Box::new(Filter::Equal(
                FilterExpression::Path {
                    path: DataTypeQueryPath::VersionedUrl,
                },
                FilterExpression::Parameter {
                    parameter: Parameter::Text(Cow::Borrowed(
                        "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
                    )),
                    convert: None,
                },
            ))),
            r#"NOT("data_types_0_1_0"."schema"->>'$id' = $1)"#,
            &[&"https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1"],
        );
    }

    #[test]
    fn transpile_starts_with_condition() {
        test_condition(
            &Filter::StartsWith(
                FilterExpression::Path {
                    path: DataTypeQueryPath::Title,
                },
                FilterExpression::Parameter {
                    parameter: Parameter::Text(Cow::Borrowed("foo")),
                    convert: None,
                },
            ),
            r#"starts_with("data_types_0_1_0"."schema"->>'title', $1)"#,
            &[&"foo"],
        );
    }

    #[test]
    fn transpile_ends_with_condition() {
        test_condition(
            &Filter::EndsWith(
                FilterExpression::Path {
                    path: DataTypeQueryPath::Title,
                },
                FilterExpression::Parameter {
                    parameter: Parameter::Text(Cow::Borrowed("bar")),
                    convert: None,
                },
            ),
            r#"right("data_types_0_1_0"."schema"->>'title', length($1)) = $1"#,
            &[&"bar"],
        );
    }

    #[test]
    fn transpile_contains_segment_condition() {
        test_condition(
            &Filter::ContainsSegment(
                FilterExpression::Path {
                    path: DataTypeQueryPath::Title,
                },
                FilterExpression::Parameter {
                    parameter: Parameter::Text(Cow::Borrowed("baz")),
                    convert: None,
                },
            ),
            r#"strpos("data_types_0_1_0"."schema"->>'title', $1) > 0"#,
            &[&"baz"],
        );
    }

    #[test]
    fn render_without_parameters() {
        test_condition(
            &Filter::Any(vec![Filter::Equal(
                FilterExpression::Path {
                    path: DataTypeQueryPath::Description,
                },
                FilterExpression::Path {
                    path: DataTypeQueryPath::Title,
                },
            )]),
            r#""data_types_0_1_0"."schema"->>'description' = "data_types_0_1_0"."schema"->>'title'"#,
            &[],
        );
    }

    #[test]
    fn transpile_collate_and_functions() {
        assert_eq!(
            param!(1).collate(Collation::C).transpile_to_string(),
            r#"($1 COLLATE "C")"#
        );
        assert_eq!(param!(1).floor().transpile_to_string(), "floor($1)");
        assert_eq!(param!(1).trunc().transpile_to_string(), "trunc($1)");
        assert_eq!(
            param!(1)
                .pg_input_is_valid(PostgresType::Uuid)
                .transpile_to_string(),
            "pg_input_is_valid($1, 'uuid')"
        );
        assert_eq!(
            param!(1).json_typeof().transpile_to_string(),
            "jsonb_typeof($1)"
        );
        assert_eq!(
            param!(1).json_extract_text().transpile_to_string(),
            "(($1) #>> '{}'::text[])"
        );
    }

    #[test]
    fn visit_collate_and_functions() {
        use crate::store::postgres::query::{Visitor, VisitorMut};

        const ALPHA: TextLiteral = TextLiteral::new("alpha").expect("should not contain NUL");

        struct ParameterCollector {
            parameters: Vec<usize>,
        }

        impl<'ast> Visitor<'ast> for ParameterCollector {
            type Result = Result<(), !>;

            fn visit_parameter(&mut self, index: &'ast ParameterIndex) -> Self::Result {
                self.parameters.push(index.as_usize());

                Ok(())
            }
        }

        struct ParameterOffset(usize);

        impl VisitorMut for ParameterOffset {
            type Result = Result<(), !>;

            fn visit_parameter(&mut self, index: &mut ParameterIndex) -> Self::Result {
                index.increment_by(self.0);

                Ok(())
            }
        }

        let mut expression = Expression::all(vec![
            param!(1)
                .collate(Collation::C)
                .equal(Expression::Constant(Constant::Text(ALPHA))),
            param!(2).floor().equal(param!(3).trunc()),
            param!(4).pg_input_is_valid(PostgresType::Numeric),
        ]);

        let mut collector = ParameterCollector {
            parameters: Vec::new(),
        };
        let Ok(()) = collector.visit_expression(&expression);
        assert_eq!(collector.parameters, [1, 2, 3, 4]);

        let Ok(()) = ParameterOffset(10).visit_expression(&mut expression);
        assert_eq!(
            expression.transpile_to_string(),
            "(($11 COLLATE \"C\") = 'alpha'::text) AND (floor($12) = trunc($13)) AND \
             (pg_input_is_valid($14, 'numeric'))"
        );
    }

    #[test]
    fn fold_infallible_and_fallible() {
        struct ReplaceParametersWithConstants;

        impl Fold for ReplaceParametersWithConstants {
            type Output<T> = Result<T, !>;
            type Residual = Result<!, !>;

            fn fold_expression(&mut self, expression: Expression) -> Result<Expression, !> {
                let Ok(expression) = fold::walk_expression(self, expression);

                if let Expression::Parameter(index) = expression {
                    let signed = i128::try_from(index.as_usize())
                        .expect("parameter index should fit into `i128`");

                    Ok(Expression::Constant(Constant::I128(-signed)))
                } else {
                    Ok(expression)
                }
            }
        }

        #[derive(Debug, PartialEq, Eq)]
        struct ForbiddenParameter(ParameterIndex);

        struct RejectParameterAbove {
            maximum: ParameterIndex,
        }

        impl Fold for RejectParameterAbove {
            type Output<T> = Result<T, ForbiddenParameter>;
            type Residual = Result<!, ForbiddenParameter>;

            fn fold_parameter(&mut self, index: ParameterIndex) -> Self::Output<ParameterIndex> {
                if index > self.maximum {
                    return Err(ForbiddenParameter(index));
                }

                Ok(index)
            }
        }

        let source = Expression::ArraySlice {
            expr: Box::new(param!(1)),
            lower: Box::new(param!(2)),
            upper: Box::new(param!(3)),
        };

        assert_eq!(
            source.clone().try_fold(&mut RejectParameterAbove {
                maximum: ParameterIndex::from_usize(nz!(3)),
            }),
            Ok(source.clone())
        );
        assert_eq!(
            source.clone().try_fold(&mut RejectParameterAbove {
                maximum: ParameterIndex::from_usize(nz!(2)),
            }),
            Err(ForbiddenParameter(ParameterIndex::from_usize(nz!(3))))
        );
        assert_eq!(
            source
                .fold(&mut ReplaceParametersWithConstants)
                .transpile_to_string(),
            "((-1))[(-2):(-3)]"
        );
    }

    #[test]
    fn ungrouped_and_constant_inspection() {
        let parameter = param!(1);
        let grouped_parameter = parameter.clone().grouped().grouped();

        assert_eq!(grouped_parameter.ungrouped(), &parameter);
        assert_eq!(grouped_parameter.into_ungrouped(), parameter);

        assert_eq!(
            Expression::Constant(Constant::Boolean(true))
                .grouped()
                .grouped()
                .boolean_constant(),
            Some(true)
        );
        assert_eq!(
            Expression::Constant(Constant::Boolean(false))
                .grouped()
                .boolean_constant(),
            Some(false)
        );
        assert_eq!(
            Expression::Constant(Constant::Boolean(true))
                .cast(PostgresType::Bool)
                .boolean_constant(),
            None
        );
        assert_eq!(parameter.boolean_constant(), None);

        assert!(Expression::Constant(Constant::Null).is_null_constant());
        assert!(
            Expression::Constant(Constant::Null)
                .grouped()
                .cast(PostgresType::Text)
                .grouped()
                .cast(PostgresType::Uuid)
                .grouped()
                .is_null_constant()
        );
        assert!(!Expression::Constant(Constant::JsonNull).is_null_constant());
        assert!(
            !Expression::Constant(Constant::JsonNull)
                .cast(PostgresType::JsonB)
                .is_null_constant()
        );
        assert!(!parameter.cast(PostgresType::Text).is_null_constant());
    }
}
