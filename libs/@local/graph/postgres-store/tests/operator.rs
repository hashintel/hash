//! Verifies `operator.bin` against operator resolution in a live Postgres instance.
//!
//! Compares the embedded [`Operator`] table against the functions, argument coercions, and result
//! types Postgres resolves across every ([`OperatorName`], `left`, `right`) triple. Run with
//! `BLESS=1` to overwrite `operator.bin` with the freshly derived table.
#![expect(
    unreachable_pub,
    reason = "the shared test helper is included via `#[path]` and used by multiple test crates"
)]

use core::{fmt, iter};
use std::{collections::HashMap, fs};

use futures::{StreamExt as _, stream};
use hash_graph_postgres_store::store::{
    AsClient as _,
    postgres::query::{
        CatalogType, ExpressionVolatility, Operator, OperatorName, ScalarType, Transpile as _,
    },
};
use tokio_postgres::{Client, error::SqlState};

#[path = "common/mod.rs"]
mod common;

const PATH: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/src/store/postgres/query/operator.bin"
);

// Postgres caps a view at 1600 columns (`MaxHeapAttributeNumber`).
const VIEW_COLUMNS: usize = 1024;

type Operand = Option<CatalogType>;

/// Yields `None` (untyped) followed by every `(scalar, scalar[])` [`CatalogType`] in code order.
fn operands() -> impl Iterator<Item = Operand> + Clone {
    let typed = ScalarType::ALL
        .into_iter()
        .flat_map(|scalar| [false, true].map(|array| Some(CatalogType { scalar, array })));

    iter::once(None).chain(typed)
}

fn operand_name(operand: Operand) -> String {
    operand.map_or_else(
        || "unknown".to_owned(),
        |r#type| r#type.transpile_to_string(),
    )
}

#[derive(Debug, PartialEq, Eq)]
struct Row {
    name: OperatorName,
    left: Operand,
    right: Operand,
    function: String,
    result: CatalogType,
    arguments: [CatalogType; 2],
    volatility: ExpressionVolatility,
}

impl Row {
    fn resolve(name: OperatorName, left: Operand, right: Operand) -> Option<Self> {
        let operator = Operator::resolve(name, left, right)?;

        Some(Self {
            name: operator.name,
            left: operator.left,
            right: operator.right,
            function: operator.function.to_owned(),
            result: operator.result,
            arguments: [operator.left_argument, operator.right_argument],
            volatility: operator.volatility,
        })
    }
}

impl fmt::Display for Row {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        let [left_argument, right_argument] = self.arguments;

        write!(
            fmt,
            "{} {} {}: {}({}, {}) -> {}, {}",
            operand_name(self.left),
            self.name.as_str(),
            operand_name(self.right),
            self.function,
            left_argument.display(),
            right_argument.display(),
            self.result.display(),
            match self.volatility {
                ExpressionVolatility::Immutable => "immutable",
                ExpressionVolatility::Stable => "stable",
                ExpressionVolatility::Volatile => "volatile",
            },
        )
    }
}

fn type_code(CatalogType { scalar, array }: CatalogType) -> u8 {
    2 * scalar as u8 + u8::from(array)
}

fn operand_code(operand: Operand) -> u8 {
    operand.map_or(0, |r#type| 1 + type_code(r#type))
}

const fn volatility_code(volatility: ExpressionVolatility) -> u8 {
    match volatility {
        ExpressionVolatility::Immutable => 0,
        ExpressionVolatility::Stable => 1,
        ExpressionVolatility::Volatile => 2,
    }
}

fn push_names<'name>(table: &mut Vec<u8>, names: impl ExactSizeIterator<Item = &'name str>) {
    let len = |len: usize| u8::try_from(len).expect("a length should fit one byte");

    table.push(len(names.len()));
    for name in names {
        table.push(len(name.len()));
        table.extend_from_slice(name.as_bytes());
    }
}

/// Serializes `rows` into the `operator.bin` binary format.
fn encode(rows: &[Row]) -> Vec<u8> {
    let mut functions: Vec<_> = rows.iter().map(|row| &*row.function).collect();
    functions.sort_unstable();
    functions.dedup();

    let mut table = Vec::new();
    push_names(
        &mut table,
        OperatorName::ALL.into_iter().map(OperatorName::as_str),
    );
    push_names(
        &mut table,
        ScalarType::ALL.into_iter().map(ScalarType::name),
    );
    push_names(&mut table, functions.iter().copied());

    for row in rows {
        let function = functions
            .binary_search(&&*row.function)
            .expect("the list should hold the function of every row");
        let [left_argument, right_argument] = row.arguments;

        table.extend([
            row.name as u8,
            operand_code(row.left),
            operand_code(row.right),
            u8::try_from(function).expect("the index of a function should fit one byte"),
            type_code(row.result),
            type_code(left_argument),
            type_code(right_argument),
            volatility_code(row.volatility),
        ]);
    }

    table
}

/// Builds a single-row `FROM` subquery with one typed `NULL` column per [`CatalogType`].
///
/// ```sql
/// (SELECT NULL::bool AS "bool", NULL::bool[] AS "bool[]", ...) AS source
/// ```
fn source() -> String {
    let columns: Vec<_> = operands()
        .flatten()
        .map(|r#type| format!(r#"NULL::{0} AS "{0}""#, r#type.display()))
        .collect();

    format!("(SELECT {}) AS source", columns.join(", "))
}

/// Formats a SQL operator expression over columns of [`source`].
///
/// ```sql
/// "numeric" = "float8"
/// "jsonb" -> NULL
/// ```
fn expression(name: OperatorName, left: Operand, right: Operand) -> String {
    // bare `NULL` has Postgres type `unknown`, resolving the same way as an uncast string literal
    // or parameter (`$1`).
    let [left, right] = [left, right].map(|operand| {
        operand.map_or_else(
            || "NULL".to_owned(),
            |r#type| format!(r#""{}""#, r#type.display()),
        )
    });

    format!("{left} {} {right}", name.as_str())
}

/// Checks via `PREPARE` whether Postgres accepts `SELECT <expression> FROM <source>`.
async fn accepts(client: &Client, source: &str, expression: &str) -> bool {
    let Err(error) = client
        .prepare(&format!("SELECT {expression} FROM {source}"))
        .await
    else {
        return true;
    };

    // any other SQLSTATE indicates a malformed probe query rather than a rejected operator.
    let refusals = [
        // operator does not exist
        SqlState::UNDEFINED_FUNCTION,
        // operator is not unique
        SqlState::AMBIGUOUS_FUNCTION,
    ];
    assert!(
        error.code().is_some_and(|code| refusals.contains(code)),
        "`{expression}`: {error:?}"
    );

    false
}

/// Node tree parsed from Postgres's `pg_node_tree` text format.
#[derive(Debug)]
enum Value<'tree> {
    Atom(&'tree str),
    List(Vec<Self>),
    Node {
        tag: &'tree str,
        fields: Vec<(&'tree str, Vec<Self>)>,
    },
}

impl<'tree> Value<'tree> {
    fn token(rest: &mut &'tree str) -> &'tree str {
        let text = rest.trim_start();
        let mut escaped = false;

        // tokens stop at unescaped whitespace or an unescaped `{}()` delimiter.
        // - https://github.com/postgres/postgres/blob/master/src/backend/nodes/read.c
        let end = text
            .char_indices()
            .find_map(|(index, char)| {
                if escaped {
                    escaped = false;
                    return None;
                }

                match char {
                    '\\' => {
                        escaped = true;
                        None
                    }
                    '{' | '}' | '(' | ')' => Some(index.max(1)),
                    _ => char.is_whitespace().then_some(index),
                }
            })
            .unwrap_or(text.len());

        let (token, tail) = text.split_at(end);
        assert!(!token.is_empty(), "the parse tree ends inside a value");
        *rest = tail;

        token
    }

    fn parse(rest: &mut &'tree str) -> Self {
        match Self::token(rest) {
            "(" => {
                let mut items = Vec::new();
                while !rest.trim_start().starts_with(')') {
                    items.push(Self::parse(rest));
                }
                Self::token(rest);

                Self::List(items)
            }
            "{" => {
                let tag = Self::token(rest);
                let mut fields: Vec<(&str, Vec<Self>)> = Vec::new();

                loop {
                    let text = rest.trim_start();
                    if text.starts_with('}') {
                        Self::token(rest);
                        break;
                    }

                    if text.starts_with(':') {
                        fields.push((Self::token(rest).trim_start_matches(':'), Vec::new()));
                    } else {
                        let value = Self::parse(rest);
                        fields
                            .last_mut()
                            .unwrap_or_else(|| panic!("`{tag}` has a value before a field"))
                            .1
                            .push(value);
                    }
                }

                Self::Node { tag, fields }
            }
            atom => Self::Atom(atom),
        }
    }

    fn tag(&self) -> &'tree str {
        match self {
            Self::Node { tag, .. } => tag,
            Self::Atom(_) | Self::List(_) => panic!("{self:?} is not a node"),
        }
    }

    fn field(&self, name: &str) -> &Self {
        let Self::Node { tag, fields } = self else {
            panic!("{self:?} is not a node")
        };

        match fields.iter().find(|(field, _)| *field == name) {
            Some((_, values)) if let [value] = &**values => value,
            _ => panic!("`{tag}` has no single value for `{name}`"),
        }
    }

    fn items(&self) -> &[Self] {
        match self {
            Self::List(items) => items,
            Self::Atom(_) | Self::Node { .. } => panic!("{self:?} is not a list"),
        }
    }

    fn oid(&self) -> u32 {
        match self {
            Self::Atom(atom) => atom.parse().expect("an oid is an integer"),
            Self::List(_) | Self::Node { .. } => panic!("{self:?} is not an oid"),
        }
    }

    /// Extracts the post-coercion type OID from a resolved operand node.
    fn argument_type(&self) -> u32 {
        let field = match self.tag() {
            "VAR" => "vartype",
            "CONST" => "consttype",
            "FUNCEXPR" => "funcresulttype",
            "RELABELTYPE" | "COERCEVIAIO" | "ARRAYCOERCEEXPR" => "resulttype",
            tag => panic!("`{tag}` is not an operand"),
        };

        self.field(field).oid()
    }
}

/// Catalog OIDs extracted from a resolved `OPEXPR` node.
struct Resolved {
    function: u32,
    result: u32,
    arguments: [u32; 2],
}

/// Extracts resolved operator OIDs for `expressions` from a temporary view's `pg_rewrite` rule.
///
/// ```sql
/// BEGIN;
/// CREATE TEMPORARY VIEW operators AS
///   SELECT (<expr_0>) IS NULL AS column_0, ... FROM <source>;
/// SELECT ev_action::text FROM pg_rewrite WHERE ev_class = 'operators'::regclass;
/// ROLLBACK;
/// ```
async fn resolve(client: &Client, source: &str, expressions: &[String]) -> Vec<Resolved> {
    let columns: Vec<_> = expressions
        .iter()
        .enumerate()
        // wrap in `IS NULL` to give every view column type `bool` (Postgres rejects view columns of
        // pseudo-types such as `record[]`, returned by `record || record[]`).
        .map(|(index, expression)| format!("({expression}) IS NULL AS column_{index}"))
        .collect();

    // `pg_rewrite.ev_action` stores the analyzed query tree with `opfuncid`, `opresulttype`, and
    // implicit argument coercions resolved. `ROLLBACK` discards the temporary view.
    client
        .batch_execute(&format!(
            "BEGIN; CREATE TEMPORARY VIEW operators AS SELECT {} FROM {source}",
            columns.join(", ")
        ))
        .await
        .expect("the database should accept every prepared expression in a view");
    let row = client
        .query_one(
            "SELECT ev_action::text FROM pg_rewrite WHERE ev_class = 'operators'::regclass",
            &[],
        )
        .await
        .expect("the view should have a rewrite rule");
    client
        .batch_execute("ROLLBACK")
        .await
        .expect("the transaction should roll back");

    let mut tree: &str = row.get(0);
    let tree = Value::parse(&mut tree);
    let [query] = tree.items() else {
        panic!("the rewrite rule of a view has one query")
    };

    let resolved: Vec<_> = query
        .field("targetList")
        .items()
        .iter()
        .map(|entry| {
            let expression = entry.field("expr").field("arg");
            let result = match expression.tag() {
                "OPEXPR" => expression.field("opresulttype").oid(),
                tag => panic!("`{tag}` is not an operator"),
            };
            let [left, right] = expression.field("args").items() else {
                panic!("a binary operator has two operands")
            };

            Resolved {
                function: expression.field("opfuncid").oid(),
                result,
                arguments: [left.argument_type(), right.argument_type()],
            }
        })
        .collect();
    assert_eq!(resolved.len(), expressions.len());

    resolved
}

async fn type_names(client: &Client, oids: &[u32]) -> HashMap<u32, CatalogType> {
    // when `candidate` is an array type, `element.typarray = candidate.oid` recovers its element
    // type.
    let rows = client
        .query(
            "SELECT candidate.oid, coalesce(element.typname, candidate.typname), element.oid IS \
             NOT NULL
             FROM pg_type AS candidate
             LEFT JOIN pg_type AS element ON element.typarray = candidate.oid
             WHERE candidate.oid = ANY($1)",
            &[&oids],
        )
        .await
        .expect("the type lookup should succeed");

    rows.into_iter()
        .map(|row| {
            let name: &str = row.get(1);
            let scalar = ScalarType::ALL
                .into_iter()
                .find(|scalar| scalar.name() == name)
                .unwrap_or_else(|| panic!("`{name}` is not a `ScalarType`"));

            (
                row.get(0),
                CatalogType {
                    scalar,
                    array: row.get(2),
                },
            )
        })
        .collect()
}

async fn functions(client: &Client, oids: &[u32]) -> HashMap<u32, (String, ExpressionVolatility)> {
    let rows = client
        .query(
            "SELECT oid, proname::text, provolatile::text FROM pg_proc WHERE oid = ANY($1)",
            &[&oids],
        )
        .await
        .expect("the function lookup should succeed");

    rows.into_iter()
        .map(|row| {
            let volatility = match row.get(2) {
                "i" => ExpressionVolatility::Immutable,
                "s" => ExpressionVolatility::Stable,
                "v" => ExpressionVolatility::Volatile,
                volatility => panic!("`{volatility}` is not a `pg_proc.provolatile`"),
            };

            (row.get(0), (row.get(1), volatility))
        })
        .collect()
}

#[tokio::test]
async fn operator_table() {
    let database = common::DatabaseTestWrapper::new().await;
    let client = database.connection.as_client();
    let source = source();

    let cells = OperatorName::ALL.into_iter().flat_map(|name| {
        operands().flat_map(move |left| operands().map(move |right| (name, left, right)))
    });
    let accepted: Vec<_> = stream::iter(cells)
        .map(|(name, left, right)| {
            let source = &source;

            async move {
                let expression = expression(name, left, right);

                accepts(client, source, &expression)
                    .await
                    .then_some(((name, left, right), expression))
            }
        })
        .buffered(256)
        .filter_map(async |cell| cell)
        .collect()
        .await;
    let (cells, expressions): (Vec<_>, Vec<_>) = accepted.into_iter().unzip();

    let mut resolved = Vec::with_capacity(expressions.len());
    for expressions in expressions.chunks(VIEW_COLUMNS) {
        resolved.extend(resolve(client, &source, expressions).await);
    }

    let types: Vec<_> = resolved
        .iter()
        .flat_map(|resolved| iter::once(resolved.result).chain(resolved.arguments))
        .collect();
    let types = type_names(client, &types).await;
    let function_oids: Vec<_> = resolved.iter().map(|resolved| resolved.function).collect();
    let functions = functions(client, &function_oids).await;

    let rows: Vec<_> = cells
        .into_iter()
        .zip(resolved)
        .map(|((name, left, right), resolved)| Row {
            name,
            left,
            right,
            function: functions[&resolved.function].0.clone(),
            result: types[&resolved.result],
            arguments: resolved.arguments.map(|oid| types[&oid]),
            volatility: functions[&resolved.function].1,
        })
        .collect();
    let table = encode(&rows);

    if std::env::var("BLESS").is_ok() {
        fs::write(PATH, table).expect("the operator table should be writable");
        return;
    }

    let current: Vec<_> = OperatorName::ALL
        .into_iter()
        .flat_map(|name| {
            operands().flat_map(move |left| {
                operands().filter_map(move |right| Row::resolve(name, left, right))
            })
        })
        .collect();
    let missing: Vec<_> = rows
        .iter()
        .filter(|row| !current.contains(row))
        .map(Row::to_string)
        .collect();
    let stale: Vec<_> = current
        .iter()
        .filter(|row| !rows.contains(row))
        .map(Row::to_string)
        .collect();
    assert!(
        missing.is_empty() && stale.is_empty(),
        "`operator.bin` differs from the live database (re-run with `BLESS=1` to update \
         it).\nmissing from `operator.bin`:\n{}\nunexpected in `operator.bin`:\n{}",
        missing.join("\n"),
        stale.join("\n"),
    );

    let current = fs::read(PATH).expect("the operator table should be readable");
    assert!(
        table == current,
        "`operator.bin` matches every resolved row but differs in its raw bytes (re-run with \
         `BLESS=1` to rewrite it)."
    );
}
