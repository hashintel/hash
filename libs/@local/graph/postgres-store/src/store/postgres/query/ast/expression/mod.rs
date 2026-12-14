use core::{
    fmt::{self, Display, Formatter, Write as _},
    mem,
    num::NonZero,
    ops::{ControlFlow, Try as _},
};

use hash_graph_store::filter::PathToken;

use super::{
    ColumnName, ColumnReference, Fold, Parameter, ParameterIndex, TableReference, Visitor,
    VisitorMut, fold::Absurd, visit,
};
use crate::store::postgres::query::{SelectStatement, Transpile, postgres_type::PostgresType};

mod binary;
mod constant;
mod function;
mod info;
mod quantified;
mod unary;
mod variadic;
mod window;

pub use self::{
    binary::{BinaryExpression, BinaryOperator},
    constant::{Constant, TextLiteral},
    function::{Function, FunctionKind},
    info::{
        ExpressionCardinality, ExpressionCollation, ExpressionFallibility, ExpressionInfo,
        ExpressionNullability, ExpressionReferences, ExpressionType, ExpressionVolatility,
        TextFormat,
    },
    quantified::{QuantifiedExpression, QuantifiedOperand, QuantifiedOperator, Quantifier},
    unary::{UnaryExpression, UnaryOperator},
    variadic::{VariadicExpression, VariadicOperator},
    window::WindowDefinition,
};

/// Equality comparison operator (`=` or `!=`).
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EqualityOperator {
    Equal,
    NotEqual,
}

/// SQL collation for an [`ExpressionKind::Collate`] clause.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Collation {
    /// The `"C"` collation, comparing text by code point regardless of database locale.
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

/// The syntax of an [`Expression`].
#[derive(Debug, Clone, PartialEq)]
pub enum ExpressionKind {
    ColumnReference(ColumnReference<'static>),
    /// Bound query parameter transpiled as a placeholder with its type (such as `($1::uuid)`).
    Parameter(Parameter),
    /// Literal value transpiled directly into SQL.
    ///
    /// Never construct a [`Constant`] from untrusted user input. Bind parameters instead to prevent
    /// SQL injection.
    Constant(Constant),
    Function(Function),
    Window(Box<Expression>, WindowDefinition),
    Cast(Box<Expression>, PostgresType),
    /// Explicit PostgreSQL collation clause on a text expression.
    ///
    /// Transpiles to `(<expr> COLLATE <collation>)`.
    Collate(Box<Expression>, Collation),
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
        expr: Box<Expression>,
        field: ColumnName<'static>,
    },
    /// 1-based array subscript access.
    ///
    /// Transpiles to `(<expr>)[<index>]` in PostgreSQL.
    ArrayElement {
        expr: Box<Expression>,
        index: NonZero<usize>,
    },
    /// 1-based array slice access, both bounds inclusive.
    ///
    /// Transpiles to `(<expr>)[<lower>:<upper>]` in PostgreSQL. A slice whose bounds select no
    /// elements is the empty array.
    ArraySlice {
        expr: Box<Expression>,
        lower: Box<Expression>,
        upper: Box<Expression>,
    },
    /// Row constructor - builds a composite row value from individual expressions.
    ///
    /// Transpiles to `ROW(e1, e2, ...)` in PostgreSQL.
    Row(Vec<Expression>),
    Select(Box<SelectStatement>),
    /// Subquery existence test.
    ///
    /// Transpiles to `EXISTS (SELECT ...)`, which is true when the subquery delivers at least one
    /// row. Negate with [`Expression::not`] for `NOT(EXISTS (...))`.
    Exists(Box<SelectStatement>),
    /// Conditional expression.
    ///
    /// Transpiles to `CASE WHEN {cond1} THEN {result1} WHEN {cond2} THEN {result2} ... ELSE
    /// {else_result} END` in PostgreSQL.
    CaseWhen {
        /// List of (condition, result) pairs.
        conditions: Vec<(Expression, Expression)>,
        /// Optional else result if no condition matches.
        else_result: Option<Box<Expression>>,
    },

    Unary(UnaryExpression),
    Binary(BinaryExpression),
    Quantified(QuantifiedExpression),
    Variadic(VariadicExpression),
    /// Wraps an expression in parentheses to enforce evaluation order.
    ///
    /// Transpiles to `(<expr>)`. Use this when composing expressions where
    /// operator precedence would otherwise produce incorrect SQL.
    Grouped(Box<Expression>),

    StartsWith(Box<Expression>, Box<Expression>),
    EndsWith(Box<Expression>, Box<Expression>),
    ContainsSegment(Box<Expression>, Box<Expression>),
}

/// A compiled expression in Postgres.
///
/// This type unifies both value expressions and boolean conditions. In SQL, conditions are
/// boolean-valued expressions: there is no fundamental distinction between a "condition" and an
/// "expression", which allows natural composition such as negating any boolean expression.
///
/// Every expression tracks the static facts of [`ExpressionInfo`] in [`Self::info`], derived from
/// its operands at construction. Downstream passes trust [`Self::info`] without re-checking
/// [`Self::kind`], and stale or overly narrow info can produce wrong SQL. Any in-place mutation
/// must update [`Self::info`] on the modified node and its ancestors, either directly or via
/// [`Self::recompute_info`].
#[derive(Debug, Clone, PartialEq)]
pub struct Expression {
    pub kind: ExpressionKind,
    pub info: ExpressionInfo,
}

const fn is_bool(r#type: &ExpressionType) -> bool {
    matches!(r#type, ExpressionType::Bool)
}

const fn is_jsonb(r#type: &ExpressionType) -> bool {
    matches!(r#type, ExpressionType::JsonB)
}

const fn is_bits(r#type: &ExpressionType) -> bool {
    matches!(
        r#type,
        ExpressionType::Int4 | ExpressionType::Int8 | ExpressionType::Bit { .. }
    )
}

const fn is_array(r#type: &ExpressionType) -> bool {
    matches!(r#type, ExpressionType::Array(_))
}

const fn is_timestamp(r#type: &ExpressionType) -> bool {
    matches!(r#type, ExpressionType::TimestampTz)
}

impl Expression {
    #[track_caller]
    fn debug_assert_type(&self, operator: &'static str, accepts: fn(&ExpressionType) -> bool) {
        debug_assert!(
            matches!(
                self.info.r#type,
                ExpressionType::Unknown | ExpressionType::Untyped
            ) || accepts(&self.info.r#type),
            "`{operator}` does not take an operand of type {:?}",
            self.info.r#type
        );
    }

    /// Builds an expression of `kind` and derives its [`Self::info`] from its operands.
    ///
    /// Column references carry no operand types, defaulting to [`ExpressionType::Unknown`],
    /// [`ExpressionNullability::Nullable`], and [`ExpressionCollation::Unknown`]. Use
    /// [`Self::column`] to supply their type, nullability, and collation.
    #[must_use]
    pub fn new(kind: ExpressionKind) -> Self {
        let info = ExpressionInfo::of(&kind);

        Self { kind, info }
    }

    /// Recomputes [`Self::info`] from [`Self::kind`] and its operands' info.
    ///
    /// Re-resolves [`BinaryExpression::operator`] and [`QuantifiedExpression::operator`] first.
    /// Leaves the type, nullability, and collation of column references and parameters unchanged
    /// because they are supplied at construction.
    pub fn recompute_info(&mut self) {
        match &mut self.kind {
            ExpressionKind::Binary(binary) => {
                binary.operator = binary
                    .op
                    .resolve(&binary.left.info.r#type, &binary.right.info.r#type);
            }
            ExpressionKind::Quantified(quantified) => {
                quantified.operator = QuantifiedExpression::resolve(
                    quantified.op,
                    &quantified.left,
                    &quantified.right,
                );
            }
            ExpressionKind::ColumnReference(_)
            | ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_)
            | ExpressionKind::Function(_)
            | ExpressionKind::Window(..)
            | ExpressionKind::Cast(..)
            | ExpressionKind::Collate(..)
            | ExpressionKind::FieldAccess { .. }
            | ExpressionKind::ArrayElement { .. }
            | ExpressionKind::ArraySlice { .. }
            | ExpressionKind::Row(_)
            | ExpressionKind::Select(_)
            | ExpressionKind::Exists(_)
            | ExpressionKind::CaseWhen { .. }
            | ExpressionKind::Unary(_)
            | ExpressionKind::Variadic(_)
            | ExpressionKind::Grouped(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => {}
        }

        let mut info = ExpressionInfo::of(&self.kind);

        match &self.kind {
            // a column reference holds none of the three, and a parameter can have a narrower type
            // stated than it is declared as, such as a text format.
            ExpressionKind::ColumnReference(_) | ExpressionKind::Parameter(_) => {
                mem::swap(&mut info.r#type, &mut self.info.r#type);
                info.collation = self.info.collation;
                info.nullability = self.info.nullability;
            }
            ExpressionKind::Constant(_)
            | ExpressionKind::Function(_)
            | ExpressionKind::Window(..)
            | ExpressionKind::Cast(..)
            | ExpressionKind::Collate(..)
            | ExpressionKind::FieldAccess { .. }
            | ExpressionKind::ArrayElement { .. }
            | ExpressionKind::ArraySlice { .. }
            | ExpressionKind::Row(_)
            | ExpressionKind::Select(_)
            | ExpressionKind::Exists(_)
            | ExpressionKind::CaseWhen { .. }
            | ExpressionKind::Unary(_)
            | ExpressionKind::Binary(_)
            | ExpressionKind::Quantified(_)
            | ExpressionKind::Variadic(_)
            | ExpressionKind::Grouped(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => {}
        }

        self.info = info;
    }

    /// References column `name` on `correlation` without static type information.
    ///
    /// Transpiles to `<correlation>.<name>` with [`ExpressionType::Unknown`],
    /// [`ExpressionNullability::Nullable`], and [`ExpressionCollation::Unknown`]. Prefer
    /// [`Self::column`] when the column's type, nullability, and collation are known.
    #[must_use]
    pub fn untyped_column(
        correlation: TableReference<'static>,
        name: impl Into<ColumnName<'static>>,
    ) -> Self {
        Self::from(ColumnReference {
            correlation: Some(correlation),
            name: name.into(),
        })
    }

    /// References column `name` on `correlation` with known `type`, `nullability`, and `collation`.
    ///
    /// Transpiles to `<correlation>.<name>`.
    #[must_use]
    pub fn column(
        correlation: TableReference<'static>,
        name: impl Into<ColumnName<'static>>,
        r#type: &PostgresType,
        nullability: ExpressionNullability,
        collation: ExpressionCollation,
    ) -> Self {
        let kind = ExpressionKind::ColumnReference(ColumnReference {
            correlation: Some(correlation),
            name: name.into(),
        });
        let info = ExpressionInfo {
            r#type: ExpressionType::from(r#type),
            collation,
            nullability,
            ..ExpressionInfo::of(&kind)
        };

        Self { kind, info }
    }

    /// References parameter `index` declared as `type` with known `nullability`.
    ///
    /// ```sql
    /// ($<index>::<type>)
    /// ```
    #[must_use]
    pub fn parameter(
        index: ParameterIndex,
        r#type: PostgresType,
        nullability: ExpressionNullability,
    ) -> Self {
        let kind = ExpressionKind::Parameter(Parameter { index, r#type });
        let info = ExpressionInfo {
            nullability,
            ..ExpressionInfo::of(&kind)
        };

        Self { kind, info }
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
        let conditions: Vec<_> = conditions.into_iter().collect();
        for (condition, _) in &conditions {
            condition.debug_assert_type("CASE WHEN", is_bool);
        }

        Self::new(ExpressionKind::CaseWhen {
            conditions,
            else_result: else_result.map(Box::new),
        })
    }

    /// Builds a `jsonb` object from pairs of a key and its value.
    ///
    /// Transpiles to `jsonb_build_object(<key>, <value>, ...)`.
    #[must_use]
    pub fn json_build_object(pairs: impl IntoIterator<Item = (Self, Self)>) -> Self {
        Self::from(Function::JsonBuildObject(pairs.into_iter().collect()))
    }

    /// Builds a `jsonb` array from `elements`.
    ///
    /// Transpiles to `jsonb_build_array(<element>, ...)`.
    #[must_use]
    pub fn json_build_array(elements: impl IntoIterator<Item = Self>) -> Self {
        Self::from(Function::JsonBuildArray(elements.into_iter().collect()))
    }

    /// Builds an array of `element_type` from `elements`.
    ///
    /// Transpiles to `ARRAY[<element>, ...]::<element_type>[]`.
    #[must_use]
    pub fn array_literal(
        elements: impl IntoIterator<Item = Self>,
        element_type: PostgresType,
    ) -> Self {
        Self::from(Function::ArrayLiteral {
            elements: elements.into_iter().collect(),
            element_type,
        })
    }

    /// Builds a composite row value from `fields`.
    ///
    /// Transpiles to `ROW(<field>, ...)`.
    #[must_use]
    pub fn row(fields: impl IntoIterator<Item = Self>) -> Self {
        Self::new(ExpressionKind::Row(fields.into_iter().collect()))
    }

    #[must_use]
    pub fn all(conditions: Vec<Self>) -> Self {
        for condition in &conditions {
            condition.debug_assert_type("AND", is_bool);
        }

        Self::new(ExpressionKind::Variadic(VariadicExpression {
            op: VariadicOperator::And,
            exprs: conditions,
        }))
    }

    #[must_use]
    pub fn any(conditions: Vec<Self>) -> Self {
        for condition in &conditions {
            condition.debug_assert_type("OR", is_bool);
        }

        Self::new(ExpressionKind::Variadic(VariadicExpression {
            op: VariadicOperator::Or,
            exprs: conditions,
        }))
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
        self.debug_assert_type("NOT", is_bool);

        Self::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::Not,
            expr: Box::new(self),
        }))
    }

    #[must_use]
    pub fn equal(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Equal,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn not_equal(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::NotEqual,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    /// Evaluates `statement` as a scalar subquery.
    ///
    /// Transpiles to the statement without parentheses. Wrap it with [`Self::grouped`] where the
    /// surrounding SQL does not delimit it.
    #[must_use]
    pub fn select(statement: SelectStatement) -> Self {
        Self::new(ExpressionKind::Select(Box::new(statement)))
    }

    #[must_use]
    pub fn exists(statement: SelectStatement) -> Self {
        Self::new(ExpressionKind::Exists(Box::new(statement)))
    }

    /// Tests whether this expression is `NULL`.
    ///
    /// Transpiles to `<self> IS NULL`. An [`ExpressionType::Row`] or
    /// [`ExpressionType::Continuation`] operand, whose fields `IS NULL` would test, transpiles to
    /// `<self> IS NOT DISTINCT FROM NULL`, which is `FALSE` for a row of `NULL` fields. An operand
    /// of [`ExpressionType::Unknown`] transpiles to `IS NULL`.
    #[must_use]
    #[expect(
        clippy::wrong_self_convention,
        reason = "the SQL predicate is named `IS NULL`, and the builder consumes its expression"
    )]
    pub fn is_null(self) -> Self {
        Self::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::IsNull,
            expr: Box::new(self),
        }))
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

    /// Tests whether this boolean expression is `TRUE` or `NULL` (`<self> IS NOT FALSE`).
    #[must_use]
    #[expect(
        clippy::wrong_self_convention,
        reason = "the SQL predicate is named `IS NOT FALSE`, and the builder consumes its \
                  expression"
    )]
    pub fn is_not_false(self) -> Self {
        self.debug_assert_type("IS NOT FALSE", is_bool);

        Self::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::IsNotFalse,
            expr: Box::new(self),
        }))
    }

    #[must_use]
    pub fn less(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Less,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn less_or_equal(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::LessOrEqual,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn greater(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Greater,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    /// Creates an `expression OVER ( window_definition )` window function call.
    #[must_use]
    pub fn window(self, definition: impl Into<WindowDefinition>) -> Self {
        Self::new(ExpressionKind::Window(Box::new(self), definition.into()))
    }

    #[must_use]
    pub fn greater_or_equal(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::GreaterOrEqual,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    /// Tests whether this expression equals an element of an array or a row of a subquery.
    ///
    /// ```sql
    /// <self> = ANY(<rhs>)
    /// ```
    ///
    /// SQL defines `IN` as `= ANY` (ISO/IEC 9075:1992, 8.4 `<in predicate>`, Syntax Rule 4).
    ///
    /// Pass the array as an [`Expression`] and the subquery as a [`SelectStatement`]. An
    /// [`ExpressionKind::Row`] is compared field by field with the output columns of a subquery.
    #[must_use]
    pub fn r#in(self, rhs: impl Into<QuantifiedOperand>) -> Self {
        Self::new(ExpressionKind::Quantified(QuantifiedExpression::new(
            QuantifiedOperator::Equal,
            Quantifier::Any,
            Box::new(self),
            rhs.into(),
        )))
    }

    #[must_use]
    pub fn regex_match(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::RegexMatch,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn overlap(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Overlap,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn contains(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Contains,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    /// Hamming distance between two `bit` expressions of equal width.
    #[must_use]
    pub fn hamming_distance(lhs: Self, rhs: Self) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::HammingDistance,
            Box::new(lhs),
            Box::new(rhs),
        )))
    }

    /// Reduces a vector expression to one bit per dimension.
    #[must_use]
    pub fn binary_quantize(expression: Self) -> Self {
        Self::from(Function::BinaryQuantize(Box::new(expression)))
    }

    #[must_use]
    #[expect(clippy::should_implement_trait)]
    pub fn add(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        self.debug_assert_type("+", ExpressionType::is_numeric);
        rhs.debug_assert_type("+", ExpressionType::is_numeric);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Add,
            Box::new(self),
            Box::new(rhs),
        )))
    }

    #[must_use]
    pub fn subtract(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Subtract,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn multiply(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        self.debug_assert_type("*", ExpressionType::is_numeric);
        rhs.debug_assert_type("*", ExpressionType::is_numeric);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Multiply,
            Box::new(self),
            Box::new(rhs),
        )))
    }

    #[must_use]
    pub fn divide(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        self.debug_assert_type("/", ExpressionType::is_numeric);
        rhs.debug_assert_type("/", ExpressionType::is_numeric);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Divide,
            Box::new(self),
            Box::new(rhs),
        )))
    }

    #[must_use]
    pub fn modulo(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        self.debug_assert_type("%", ExpressionType::is_numeric);
        rhs.debug_assert_type("%", ExpressionType::is_numeric);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Modulo,
            Box::new(self),
            Box::new(rhs),
        )))
    }

    #[must_use]
    pub fn bitwise_and(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        self.debug_assert_type("&", is_bits);
        rhs.debug_assert_type("&", is_bits);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::BitwiseAnd,
            Box::new(self),
            Box::new(rhs),
        )))
    }

    #[must_use]
    pub fn bitwise_or(self, rhs: impl Into<Self>) -> Self {
        let rhs = rhs.into();
        self.debug_assert_type("|", is_bits);
        rhs.debug_assert_type("|", is_bits);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::BitwiseOr,
            Box::new(self),
            Box::new(rhs),
        )))
    }

    #[must_use]
    pub fn json_access(self, rhs: impl Into<Self>) -> Self {
        self.debug_assert_type("->", is_jsonb);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::JsonAccess,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn json_access_as_text(self, rhs: impl Into<Self>) -> Self {
        self.debug_assert_type("->>", is_jsonb);

        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::JsonAccessAsText,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    /// Reads a field or an array element of a JSON value, keeping the `jsonb` type.
    ///
    /// Transpiles to `<expr>->'<field>'` or `<expr>-><index>`.
    #[must_use]
    pub fn json_extract(self, key: impl Into<PathToken<'static>>) -> Self {
        self.debug_assert_type("->", is_jsonb);

        Self::from(Function::JsonExtract(Box::new(self), key.into()))
    }

    /// Reads a field or an array element of a JSON value as text.
    ///
    /// Transpiles to `<expr>->>'<field>'` or `<expr>->><index>`.
    #[must_use]
    pub fn json_extract_as_text(self, key: impl Into<PathToken<'static>>) -> Self {
        self.debug_assert_type("->>", is_jsonb);

        Self::from(Function::JsonExtractAsText(Box::new(self), key.into()))
    }

    #[must_use]
    pub fn concatenate(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Concatenate,
            Box::new(self),
            Box::new(rhs.into()),
        )))
    }

    #[must_use]
    pub fn negate(self) -> Self {
        self.debug_assert_type("-", ExpressionType::is_numeric);

        Self::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::Negate,
            expr: Box::new(self),
        }))
    }

    #[must_use]
    pub fn bitwise_not(self) -> Self {
        self.debug_assert_type("~", is_bits);

        Self::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::BitwiseNot,
            expr: Box::new(self),
        }))
    }

    #[must_use]
    pub fn grouped(self) -> Self {
        Self::new(ExpressionKind::Grouped(Box::new(self)))
    }

    /// Peels outer [`ExpressionKind::Grouped`] wrappers from this expression.
    #[must_use]
    pub const fn ungrouped(&self) -> &Self {
        let mut current = self;

        while let ExpressionKind::Grouped(inner) = &current.kind {
            current = inner;
        }

        current
    }

    /// Unwraps outer [`ExpressionKind::Grouped`] wrappers while preserving stricter nullability.
    ///
    /// An outer wrapper may record [`ExpressionNullability::NonNull`] or
    /// [`ExpressionNullability::Null`] where the wrapped expression only knows
    /// [`ExpressionNullability::Nullable`].
    #[must_use]
    pub fn into_ungrouped(mut self) -> Self {
        let mut stated = self.info.nullability;

        while let ExpressionKind::Grouped(inner) = self.kind {
            self = *inner;
            stated = stated.meet(self.info.nullability);
        }

        self.info.nullability = self.info.nullability.meet(stated);
        self
    }

    /// Extracts the [`Constant`] of a literal, ignoring outer [`ExpressionKind::Grouped`] wrappers.
    #[must_use]
    pub const fn as_constant(&self) -> Option<&Constant> {
        if let ExpressionKind::Constant(constant) = &self.ungrouped().kind {
            Some(constant)
        } else {
            None
        }
    }

    /// Reports whether this expression is a SQL [`Constant::Null`] literal.
    ///
    /// Looks through outer [`ExpressionKind::Grouped`] and [`ExpressionKind::Cast`] wrappers.
    #[must_use]
    pub const fn is_null_constant(&self) -> bool {
        let mut current = self;

        // a cast of `NULL` is `NULL`, and a cast of any other constant is another value.
        while let ExpressionKind::Grouped(inner) | ExpressionKind::Cast(inner, _) = &current.kind {
            current = inner;
        }

        matches!(current.kind, ExpressionKind::Constant(Constant::Null))
    }

    /// Reports whether Postgres must infer this expression's type from its context.
    ///
    /// True for untyped `NULL` literals, looking through [`ExpressionKind::Grouped`] and
    /// [`ExpressionKind::Collate`] wrappers.
    #[must_use]
    pub const fn is_sql_unknown(&self) -> bool {
        matches!(self.info.r#type, ExpressionType::Untyped)
    }

    #[must_use]
    pub fn coalesce(self, fallback: impl Into<Self>) -> Self {
        Self::from(Function::Coalesce(
            Box::new(self),
            Box::new(fallback.into()),
        ))
    }

    #[must_use]
    pub fn starts_with(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::StartsWith(
            Box::new(self),
            Box::new(rhs.into()),
        ))
    }

    #[must_use]
    pub fn ends_with(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::EndsWith(
            Box::new(self),
            Box::new(rhs.into()),
        ))
    }

    #[must_use]
    pub fn contains_segment(self, rhs: impl Into<Self>) -> Self {
        Self::new(ExpressionKind::ContainsSegment(
            Box::new(self),
            Box::new(rhs.into()),
        ))
    }

    #[must_use]
    pub fn cast(self, r#type: PostgresType) -> Self {
        Self::new(ExpressionKind::Cast(Box::new(self), r#type))
    }

    /// Attaches `collation` to this text expression.
    ///
    /// Transpiles to `(<self> COLLATE <collation>)`.
    #[must_use]
    pub fn collate(self, collation: Collation) -> Self {
        Self::new(ExpressionKind::Collate(Box::new(self), collation))
    }

    /// Rounds this numeric or floating-point expression down with `floor(<self>)`.
    #[must_use]
    pub fn floor(self) -> Self {
        self.debug_assert_type("floor", ExpressionType::is_numeric);

        Self::from(Function::Floor(Box::new(self)))
    }

    /// Truncates this numeric or floating-point expression toward zero with `trunc(<self>)`.
    #[must_use]
    pub fn trunc(self) -> Self {
        self.debug_assert_type("trunc", ExpressionType::is_numeric);

        Self::from(Function::Trunc(Box::new(self)))
    }

    /// Tests whether this text expression parses as `target_type`.
    ///
    /// Transpiles to `pg_input_is_valid(<self>, '<target_type>')`.
    #[must_use]
    pub fn pg_input_is_valid(self, target_type: PostgresType) -> Self {
        Self::from(Function::PgInputIsValid(Box::new(self), target_type))
    }

    /// Converts this value to `jsonb` via `to_jsonb(<self>)`.
    #[must_use]
    #[expect(
        clippy::wrong_self_convention,
        reason = "the SQL function is named `to_jsonb`, and the builder consumes its expression"
    )]
    pub fn to_jsonb(self) -> Self {
        Self::from(Function::ToJson(Box::new(self)))
    }

    #[must_use]
    pub fn json_scalar(self) -> Self {
        Self::from(Function::JsonScalar(Box::new(self)))
    }

    /// Reads the `jsonb` type name of this expression via `jsonb_typeof(<self>)`.
    #[must_use]
    pub fn json_typeof(self) -> Self {
        self.debug_assert_type("jsonb_typeof", is_jsonb);

        Self::from(Function::JsonTypeof(Box::new(self)))
    }

    /// Unquotes a scalar `jsonb` value as SQL `text` via `((<self>) #>> '{}'::text[])`.
    #[must_use]
    pub fn json_extract_text(self) -> Self {
        self.debug_assert_type("#>>", is_jsonb);

        Self::from(Function::JsonExtractText(Box::new(self)))
    }

    /// Reads a timestamp as milliseconds since the Unix epoch.
    ///
    /// Transpiles to `(extract(epoch from <expr>) * 1000)::int8`.
    #[must_use]
    pub fn extract_epoch_ms(self) -> Self {
        self.debug_assert_type("extract", is_timestamp);

        Self::from(Function::ExtractEpochMs(Box::new(self)))
    }

    #[must_use]
    pub fn array_element(self, index: NonZero<usize>) -> Self {
        self.debug_assert_type("[]", is_array);

        Self::new(ExpressionKind::ArrayElement {
            expr: Box::new(self),
            index,
        })
    }

    /// Slices this array from `lower` to `upper`, both 1-based and inclusive.
    ///
    /// Transpiles to `(<self>)[<lower>:<upper>]`.
    #[must_use]
    pub fn array_slice(self, lower: impl Into<Self>, upper: impl Into<Self>) -> Self {
        self.debug_assert_type("[:]", is_array);

        Self::new(ExpressionKind::ArraySlice {
            expr: Box::new(self),
            lower: Box::new(lower.into()),
            upper: Box::new(upper.into()),
        })
    }

    /// Reads `field` of this composite value.
    ///
    /// Transpiles to `(<self>)."<field>"`.
    #[must_use]
    pub fn field_access(self, field: impl Into<ColumnName<'static>>) -> Self {
        Self::new(ExpressionKind::FieldAccess {
            expr: Box::new(self),
            field: field.into(),
        })
    }
}

/// Expression-local closure traversal.
///
/// [`Self::visit`] and [`Self::visit_mut`] run in pre-order (visiting an expression before its
/// children) and stop at [`ExpressionKind::Select`], [`ExpressionKind::Exists`], and
/// [`QuantifiedOperand::Subquery`] subquery boundaries. A caller with no answer for tables inside a
/// subquery matches on these variants and returns [`ControlFlow::Break`]. For traversal that
/// crosses into subqueries and statement clauses, implement [`Visitor`] or [`VisitorMut`].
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

impl From<ColumnReference<'static>> for Expression {
    fn from(value: ColumnReference<'static>) -> Self {
        Self::new(ExpressionKind::ColumnReference(value))
    }
}

impl From<Function> for Expression {
    fn from(value: Function) -> Self {
        Self::new(ExpressionKind::Function(value))
    }
}

impl From<Constant> for Expression {
    fn from(value: Constant) -> Self {
        Self::new(ExpressionKind::Constant(value))
    }
}

impl Expression {
    /// Transpiles this expression as a key of `ORDER BY`, `GROUP BY`, or `DISTINCT ON`.
    ///
    /// A constant key transpiles with a cast, such as `2::int4`.
    // these clauses read a bare integer constant as the position of an output column and reject
    // every other bare constant. a cast keeps the constant a value.
    // - https://www.postgresql.org/docs/current/sql-select.html#SQL-ORDERBY
    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other expression transpiles as it is"
    )]
    pub(crate) fn transpile_key(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        let key = self.ungrouped();

        match &key.kind {
            ExpressionKind::Constant(
                constant @ (Constant::Null
                | Constant::Boolean(_)
                | Constant::U32(_)
                | Constant::U128(_)
                | Constant::I128(_)),
            ) => {
                constant.transpile(fmt)?;
                fmt.write_str("::")?;

                // Postgres resolves an untyped `NULL` key to `text`.
                // - https://www.postgresql.org/docs/current/typeconv-select.html
                key.info
                    .r#type
                    .to_postgres_type()
                    .unwrap_or(PostgresType::Text)
                    .transpile(fmt)
            }
            _ => self.transpile(fmt),
        }
    }
}

impl Transpile for Expression {
    #[expect(
        clippy::too_many_lines,
        reason = "Pattern match for all Expression variants"
    )]
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match &self.kind {
            ExpressionKind::FieldAccess { expr, field } => {
                fmt.write_char('(')?;
                expr.transpile(fmt)?;
                fmt.write_str(").")?;
                field.transpile(fmt)
            }
            ExpressionKind::ArrayElement { expr, index } => {
                fmt.write_char('(')?;
                expr.transpile(fmt)?;
                write!(fmt, ")[{index}]")
            }
            ExpressionKind::ArraySlice { expr, lower, upper } => {
                fmt.write_char('(')?;
                expr.transpile(fmt)?;
                fmt.write_str(")[")?;
                lower.transpile(fmt)?;
                fmt.write_char(':')?;
                upper.transpile(fmt)?;
                fmt.write_char(']')
            }
            ExpressionKind::ColumnReference(column) => column.transpile(fmt),
            ExpressionKind::Parameter(parameter) => parameter.transpile(fmt),
            ExpressionKind::Constant(constant) => constant.transpile(fmt),
            ExpressionKind::Function(function) => function.transpile(fmt),
            ExpressionKind::Window(expression, window) => {
                expression.transpile(fmt)?;
                fmt.write_str(" OVER (")?;
                window.transpile(fmt)?;
                fmt.write_char(')')
            }
            ExpressionKind::Cast(expression, cast_type) => {
                fmt.write_char('(')?;
                expression.transpile(fmt)?;
                fmt.write_str("::")?;
                cast_type.transpile(fmt)?;
                fmt.write_char(')')
            }
            ExpressionKind::Collate(expression, collation) => {
                fmt.write_char('(')?;
                expression.transpile(fmt)?;
                fmt.write_str(" COLLATE ")?;
                collation.transpile(fmt)?;
                fmt.write_char(')')
            }
            ExpressionKind::Row(exprs) => {
                fmt.write_str("ROW(")?;
                for (i, expr) in exprs.iter().enumerate() {
                    if i > 0 {
                        fmt.write_str(", ")?;
                    }
                    expr.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            ExpressionKind::Select(select) => select.transpile(fmt),
            ExpressionKind::Exists(select) => {
                fmt.write_str("EXISTS (")?;
                select.transpile(fmt)?;
                fmt.write_char(')')
            }
            ExpressionKind::CaseWhen {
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

            ExpressionKind::Unary(unary) => unary.transpile(fmt),
            ExpressionKind::Binary(binary) => binary.transpile(fmt),
            ExpressionKind::Quantified(quantified) => quantified.transpile(fmt),
            ExpressionKind::Variadic(variadic) => variadic.transpile(fmt),
            ExpressionKind::Grouped(inner) => {
                fmt.write_char('(')?;
                inner.transpile(fmt)?;
                fmt.write_char(')')
            }

            ExpressionKind::StartsWith(lhs, rhs) => {
                fmt.write_str("starts_with(")?;
                lhs.transpile(fmt)?;
                fmt.write_str(", ")?;
                rhs.transpile(fmt)?;
                fmt.write_char(')')
            }
            ExpressionKind::EndsWith(lhs, rhs) => {
                fmt.write_str("right(")?;
                lhs.transpile(fmt)?;
                fmt.write_str(", length(")?;
                rhs.transpile(fmt)?;
                fmt.write_str(")) = ")?;
                rhs.transpile(fmt)
            }
            ExpressionKind::ContainsSegment(lhs, rhs) => {
                fmt.write_str("strpos(")?;
                lhs.transpile(fmt)?;
                fmt.write_str(", ")?;
                rhs.transpile(fmt)?;
                fmt.write_str(") > 0")
            }
        }
    }
}

/// [`Display`] adapter for any [`Transpile`] value.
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
            param!($index, PostgresType::Text)
        };
        ($index:expr, $type:expr) => {
            Expression::parameter(
                ParameterIndex::from_usize(const { NonZero::new($index).unwrap() }),
                $type,
                ExpressionNullability::Nullable,
            )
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

        let condition = param!(1, PostgresType::Bool);
        assert_eq!(
            Expression::conjunction(vec![condition.clone()]),
            Some(condition.clone())
        );
        assert_eq!(
            Expression::disjunction(vec![condition.clone()])
                .expect("a lone condition should fold to itself")
                .transpile_to_string(),
            "($1::bool)"
        );

        assert_eq!(
            Expression::conjunction(vec![condition.clone(), param!(2, PostgresType::Bool)])
                .expect("two conditions should fold to an `AND` expression")
                .transpile_to_string(),
            "(($1::bool)) AND (($2::bool))"
        );
        assert_eq!(
            Expression::disjunction(vec![condition, param!(2, PostgresType::Bool)])
                .expect("two conditions should fold to an `OR` expression")
                .transpile_to_string(),
            "((($1::bool)) OR (($2::bool)))"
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
            Expression::from(Function::Min(Box::new(Expression::from(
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
            Expression::from(Constant::JsonNull).transpile_to_string(),
            "'null'::jsonb"
        );
    }

    #[test]
    fn transpile_row_number_over_partition() {
        assert_eq!(
            Expression::new(ExpressionKind::Window(
                Box::new(Expression::from(Function::RowNumber)),
                WindowDefinition::builder().partition_by(param!(1)).build(),
            ))
            .transpile_to_string(),
            "row_number() OVER (PARTITION BY ($1::text))"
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
            "array_agg(($1::text) ORDER BY ($1::text) ASC)"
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
            "array_agg(($1::text))"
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
            "(l2_normalize(subvector(($1::text), 1, 512))::vector(512))"
        );
    }

    #[test]
    fn transpile_json_array_elements() {
        assert_eq!(
            Expression::from(Function::JsonArrayElements(Box::new(param!(1))))
                .transpile_to_string(),
            "jsonb_array_elements(($1::text))"
        );
        assert_eq!(
            Expression::from(Function::JsonArrayElementsText(Box::new(param!(1))))
                .transpile_to_string(),
            "jsonb_array_elements_text(($1::text))"
        );
    }

    #[test]
    fn transpile_json_typeof() {
        assert_eq!(
            Expression::from(Function::JsonTypeof(Box::new(param!(1)))).transpile_to_string(),
            "jsonb_typeof(($1::text))"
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
            "jsonb_path_query_array(($1::text), ($2::text))"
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
            "jsonb_object_agg(($1::text), ($2::text))"
        );
    }

    #[test]
    fn transpile_count_forms() {
        assert_eq!(
            Expression::new(ExpressionKind::Window(
                Box::new(Expression::from(Function::Count(None))),
                WindowDefinition::builder()
                    .partition_by(
                        NonEmptyVec::try_from(vec![param!(1), param!(2),])
                            .expect("the partition list is non-empty"),
                    )
                    .build(),
            ))
            .transpile_to_string(),
            "count(*) OVER (PARTITION BY ($1::text), ($2::text))"
        );
        assert_eq!(
            Expression::from(Function::Count(Some(Box::new(param!(1))))).transpile_to_string(),
            "count(($1::text))"
        );
    }

    #[test]
    fn transpile_text_functions() {
        assert_eq!(
            Expression::from(Function::Ln(Box::new(param!(1)))).transpile_to_string(),
            "ln(($1::text))"
        );
        assert_eq!(
            Expression::from(Function::Md5(Box::new(param!(1)))).transpile_to_string(),
            "md5(($1::text))"
        );
        assert_eq!(
            Expression::from(Function::CharLength(Box::new(Expression::from(
                Function::Btrim(Box::new(param!(1)))
            ))))
            .transpile_to_string(),
            "char_length(btrim(($1::text)))"
        );
        assert_eq!(
            Expression::from(Function::ConcatWs {
                separator: Box::new(param!(1)),
                expressions: vec![param!(2), param!(3)],
            })
            .transpile_to_string(),
            "concat_ws(($1::text), ($2::text), ($3::text))"
        );
        assert_eq!(
            Expression::from(Function::Substring {
                string: Box::new(param!(1)),
                start: Box::new(Expression::add(
                    param!(2, PostgresType::Int4),
                    Expression::from(Constant::U32(1)),
                )),
            })
            .transpile_to_string(),
            "substring(($1::text) FROM ($2::int4) + 1)"
        );
        assert_eq!(
            Expression::from(Function::RegexpReplace {
                string: Box::new(param!(1)),
                pattern: Box::new(param!(2)),
                replacement: Box::new(param!(3)),
            })
            .transpile_to_string(),
            "regexp_replace(($1::text), ($2::text), ($3::text))"
        );
        assert_eq!(
            Expression::from(Function::StringToArray(
                Box::new(param!(1)),
                Box::new(param!(2)),
            ))
            .array_element(nz!(3))
            .transpile_to_string(),
            "(string_to_array(($1::text), ($2::text)))[3]"
        );
    }

    #[test]
    fn transpile_regex_match() {
        assert_eq!(
            Expression::regex_match(param!(1), param!(2)).transpile_to_string(),
            "($1::text) ~ ($2::text)"
        );
    }

    #[test]
    fn transpile_array_slice() {
        assert_eq!(
            param!(1, PostgresType::Array(Box::new(PostgresType::Text)))
                .array_slice(Constant::U32(1), param!(2, PostgresType::Int4))
                .transpile_to_string(),
            "(($1::text[]))[1:($2::int4)]"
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
            "($1::text)->'allOf'"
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
        let case_expr = Expression::new(ExpressionKind::CaseWhen {
            conditions: vec![
                (
                    Expression::from(Constant::from(true)),
                    Expression::from(Constant::from(1_u32)),
                ),
                (
                    Expression::from(Constant::from(false)),
                    Expression::from(Constant::from(2_u32)),
                ),
            ],
            else_result: Some(Box::new(Expression::from(Constant::from(3_u32)))),
        });
        assert_eq!(
            case_expr.transpile_to_string(),
            "CASE WHEN TRUE THEN 1 WHEN FALSE THEN 2 ELSE 3 END"
        );
    }

    #[test]
    fn transpile_case_when_no_else() {
        let case_expr = Expression::new(ExpressionKind::CaseWhen {
            conditions: vec![(
                Expression::from(Constant::from(true)),
                Expression::from(Constant::from(1_u32)),
            )],
            else_result: None,
        });
        assert_eq!(case_expr.transpile_to_string(), "CASE WHEN TRUE THEN 1 END");
    }

    #[test]
    fn transpile_subtract() {
        let subtract_expr = Expression::subtract(
            param!(1),
            Expression::array_literal([param!(2), param!(3)], PostgresType::Text),
        );
        assert_eq!(
            subtract_expr.transpile_to_string(),
            "($1::text) - ARRAY[($2::text), ($3::text)]::text[]"
        );
    }

    #[test]
    fn transpile_concatenate() {
        let concat_expr = Expression::array_literal([param!(1)], PostgresType::Text)
            .concatenate(Expression::array_literal([param!(2)], PostgresType::Text));
        assert_eq!(
            concat_expr.transpile_to_string(),
            "ARRAY[($1::text)]::text[] || ARRAY[($2::text)]::text[]"
        );
    }

    #[test]
    fn transpile_empty_array() {
        let empty_array = Expression::array_literal([], PostgresType::Text);
        assert_eq!(empty_array.transpile_to_string(), "ARRAY[]::text[]");
    }

    #[test]
    fn transpile_null_constant() {
        assert_eq!(
            Expression::from(Constant::Null).transpile_to_string(),
            "NULL"
        );
    }

    #[test]
    fn transpile_u128_constant() {
        assert_eq!(
            Expression::from(Constant::U128(0xFFFF_FFFF_FFFF_FFFF_FFFF_FFFF_FFFF_FFFF))
                .transpile_to_string(),
            "340282366920938463463374607431768211455"
        );
    }

    #[test]
    fn transpile_json_agg() {
        assert_eq!(
            Expression::from(Function::JsonAgg(Box::new(param!(1)))).transpile_to_string(),
            "jsonb_agg(($1::text))"
        );
    }

    #[test]
    fn transpile_unnest_multiple() {
        assert_eq!(
            Expression::from(Function::Unnest(vec![param!(1), param!(2), param!(3),]))
                .transpile_to_string(),
            "UNNEST(($1::text), ($2::text), ($3::text))"
        );
    }

    #[test]
    fn transpile_field_access() {
        assert_eq!(
            param!(1, PostgresType::Continuation)
                .field_access(Identifier::from("filter"))
                .transpile_to_string(),
            r#"(($1::continuation))."filter""#
        );
    }

    #[test]
    fn transpile_is_not_false() {
        assert_eq!(
            param!(1, PostgresType::Bool)
                .is_not_false()
                .transpile_to_string(),
            "($1::bool) IS NOT FALSE"
        );
    }

    #[test]
    fn transpile_cast_types() {
        assert_eq!(
            param!(1, PostgresType::JsonB).transpile_to_string(),
            "($1::jsonb)"
        );
        assert_eq!(
            param!(1, PostgresType::Numeric).transpile_to_string(),
            "($1::numeric)"
        );
        assert_eq!(
            param!(1).cast(PostgresType::Int4).transpile_to_string(),
            "(($1::text)::int4)"
        );
        assert_eq!(
            param!(1, PostgresType::Int4)
                .cast(PostgresType::Int8)
                .transpile_to_string(),
            "(($1::int4)::int8)"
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
        assert_eq!(Expression::row([]).transpile_to_string(), "ROW()");
        assert_eq!(
            Expression::row([param!(1)]).transpile_to_string(),
            "ROW(($1::text))"
        );
        assert_eq!(
            Expression::row([param!(1), Expression::from(Constant::from(42_u32))])
                .transpile_to_string(),
            "ROW(($1::text), 42)"
        );
    }

    #[test]
    fn transpile_in_subquery() {
        let select = || {
            SelectStatement::from(
                SimpleSelect::builder()
                    .selects(vec![SelectExpression::new(param!(3))])
                    .build(),
            )
        };

        assert_eq!(
            param!(1).r#in(select()).transpile_to_string(),
            "($1::text) = ANY(SELECT ($3::text))"
        );
        assert_eq!(
            Expression::row([param!(1), param!(2)])
                .r#in(select())
                .transpile_to_string(),
            "ROW(($1::text), ($2::text)) = ANY(SELECT ($3::text))"
        );
    }

    #[test]
    fn transpile_quantified_all() {
        let quantified = |op, right: QuantifiedOperand| {
            Expression::new(ExpressionKind::Quantified(QuantifiedExpression::new(
                op,
                Quantifier::All,
                Box::new(param!(1, PostgresType::Int4)),
                right,
            )))
            .transpile_to_string()
        };
        let array = || param!(2, PostgresType::Array(Box::new(PostgresType::Int4)));
        let select = || {
            SelectStatement::from(
                SimpleSelect::builder()
                    .selects(vec![SelectExpression::new(array())])
                    .build(),
            )
        };

        assert_eq!(
            quantified(QuantifiedOperator::Less, array().into()),
            "($1::int4) < ALL(($2::int4[]))"
        );
        assert_eq!(
            quantified(QuantifiedOperator::NotEqual, select().into()),
            "($1::int4) != ALL(SELECT ($2::int4[]))"
        );
        assert_eq!(
            quantified(
                QuantifiedOperator::NotEqual,
                Expression::select(select()).into()
            ),
            "($1::int4) != ALL((SELECT ($2::int4[]))::anyarray)"
        );
    }

    #[test]
    fn transpile_in_scalar_subquery() {
        let array = || {
            Expression::select(SelectStatement::from(
                SimpleSelect::builder()
                    .selects(vec![SelectExpression::new(param!(
                        2,
                        PostgresType::Array(Box::new(PostgresType::Text))
                    ))])
                    .build(),
            ))
        };

        // `ANY((SELECT ...))` would read the subquery as the set of its rows.
        assert_eq!(
            param!(1).r#in(array()).transpile_to_string(),
            "($1::text) = ANY((SELECT ($2::text[]))::anyarray)"
        );
        assert_eq!(
            param!(1).r#in(array().grouped()).transpile_to_string(),
            "($1::text) = ANY((SELECT ($2::text[]))::anyarray)"
        );
    }

    #[test]
    fn transpile_row_comparison() {
        let row = || Expression::row([param!(1), Expression::from(Constant::Null)]);

        // two row constructors would compare field by field.
        assert_eq!(
            row().equal(row()).transpile_to_string(),
            "ROW(($1::text), NULL)::record = ROW(($1::text), NULL)"
        );
        assert_eq!(
            row().grouped().less(row().grouped()).transpile_to_string(),
            "(ROW(($1::text), NULL))::record < (ROW(($1::text), NULL))"
        );
        assert_eq!(
            row()
                .equal(param!(2, PostgresType::Continuation))
                .transpile_to_string(),
            "ROW(($1::text), NULL) = ($2::continuation)"
        );
    }

    #[test]
    fn transpile_row_null_test() {
        let row = || Expression::row([param!(1), Expression::from(Constant::Null)]);

        // `IS NULL` on a row tests its fields rather than the row.
        assert_eq!(
            row().is_null().transpile_to_string(),
            "ROW(($1::text), NULL) IS NOT DISTINCT FROM NULL"
        );
        assert_eq!(
            row().is_not_null().transpile_to_string(),
            "ROW(($1::text), NULL) IS DISTINCT FROM NULL"
        );
        assert_eq!(
            param!(1, PostgresType::Continuation)
                .is_null()
                .transpile_to_string(),
            "($1::continuation) IS NOT DISTINCT FROM NULL"
        );
        assert_eq!(
            param!(1).is_null().transpile_to_string(),
            "($1::text) IS NULL"
        );
        assert_eq!(
            param!(1).is_not_null().transpile_to_string(),
            "($1::text) IS NOT NULL"
        );
    }

    #[test]
    fn transpile_double_negation() {
        assert_eq!(
            param!(1, PostgresType::Bool)
                .not()
                .not()
                .transpile_to_string(),
            "($1::bool)"
        );
        // an untyped `NULL` on its own would no longer be a `bool`.
        assert_eq!(
            Expression::from(Constant::Null)
                .not()
                .not()
                .transpile_to_string(),
            "NOT(NOT(NULL))"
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
            r#""data_types_0_1_0"."schema"->>'$id' = ($1::text)"#,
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
            r#"("ontology_ids_0_1_0"."base_url" = ($1::text)) AND ("ontology_ids_0_1_0"."version" = ($2::float8))"#,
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
            r#""data_types_0_1_0"."schema"->>'$id' = ($1::text)"#,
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
            r#"(("ontology_ids_0_1_0"."base_url" = ($1::text)) OR ("ontology_ids_0_1_0"."version" = ($2::float8)))"#,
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
            r#"NOT("data_types_0_1_0"."schema"->>'$id' = ($1::text))"#,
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
            r#"starts_with("data_types_0_1_0"."schema"->>'title', ($1::text))"#,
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
            r#"right("data_types_0_1_0"."schema"->>'title', length(($1::text))) = ($1::text)"#,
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
            r#"strpos("data_types_0_1_0"."schema"->>'title', ($1::text)) > 0"#,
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
            r#"(($1::text) COLLATE "C")"#
        );
        assert_eq!(
            param!(1, PostgresType::Float8)
                .floor()
                .transpile_to_string(),
            "floor(($1::float8))"
        );
        assert_eq!(
            param!(1, PostgresType::Numeric)
                .trunc()
                .transpile_to_string(),
            "trunc(($1::numeric))"
        );
        assert_eq!(
            param!(1)
                .pg_input_is_valid(PostgresType::Uuid)
                .transpile_to_string(),
            "pg_input_is_valid(($1::text), 'uuid')"
        );
        assert_eq!(
            param!(1, PostgresType::JsonB)
                .json_typeof()
                .transpile_to_string(),
            "jsonb_typeof(($1::jsonb))"
        );
        assert_eq!(
            param!(1, PostgresType::JsonB)
                .json_extract_text()
                .transpile_to_string(),
            "((($1::jsonb)) #>> '{}'::text[])"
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
                .equal(Expression::from(Constant::Text(ALPHA))),
            param!(2, PostgresType::Float8)
                .floor()
                .equal(param!(3, PostgresType::Float8).trunc()),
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
            "((($11::text) COLLATE \"C\") = 'alpha'::text) AND (floor(($12::float8)) = \
             trunc(($13::float8))) AND (pg_input_is_valid(($14::text), 'numeric'))"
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

                if let ExpressionKind::Parameter(parameter) = &expression.kind {
                    let signed = i128::try_from(parameter.index.as_usize())
                        .expect("parameter index should fit into `i128`");

                    Ok(Expression::from(Constant::I128(-signed)))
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

        let source = Expression::new(ExpressionKind::ArraySlice {
            expr: Box::new(param!(1)),
            lower: Box::new(param!(2)),
            upper: Box::new(param!(3)),
        });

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

        let mut non_null = parameter.clone().grouped();
        non_null.info.nullability = ExpressionNullability::NonNull;
        assert_eq!(
            non_null.into_ungrouped().info.nullability,
            ExpressionNullability::NonNull
        );

        assert_eq!(
            Expression::from(Constant::Boolean(true))
                .grouped()
                .grouped()
                .as_constant(),
            Some(&Constant::Boolean(true))
        );
        assert_eq!(
            Expression::from(Constant::Boolean(false))
                .grouped()
                .as_constant(),
            Some(&Constant::Boolean(false))
        );
        assert_eq!(
            Expression::from(Constant::Boolean(true))
                .cast(PostgresType::Bool)
                .as_constant(),
            None
        );
        assert_eq!(parameter.as_constant(), None);

        assert!(Expression::from(Constant::Null).is_null_constant());
        assert!(
            Expression::from(Constant::Null)
                .grouped()
                .cast(PostgresType::Text)
                .grouped()
                .cast(PostgresType::Uuid)
                .grouped()
                .is_null_constant()
        );
        assert!(!Expression::from(Constant::JsonNull).is_null_constant());
        assert!(
            !Expression::from(Constant::JsonNull)
                .cast(PostgresType::JsonB)
                .is_null_constant()
        );
        assert!(!parameter.cast(PostgresType::Text).is_null_constant());
    }
}
