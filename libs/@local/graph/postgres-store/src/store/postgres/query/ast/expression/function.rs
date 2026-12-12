use core::fmt::{self, Write as _};

use hash_graph_store::filter::PathToken;

use crate::store::postgres::query::{Expression, OrderByClause, PostgresType, Transpile};

/// Postgres function volatility category.
///
/// Classifies whether a function's result can vary across calls with identical arguments.
///
/// See <https://www.postgresql.org/docs/current/xfunc-volatility.html>.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Volatility {
    /// Always returns the same result for the same arguments.
    Immutable,
    /// Returns the same result for the same arguments within a single statement.
    Stable,
    /// May return a different result on every call, even within one statement.
    Volatile,
}

/// Postgres function kind classifying input scope and output cardinality.
///
/// Mirrors `pg_proc.prokind` and `pg_proc.proretset`.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum FunctionKind {
    /// Returns one value per input row.
    Scalar,
    /// Combines a group of rows into one value.
    Aggregate,
    /// Computes one value per row over its window frame.
    Window,
    /// Returns zero or more rows per call.
    SetReturning,
}

/// Built-in or extension SQL function call.
#[derive(Debug, Clone, PartialEq)]
pub enum Function {
    Min(Box<Expression>),
    Max(Box<Expression>),
    JsonAgg(Box<Expression>),
    JsonExtractText(Box<Expression>),
    JsonExtractAsText(Box<Expression>, PathToken<'static>),
    /// Extracts a JSON field or array element, keeping the `jsonb` type.
    ///
    /// Transpiles to `<expr>->'field'` or `<expr>->index`. The text-returning counterpart is
    /// [`Self::JsonExtractAsText`].
    JsonExtract(Box<Expression>, PathToken<'static>),
    JsonExtractPath(Vec<Expression>),
    /// Replaces a JSON value at a `text[]` path, creating the final entry if absent.
    ///
    /// Transpiles to `jsonb_set(<target>, <path>, <value>)`. Earlier path steps must exist.
    JsonSet {
        target: Box<Expression>,
        path: Box<Expression>,
        value: Box<Expression>,
    },
    JsonContains(Box<Expression>, Box<Expression>),
    /// The type of a `jsonb` value, as text.
    ///
    /// Transpiles to `jsonb_typeof(<expr>)`, one of `object`, `array`, `string`, `number`,
    /// `boolean`, and `null`.
    JsonTypeof(Box<Expression>),
    JsonScalar(Box<Expression>),
    JsonBuildArray(Vec<Expression>),
    JsonBuildObject(Vec<(Expression, Expression)>),
    JsonPathQueryFirst(Box<Expression>, Box<Expression>),
    /// Every match of a JSON path inside a `jsonb` value, as a `jsonb` array.
    ///
    /// Transpiles to `jsonb_path_query_array(<target>, <path>)`.
    JsonPathQueryArray(Box<Expression>, Box<Expression>),
    /// Creates an array literal with explicit type cast.
    ///
    /// Transpiles to `ARRAY[{elements}]::{type}[]` in PostgreSQL.
    ArrayLiteral {
        elements: Vec<Expression>,
        element_type: PostgresType,
    },
    /// Converts any SQL value to jsonb.
    ///
    /// Transpiles to `to_jsonb(<expr>)` in PostgreSQL. Passes `jsonb` values through unchanged and
    /// wraps `text`, `uuid`, integer, `boolean`, and other scalars as `jsonb` scalars.
    ToJson(Box<Expression>),
    /// Returns the first non-NULL argument.
    ///
    /// Transpiles to `COALESCE(expr, fallback)`.
    Coalesce(Box<Expression>, Box<Expression>),
    Lower(Box<Expression>),
    Upper(Box<Expression>),
    LowerInc(Box<Expression>),
    UpperInc(Box<Expression>),
    LowerInf(Box<Expression>),
    UpperInf(Box<Expression>),
    /// Extracts the epoch as milliseconds since Unix epoch from a timestamp expression.
    ///
    /// Transpiles to `(extract(epoch from <expr>) * 1000)::int8` in PostgreSQL.
    ExtractEpochMs(Box<Expression>),
    /// Reduces a vector to one bit per dimension, set when the component is positive.
    ///
    /// Transpiles to `binary_quantize(<expr>)` in PostgreSQL. The result is comparable with
    /// [`BinaryOperator::HammingDistance`] against a `bit` column of the same width.
    ///
    /// [`BinaryOperator::HammingDistance`]: super::BinaryOperator::HammingDistance
    BinaryQuantize(Box<Expression>),
    Unnest(Vec<Expression>),
    /// Returns all subscript positions where the array element equals the given value.
    ///
    /// Transpiles to `array_positions(<array>, <value>)` in PostgreSQL.
    /// Returns an integer array (e.g. `{1,3}`) or an empty array if no match.
    ArrayPositions(Box<Expression>, Box<Expression>),
    /// The `row_number` window function: the 1-based position of the row within its window.
    ///
    /// Transpiles to `row_number()`. Wrap the resulting expression in [`ExpressionKind::Window`] to
    /// supply the `OVER (...)` clause the function requires.
    ///
    /// [`ExpressionKind::Window`]: crate::store::postgres::query::ExpressionKind::Window
    RowNumber,
    /// Aggregates the expression's values into an array.
    ///
    /// Transpiles to `array_agg(<expr>)`, or `array_agg(<expr> ORDER BY ...)` when an ordering
    /// is present. The ordering fixes the array's element order, which is otherwise
    /// unspecified.
    ArrayAgg {
        expression: Box<Expression>,
        order_by: Option<OrderByClause>,
    },
    /// Aggregates key-value pairs into one `jsonb` object.
    ///
    /// Transpiles to `jsonb_object_agg(<key>, <value>)`. Aggregating zero rows returns SQL `NULL`.
    /// Restrict the input rows in the enclosing `WHERE` clause when needed.
    JsonObjectAgg {
        key: Box<Expression>,
        value: Box<Expression>,
    },
    /// Expands a `jsonb` array into one row per element.
    ///
    /// Transpiles to `jsonb_array_elements(<expr>)`, a set-returning function that belongs in a
    /// FROM item.
    JsonArrayElements(Box<Expression>),
    /// Expands a `jsonb` array into one row per element, each element as text.
    ///
    /// Transpiles to `jsonb_array_elements_text(<expr>)`, a set-returning function that belongs
    /// in a FROM item.
    JsonArrayElementsText(Box<Expression>),
    /// Counts rows or non-NULL values.
    ///
    /// Transpiles to `count(*)` when the argument is `None` and `count(<expr>)` otherwise.
    Count(Option<Box<Expression>>),
    /// The natural logarithm.
    ///
    /// Transpiles to `ln(<expr>)`.
    Ln(Box<Expression>),
    /// The greatest integer not exceeding a numeric or floating-point value.
    ///
    /// Transpiles to `floor(<expr>)`.
    Floor(Box<Expression>),
    /// Truncates a floating-point or `numeric` value toward zero.
    ///
    /// Transpiles to `trunc(<expr>)`.
    Trunc(Box<Expression>),
    /// Tests whether a text value parses as the given PostgreSQL type.
    ///
    /// Transpiles to `pg_input_is_valid(<expr>, '<type>')`.
    PgInputIsValid(Box<Expression>, PostgresType),
    /// The MD5 hash of a text value, as a hex string.
    ///
    /// Transpiles to `md5(<expr>)`.
    Md5(Box<Expression>),
    /// Trims whitespace from both ends of a text value.
    ///
    /// Transpiles to `btrim(<expr>)`.
    Btrim(Box<Expression>),
    /// The character count of a text value.
    ///
    /// Transpiles to `char_length(<expr>)`.
    CharLength(Box<Expression>),
    /// Concatenates values with a separator, skipping NULLs.
    ///
    /// Transpiles to `concat_ws(<separator>, <expr>, ...)`.
    ConcatWs {
        separator: Box<Expression>,
        expressions: Vec<Expression>,
    },
    /// The substring starting at a 1-based character position.
    ///
    /// Transpiles to `substring(<string> FROM <start>)`.
    Substring {
        string: Box<Expression>,
        start: Box<Expression>,
    },
    /// Splits a text value at each occurrence of a delimiter.
    ///
    /// Transpiles to `string_to_array(<string>, <delimiter>)`, a `text[]`.
    StringToArray(Box<Expression>, Box<Expression>),
    /// Replaces every match of a POSIX regular expression.
    ///
    /// Transpiles to `regexp_replace(<string>, <pattern>, <replacement>)`.
    RegexpReplace {
        string: Box<Expression>,
        pattern: Box<Expression>,
        replacement: Box<Expression>,
    },
    /// Expands a `jsonb` object into one row per key-value pair.
    ///
    /// Transpiles to `jsonb_each(<expr>)`, a set-returning function that belongs in a FROM item.
    JsonEach(Box<Expression>),
    /// `pgvector`: rescales a vector to unit l2 norm.
    ///
    /// Transpiles to `l2_normalize(<expr>)`.
    L2Normalize(Box<Expression>),
    /// `pgvector`: extracts `count` components of `vector`, starting at the 1-based `start`.
    ///
    /// Transpiles to `subvector(<expr>, <start>, <count>)`.
    Subvector {
        vector: Box<Expression>,
        start: usize,
        count: usize,
    },
    Now,
}

impl Function {
    /// Postgres [`FunctionKind`] classifying this call's input scope and cardinality.
    #[must_use]
    pub const fn kind(&self) -> FunctionKind {
        match self {
            Self::Min(_)
            | Self::Max(_)
            | Self::Count(_)
            | Self::JsonAgg(_)
            | Self::ArrayAgg { .. }
            | Self::JsonObjectAgg { .. } => FunctionKind::Aggregate,

            Self::RowNumber => FunctionKind::Window,

            Self::Unnest(_)
            | Self::JsonArrayElements(_)
            | Self::JsonArrayElementsText(_)
            | Self::JsonEach(_) => FunctionKind::SetReturning,

            Self::JsonExtractText(_)
            | Self::JsonExtractAsText(..)
            | Self::JsonExtract(..)
            | Self::JsonExtractPath(_)
            | Self::JsonSet { .. }
            | Self::JsonContains(..)
            | Self::JsonTypeof(_)
            | Self::JsonScalar(_)
            | Self::JsonBuildArray(_)
            | Self::JsonBuildObject(_)
            | Self::JsonPathQueryFirst(..)
            | Self::JsonPathQueryArray(..)
            | Self::ArrayLiteral { .. }
            | Self::ToJson(_)
            | Self::Coalesce(..)
            | Self::Lower(_)
            | Self::Upper(_)
            | Self::LowerInc(_)
            | Self::UpperInc(_)
            | Self::LowerInf(_)
            | Self::UpperInf(_)
            | Self::ExtractEpochMs(_)
            | Self::BinaryQuantize(_)
            | Self::ArrayPositions(..)
            | Self::Ln(_)
            | Self::Floor(_)
            | Self::Trunc(_)
            | Self::PgInputIsValid(..)
            | Self::Md5(_)
            | Self::Btrim(_)
            | Self::CharLength(_)
            | Self::ConcatWs { .. }
            | Self::Substring { .. }
            | Self::StringToArray(..)
            | Self::RegexpReplace { .. }
            | Self::L2Normalize(_)
            | Self::Subvector { .. }
            | Self::Now => FunctionKind::Scalar,
        }
    }

    /// Postgres [`Volatility`] category for this call.
    ///
    /// Matches `pg_proc.provolatile` for built-in functions.
    #[must_use]
    #[expect(
        clippy::match_same_arms,
        reason = "the arms with a comment state the grounds of their own answer"
    )]
    pub const fn volatility(&self) -> Volatility {
        match self {
            Self::Min(_)
            | Self::Max(_)
            | Self::JsonExtractText(_)
            | Self::JsonExtractAsText(..)
            | Self::JsonExtract(..)
            | Self::JsonExtractPath(_)
            | Self::JsonSet { .. }
            | Self::JsonContains(..)
            | Self::JsonTypeof(_)
            | Self::JsonPathQueryFirst(..)
            | Self::JsonPathQueryArray(..)
            | Self::Lower(_)
            | Self::Upper(_)
            | Self::LowerInc(_)
            | Self::UpperInc(_)
            | Self::LowerInf(_)
            | Self::UpperInf(_)
            | Self::BinaryQuantize(_)
            | Self::Unnest(_)
            | Self::ArrayPositions(..)
            | Self::RowNumber
            | Self::ArrayAgg { .. }
            | Self::JsonObjectAgg { .. }
            | Self::JsonArrayElements(_)
            | Self::JsonArrayElementsText(_)
            | Self::Count(_)
            | Self::Ln(_)
            | Self::Floor(_)
            | Self::Trunc(_)
            | Self::Md5(_)
            | Self::Btrim(_)
            | Self::CharLength(_)
            | Self::Substring { .. }
            | Self::StringToArray(..)
            | Self::RegexpReplace { .. }
            | Self::JsonEach(_)
            | Self::L2Normalize(_)
            | Self::Subvector { .. } => Volatility::Immutable,

            // `ARRAY[...]` and `COALESCE` are SQL syntax rather than function calls.
            Self::ArrayLiteral { .. } | Self::Coalesce(..) => Volatility::Immutable,

            Self::JsonAgg(_)
            | Self::JsonBuildArray(_)
            | Self::JsonBuildObject(_)
            | Self::ToJson(_)
            | Self::PgInputIsValid(..)
            | Self::ConcatWs { .. }
            | Self::Now => Volatility::Stable,

            // `extract` is `STABLE` for a `timestamptz`.
            Self::ExtractEpochMs(_) => Volatility::Stable,

            // `json_scalar` is syntax without a `pg_proc` entry. Postgres accepts it as an index
            // condition, which rules out `VOLATILE`.
            Self::JsonScalar(_) => Volatility::Stable,
        }
    }
}

impl Transpile for Function {
    #[expect(
        clippy::too_many_lines,
        reason = "Match-based transpile implementation"
    )]
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::Min(expression) => {
                fmt.write_str("MIN(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Max(expression) => {
                fmt.write_str("MAX(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonAgg(expression) => {
                fmt.write_str("jsonb_agg(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonScalar(expression) => {
                fmt.write_str("json_scalar(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonExtractPath(paths) => {
                fmt.write_str("jsonb_extract_path(")?;
                for (i, expression) in paths.iter().enumerate() {
                    if i > 0 {
                        fmt.write_str(", ")?;
                    }
                    expression.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            Self::JsonExtractText(expression) => {
                fmt.write_str("((")?;
                expression.transpile(fmt)?;
                fmt.write_str(") #>> '{}'::text[])")
            }
            Self::JsonExtractAsText(expression, key) => {
                expression.transpile(fmt)?;
                match key {
                    PathToken::Field(field) => write!(fmt, "->>'{field}'"),
                    PathToken::Index(index) => write!(fmt, "->>{index}"),
                }
            }
            Self::JsonExtract(expression, key) => {
                expression.transpile(fmt)?;
                match key {
                    PathToken::Field(field) => write!(fmt, "->'{field}'"),
                    PathToken::Index(index) => write!(fmt, "->{index}"),
                }
            }
            Self::JsonSet {
                target,
                path,
                value,
            } => {
                fmt.write_str("jsonb_set(")?;
                target.transpile(fmt)?;
                fmt.write_str(", ")?;
                path.transpile(fmt)?;
                fmt.write_str(", ")?;
                value.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonContains(json, value) => {
                fmt.write_str("jsonb_contains(")?;
                json.transpile(fmt)?;
                fmt.write_str(", ")?;
                value.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonTypeof(expression) => {
                fmt.write_str("jsonb_typeof(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonBuildArray(expressions) => {
                fmt.write_str("jsonb_build_array(")?;
                for (i, expression) in expressions.iter().enumerate() {
                    if i > 0 {
                        fmt.write_str(", ")?;
                    }
                    expression.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            Self::JsonBuildObject(pairs) => {
                fmt.write_str("jsonb_build_object(")?;
                for (i, (key, value)) in pairs.iter().enumerate() {
                    if i > 0 {
                        fmt.write_str(", ")?;
                    }
                    key.transpile(fmt)?;
                    fmt.write_str(", ")?;
                    value.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            Self::Now => fmt.write_str("now()"),
            Self::ToJson(expression) => {
                fmt.write_str("to_jsonb(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Coalesce(expression, fallback) => {
                fmt.write_str("COALESCE(")?;
                expression.transpile(fmt)?;
                fmt.write_str(", ")?;
                fallback.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Lower(expression) => {
                fmt.write_str("lower(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Upper(expression) => {
                fmt.write_str("upper(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::LowerInc(expression) => {
                fmt.write_str("lower_inc(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::UpperInc(expression) => {
                fmt.write_str("upper_inc(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::LowerInf(expression) => {
                fmt.write_str("lower_inf(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::UpperInf(expression) => {
                fmt.write_str("upper_inf(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::ExtractEpochMs(expression) => {
                fmt.write_str("(extract(epoch from ")?;
                expression.transpile(fmt)?;
                fmt.write_str(") * 1000)::int8")
            }
            Self::BinaryQuantize(expression) => {
                fmt.write_str("binary_quantize(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Unnest(expression) => {
                fmt.write_str("UNNEST(")?;

                for (index, element) in expression.iter().enumerate() {
                    if index > 0 {
                        fmt.write_str(", ")?;
                    }

                    element.transpile(fmt)?;
                }

                fmt.write_char(')')
            }
            Self::RowNumber => fmt.write_str("row_number()"),
            Self::ArrayAgg {
                expression,
                order_by,
            } => {
                fmt.write_str("array_agg(")?;
                expression.transpile(fmt)?;
                if let Some(order_by) = order_by {
                    fmt.write_char(' ')?;
                    order_by.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            Self::JsonArrayElements(expression) => {
                fmt.write_str("jsonb_array_elements(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonArrayElementsText(expression) => {
                fmt.write_str("jsonb_array_elements_text(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Count(None) => fmt.write_str("count(*)"),
            Self::Count(Some(expression)) => {
                fmt.write_str("count(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Ln(expression) => {
                fmt.write_str("ln(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Floor(expression) => {
                fmt.write_str("floor(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Trunc(expression) => {
                fmt.write_str("trunc(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::PgInputIsValid(expression, target_type) => {
                fmt.write_str("pg_input_is_valid(")?;
                expression.transpile(fmt)?;
                fmt.write_str(", '")?;
                target_type.transpile(fmt)?;
                fmt.write_str("')")
            }
            Self::Md5(expression) => {
                fmt.write_str("md5(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Btrim(expression) => {
                fmt.write_str("btrim(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::CharLength(expression) => {
                fmt.write_str("char_length(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::ConcatWs {
                separator,
                expressions,
            } => {
                fmt.write_str("concat_ws(")?;
                separator.transpile(fmt)?;
                for expression in expressions {
                    fmt.write_str(", ")?;
                    expression.transpile(fmt)?;
                }
                fmt.write_char(')')
            }
            Self::Substring { string, start } => {
                fmt.write_str("substring(")?;
                string.transpile(fmt)?;
                fmt.write_str(" FROM ")?;
                start.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::StringToArray(string, delimiter) => {
                fmt.write_str("string_to_array(")?;
                string.transpile(fmt)?;
                fmt.write_str(", ")?;
                delimiter.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::RegexpReplace {
                string,
                pattern,
                replacement,
            } => {
                fmt.write_str("regexp_replace(")?;
                string.transpile(fmt)?;
                fmt.write_str(", ")?;
                pattern.transpile(fmt)?;
                fmt.write_str(", ")?;
                replacement.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonEach(expression) => {
                fmt.write_str("jsonb_each(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::L2Normalize(expression) => {
                fmt.write_str("l2_normalize(")?;
                expression.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::Subvector {
                vector,
                start,
                count,
            } => {
                fmt.write_str("subvector(")?;
                vector.transpile(fmt)?;
                write!(fmt, ", {start}, {count})")
            }
            Self::ArrayPositions(array, value) => {
                fmt.write_str("array_positions(")?;
                array.transpile(fmt)?;
                fmt.write_str(", ")?;
                value.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonPathQueryFirst(target, path) => {
                fmt.write_str("jsonb_path_query_first(")?;
                target.transpile(fmt)?;
                fmt.write_str(", ")?;
                path.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonPathQueryArray(target, path) => {
                fmt.write_str("jsonb_path_query_array(")?;
                target.transpile(fmt)?;
                fmt.write_str(", ")?;
                path.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::JsonObjectAgg { key, value } => {
                fmt.write_str("jsonb_object_agg(")?;
                key.transpile(fmt)?;
                fmt.write_str(", ")?;
                value.transpile(fmt)?;
                fmt.write_char(')')
            }
            Self::ArrayLiteral {
                elements,
                element_type,
            } => {
                fmt.write_str("ARRAY[")?;
                for (i, element) in elements.iter().enumerate() {
                    if i > 0 {
                        fmt.write_str(", ")?;
                    }
                    element.transpile(fmt)?;
                }
                fmt.write_str("]::")?;
                element_type.transpile(fmt)?;
                fmt.write_str("[]")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use core::{num::NonZero, ops::ControlFlow};

    use super::Function;
    use crate::store::postgres::query::{
        Expression, ExpressionKind, ExpressionNullability, Fold, ParameterIndex, PostgresType,
        Transpile as _,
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

    #[test]
    fn json_set_parameters() {
        let mut expression = Expression::from(Function::JsonSet {
            target: Box::new(param!(1)),
            path: Box::new(param!(2)),
            value: Box::new(param!(3)),
        });
        let mut parameters = Vec::new();
        let visited: ControlFlow<()> = expression.visit(&mut |child| {
            if let ExpressionKind::Parameter(parameter) = &child.kind {
                parameters.push(parameter.index.as_usize());
            }

            ControlFlow::Continue(())
        });
        assert_eq!(visited, ControlFlow::Continue(()));
        assert_eq!(parameters, [1, 2, 3]);

        let rewritten: ControlFlow<()> = expression.visit_mut(&mut |child| {
            if let ExpressionKind::Parameter(parameter) = &mut child.kind {
                parameter.index.increment_by(3);
            }

            ControlFlow::Continue(())
        });
        assert_eq!(rewritten, ControlFlow::Continue(()));
        assert_eq!(
            expression.transpile_to_string(),
            "jsonb_set(($4::text), ($5::text), ($6::text))"
        );
    }

    #[test]
    fn numeric_and_validation_parameters() {
        struct IncrementParameters;

        impl Fold for IncrementParameters {
            type Output<T> = Result<T, !>;
            type Residual = Result<!, !>;

            fn fold_parameter(&mut self, index: ParameterIndex) -> Result<ParameterIndex, !> {
                Ok(index.plus(1))
            }
        }

        let expression = Expression::all(vec![
            param!(1, PostgresType::Float8)
                .floor()
                .equal(param!(2, PostgresType::Float8).trunc()),
            param!(3).pg_input_is_valid(PostgresType::Float8),
        ]);

        let mut parameters = Vec::new();
        let visited: ControlFlow<()> = expression.visit(&mut |child| {
            if let ExpressionKind::Parameter(parameter) = &child.kind {
                parameters.push(parameter.index.as_usize());
            }

            ControlFlow::Continue(())
        });
        assert_eq!(visited, ControlFlow::Continue(()));
        assert_eq!(parameters, [1, 2, 3]);

        let folded = expression.fold(&mut IncrementParameters);
        assert_eq!(
            folded.transpile_to_string(),
            "(floor(($2::float8)) = trunc(($3::float8))) AND (pg_input_is_valid(($4::text), \
             'float8'))"
        );
    }
}
