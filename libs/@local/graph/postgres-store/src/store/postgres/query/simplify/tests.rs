use core::num::NonZero;
use std::collections::HashMap;

use super::{ParameterCompactor, Parenthesizer, Simplifier, SimplifierMode};
use crate::store::postgres::query::{
    Aliased, BinaryOperator, BitWidth, Collation, ColumnName, ColumnReference,
    CommonTableExpression, Constant, Expression, ExpressionCollation, ExpressionKind,
    ExpressionNullability, ExpressionType, Fold as _, FromItem, Function, Identifier,
    OrderByClause, ParameterIndex, PostgresType, SelectClause, SelectExpression, SelectStatement,
    SimpleSelect, SortBy, SortDirection, Statement, Table, TextFormat, TextLiteral, Transpile as _,
    UnaryExpression, UnaryOperator, VariadicExpression, VariadicOperator, WindowDefinition,
    WithClause,
    table::{EntityEditionCache, EntityEditions, EntityIds, OntologyIds},
};

const SAMPLE_UUID: &str = "550e8400-e29b-41d4-a716-446655440000";

const STRICT: Simplifier = Simplifier::new(SimplifierMode::Strict);
const AGGRESSIVE: Simplifier = Simplifier::new(SimplifierMode::Aggressive);

fn parameter_index(index: usize) -> ParameterIndex {
    ParameterIndex::from_usize(NonZero::new(index).expect("test parameter index is non-zero"))
}

/// Column of unknown type, as an operand every operator accepts.
fn operand(index: usize) -> Expression {
    Expression::from(ColumnReference {
        correlation: None,
        name: ColumnName::from(Identifier::from(format!("c{index}"))),
    })
}

const fn text(value: &'static str) -> Constant {
    Constant::Text(TextLiteral::new(value).expect("should not contain NUL"))
}

fn typed_parameter(
    index: usize,
    r#type: PostgresType,
    nullability: ExpressionNullability,
) -> Expression {
    Expression::parameter(parameter_index(index), r#type, nullability)
}

fn non_null_bool(index: usize) -> Expression {
    typed_parameter(index, PostgresType::Bool, ExpressionNullability::NonNull)
}

fn nullable_bool(index: usize) -> Expression {
    typed_parameter(index, PostgresType::Bool, ExpressionNullability::Nullable)
}

fn cast_bool(index: usize) -> Expression {
    typed_parameter(index, PostgresType::Bool, ExpressionNullability::Nullable)
}

fn text_parameter(index: usize) -> Expression {
    typed_parameter(index, PostgresType::Text, ExpressionNullability::Nullable)
}

#[track_caller]
fn assert_simplified_sql(expression: Expression, expected: &str) {
    assert_eq!(
        STRICT.simplify_expression(expression).transpile_to_string(),
        expected
    );
}

#[track_caller]
fn assert_aggressive_sql(expression: Expression, expected: &str) {
    assert_eq!(
        AGGRESSIVE
            .simplify_expression(expression)
            .transpile_to_string(),
        expected
    );
}

#[track_caller]
fn assert_parenthesized_sql(expression: Expression, expected: &str) {
    assert_eq!(
        Parenthesizer::parenthesize_expression(expression).transpile_to_string(),
        expected
    );
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
enum TruthValue {
    False,
    Null,
    True,
}

impl TruthValue {
    const ALL: [Self; 3] = [Self::False, Self::Null, Self::True];

    const fn not(self) -> Self {
        match self {
            Self::False => Self::True,
            Self::Null => Self::Null,
            Self::True => Self::False,
        }
    }

    const fn and(self, other: Self) -> Self {
        match (self, other) {
            (Self::False, _) | (_, Self::False) => Self::False,
            (Self::True, Self::True) => Self::True,
            (Self::Null, Self::True | Self::Null) | (Self::True, Self::Null) => Self::Null,
        }
    }

    const fn or(self, other: Self) -> Self {
        match (self, other) {
            (Self::True, _) | (_, Self::True) => Self::True,
            (Self::False, Self::False) => Self::False,
            (Self::Null, Self::False | Self::Null) | (Self::False, Self::Null) => Self::Null,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum RuntimeValue {
    Null,
    Bool(bool),
    Int(i128),
}

impl RuntimeValue {
    const fn from_truth(truth: TruthValue) -> Self {
        match truth {
            TruthValue::False => Self::Bool(false),
            TruthValue::Null => Self::Null,
            TruthValue::True => Self::Bool(true),
        }
    }

    fn as_truth(&self) -> TruthValue {
        match self {
            Self::Null => TruthValue::Null,
            Self::Bool(false) => TruthValue::False,
            Self::Bool(true) => TruthValue::True,
            Self::Int(_) => panic!("expected boolean runtime value, got {self:?}"),
        }
    }
}

#[derive(Default)]
struct Environment {
    parameters: HashMap<ParameterIndex, RuntimeValue>,
    columns: HashMap<ColumnReference<'static>, RuntimeValue>,
}

fn evaluate(expression: &Expression, environment: &Environment) -> RuntimeValue {
    match &expression.kind {
        ExpressionKind::Grouped(inner)
        | ExpressionKind::Collate(inner, _)
        | ExpressionKind::Cast(inner, _) => evaluate(inner, environment),
        ExpressionKind::Parameter(parameter) => environment
            .parameters
            .get(&parameter.index)
            .cloned()
            .unwrap_or(RuntimeValue::Null),
        ExpressionKind::ColumnReference(column) => environment
            .columns
            .get(column)
            .cloned()
            .unwrap_or(RuntimeValue::Null),
        ExpressionKind::Constant(constant) => match *constant {
            Constant::Null => RuntimeValue::Null,
            Constant::Boolean(value) => RuntimeValue::Bool(value),
            Constant::U32(value) => RuntimeValue::Int(i128::from(value)),
            Constant::I128(value) => RuntimeValue::Int(value),
            Constant::U128(_) | Constant::Text(_) | Constant::JsonNull => {
                panic!("unsupported constant in 3VL evaluator: {constant:?}")
            }
        },
        ExpressionKind::Unary(UnaryExpression { op, expr }) => match op {
            UnaryOperator::Not => {
                RuntimeValue::from_truth(evaluate(expr, environment).as_truth().not())
            }
            UnaryOperator::IsNull => {
                RuntimeValue::Bool(evaluate(expr, environment) == RuntimeValue::Null)
            }
            UnaryOperator::IsNotFalse => {
                RuntimeValue::Bool(evaluate(expr, environment).as_truth() != TruthValue::False)
            }
            UnaryOperator::Negate | UnaryOperator::BitwiseNot => {
                panic!("unsupported unary operator in 3VL evaluator: {op:?}")
            }
        },
        ExpressionKind::Binary(binary) => {
            let op = binary.op;
            let left_value = evaluate(&binary.left, environment);
            let right_value = evaluate(&binary.right, environment);
            if left_value == RuntimeValue::Null || right_value == RuntimeValue::Null {
                return RuntimeValue::Null;
            }
            if matches!(op, BinaryOperator::Equal) {
                RuntimeValue::Bool(left_value == right_value)
            } else if matches!(op, BinaryOperator::NotEqual) {
                RuntimeValue::Bool(left_value != right_value)
            } else {
                panic!("unsupported binary operator in 3VL evaluator: {op:?}")
            }
        }
        ExpressionKind::Variadic(VariadicExpression { op, exprs }) => match op {
            VariadicOperator::And => RuntimeValue::from_truth(
                exprs.iter().fold(TruthValue::True, |accumulated, item| {
                    accumulated.and(evaluate(item, environment).as_truth())
                }),
            ),
            VariadicOperator::Or => RuntimeValue::from_truth(
                exprs.iter().fold(TruthValue::False, |accumulated, item| {
                    accumulated.or(evaluate(item, environment).as_truth())
                }),
            ),
        },
        ExpressionKind::Function(Function::Coalesce(primary, fallback)) => {
            let primary_value = evaluate(primary, environment);
            if primary_value == RuntimeValue::Null {
                evaluate(fallback, environment)
            } else {
                primary_value
            }
        }
        ExpressionKind::CaseWhen {
            conditions,
            else_result,
        } => {
            for (condition, result) in conditions {
                if evaluate(condition, environment).as_truth() == TruthValue::True {
                    return evaluate(result, environment);
                }
            }
            else_result
                .as_deref()
                .map_or(RuntimeValue::Null, |branch| evaluate(branch, environment))
        }
        ExpressionKind::Function(_)
        | ExpressionKind::Window(..)
        | ExpressionKind::FieldAccess { .. }
        | ExpressionKind::ArrayElement { .. }
        | ExpressionKind::ArraySlice { .. }
        | ExpressionKind::Row(_)
        | ExpressionKind::Select(_)
        | ExpressionKind::Exists(_)
        | ExpressionKind::Quantified(_)
        | ExpressionKind::StartsWith(..)
        | ExpressionKind::EndsWith(..)
        | ExpressionKind::ContainsSegment(..) => {
            panic!("unsupported expression in 3VL evaluator: {expression:?}")
        }
    }
}

#[track_caller]
fn assert_kleene_equivalence(expression: &Expression, non_null_indices: &[usize]) {
    let simplified = STRICT.simplify_expression(expression.clone());
    let domain = |index: usize| -> &'static [TruthValue] {
        if non_null_indices.contains(&index) {
            &[TruthValue::False, TruthValue::True]
        } else {
            &TruthValue::ALL
        }
    };

    for &first in domain(1) {
        for &second in domain(2) {
            for &third in domain(3) {
                let mut environment = Environment::default();
                environment
                    .parameters
                    .insert(parameter_index(1), RuntimeValue::from_truth(first));
                environment
                    .parameters
                    .insert(parameter_index(2), RuntimeValue::from_truth(second));
                environment
                    .parameters
                    .insert(parameter_index(3), RuntimeValue::from_truth(third));

                assert_eq!(
                    evaluate(&simplified, &environment),
                    evaluate(expression, &environment),
                    "3VL mismatch at ($1={first:?}, $2={second:?}, $3={third:?})"
                );
            }
        }
    }
}

fn complement_disjunction(expression: Expression) -> Expression {
    Expression::any(vec![expression.clone(), expression.not()])
}

#[test]
fn simple_select_vacuous_where() {
    let select = SimpleSelect::builder()
        .selects(vec![SelectExpression::Asterisk(None)])
        .from(FromItem::table(Table::DataTypes).build())
        .where_clause(Expression::all(vec![
            Expression::from(Constant::Boolean(true)),
            complement_disjunction(non_null_bool(1)),
        ]))
        .build();
    let statement = Statement::from(SelectStatement::from(select));

    assert_eq!(
        STRICT.simplify_statement(statement).transpile_to_string(),
        "SELECT *\nFROM \"data_types\""
    );

    let where_false = SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::Asterisk(None)])
            .from(FromItem::table(Table::DataTypes).build())
            .where_clause(Expression::from(Constant::Boolean(false)))
            .build(),
    );
    assert_eq!(
        STRICT
            .simplify_select_statement(where_false)
            .transpile_to_string(),
        "SELECT *\nFROM \"data_types\"\nWHERE FALSE"
    );

    let where_null = SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::Asterisk(None)])
            .from(FromItem::table(Table::DataTypes).build())
            .where_clause(Expression::from(Constant::Null).cast(PostgresType::Bool))
            .build(),
    );
    assert_eq!(
        STRICT
            .simplify_select_statement(where_null)
            .transpile_to_string(),
        "SELECT *\nFROM \"data_types\"\nWHERE (NULL::bool)"
    );
}

#[test]
fn statement_nested_cte() {
    let cte_select = SimpleSelect::builder()
        .selects(vec![SelectExpression::new(Constant::U32(1))])
        .from(FromItem::table(Table::OntologyIds).build())
        .where_clause(Expression::from(Constant::Boolean(true)))
        .build();
    let with_clause = WithClause::builder()
        .common_table_expressions(
            CommonTableExpression::builder()
                .name("cte")
                .statement(cte_select),
        )
        .build();

    let outer = SelectStatement::builder()
        .with(with_clause)
        .select_clause(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(
                    operand(1)
                        .grouped()
                        .subtract(operand(2).add(Constant::U32(3))),
                )])
                .where_clause(Expression::all(vec![
                    Expression::from(Constant::Boolean(true)),
                    cast_bool(1),
                ]))
                .build(),
        )
        .order_by(
            OrderByClause::builder().sort_by(
                SortBy::builder()
                    .expression(operand(1).grouped())
                    .direction(SortDirection::Ascending),
            ),
        )
        .build();

    assert_eq!(
        STRICT
            .simplify_select_statement(outer)
            .transpile_to_string(),
        "WITH \"cte\" AS (SELECT 1\nFROM \"ontology_ids\")\nSELECT \"c1\" - (\"c2\" + 3)\nWHERE \
         ($1::bool)\nORDER BY \"c1\" ASC"
    );
}

#[test]
fn statement_constant_sort_key() {
    let statement = SelectStatement::builder()
        .select_clause(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(Constant::U32(10))])
                .build(),
        )
        .order_by(OrderByClause::builder().sort_by(SortBy::ascending(
            Expression::from(Constant::U32(2)).coalesce(Constant::U32(3)),
        )))
        .build();

    // a bare `2` would name the second output column.
    assert_eq!(
        STRICT
            .simplify_select_statement(statement)
            .transpile_to_string(),
        "SELECT 10\nORDER BY 2::int4 ASC"
    );
}

#[test]
fn statement_named_sort_key() {
    let direct_types =
        || Aliased::table(Table::EntityEditionCache).column(&EntityEditionCache::DirectTypes);
    let statement = |key: Expression| {
        SelectStatement::builder()
            .select_clause(
                SimpleSelect::builder()
                    .distinct_on(key.clone())
                    .selects(vec![SelectExpression::Expression {
                        expression: operand(1).negate(),
                        output_name: Some(Identifier::from("c1")),
                    }])
                    .build(),
            )
            .order_by(OrderByClause::builder().sort_by(SortBy::ascending(key)))
            .build()
    };

    // a bare `"c1"` would name the output column.
    assert_eq!(
        STRICT
            .simplify_select_statement(statement(operand(1).coalesce(operand(1))))
            .transpile_to_string(),
        "SELECT DISTINCT ON(COALESCE(\"c1\", \"c1\")) -(\"c1\") AS \"c1\"\nORDER BY \
         COALESCE(\"c1\", \"c1\") ASC"
    );
    // a qualified column is never the name of an output column.
    assert_eq!(
        STRICT
            .simplify_select_statement(statement(direct_types().coalesce(direct_types())))
            .transpile_to_string(),
        "SELECT DISTINCT ON(\"entity_edition_cache\".\"direct_types\") -(\"c1\") AS \"c1\"\nORDER \
         BY \"entity_edition_cache\".\"direct_types\" ASC"
    );
}

#[test]
fn fold_non_null_override() {
    let native = typed_parameter(1, PostgresType::Uuid, ExpressionNullability::NonNull);
    let coerced = Expression::case_when(
        [(operand(2).pg_input_is_valid(PostgresType::Uuid), operand(2))],
        None,
    )
    .grouped()
    .cast(PostgresType::Uuid);

    let equality = Expression::all(vec![native.equal(coerced.clone()), coerced.is_not_null()]);
    assert_eq!(equality.info.nullability, ExpressionNullability::Nullable);

    let mut proven_non_null = equality;
    proven_non_null.info.nullability = ExpressionNullability::NonNull;

    let after_simplifier = STRICT.rewrite_expression(proven_non_null.clone());
    assert_eq!(
        after_simplifier.info.nullability,
        ExpressionNullability::NonNull
    );

    let after_both = STRICT.simplify_expression(proven_non_null.clone());
    assert_eq!(after_both.info.nullability, ExpressionNullability::NonNull);

    // Enclosing `COALESCE(..., FALSE)` sees the preserved `NonNull` proof and drops `COALESCE`.
    let wrapped = proven_non_null.coalesce(Constant::Boolean(false));
    let simplified_wrapped = STRICT.simplify_expression(wrapped);
    assert_eq!(
        simplified_wrapped.info.nullability,
        ExpressionNullability::NonNull
    );
    assert!(
        !simplified_wrapped
            .transpile_to_string()
            .contains("COALESCE")
    );
}

#[test]
fn typed_conjunction_and_disjunction_identities() {
    assert_eq!(
        STRICT.conjunction(Vec::new()),
        Expression::from(Constant::Boolean(true))
    );
    assert_eq!(
        STRICT.disjunction(Vec::new()),
        Expression::from(Constant::Boolean(false))
    );

    assert_simplified_sql(
        STRICT.conjunction([Expression::from(Constant::Boolean(true)), cast_bool(1)]),
        "($1::bool)",
    );
    assert_simplified_sql(
        STRICT.disjunction([Expression::from(Constant::Boolean(false)), cast_bool(1)]),
        "($1::bool)",
    );
    assert_simplified_sql(
        STRICT.conjunction([
            Expression::from(Constant::Null),
            Expression::from(Constant::Boolean(true)),
        ]),
        "(NULL::bool)",
    );
}

#[test]
fn boolean_flattening_and_deduplication() {
    let first = nullable_bool(1);
    let second = nullable_bool(2);

    let nested_and = Expression::all(vec![
        first.clone(),
        Expression::all(vec![second.clone(), first.clone()]),
    ]);
    assert_kleene_equivalence(&nested_and, &[]);
    assert_simplified_sql(nested_and, "(($1::bool)) AND (($2::bool))");

    let nested_or = Expression::any(vec![first.clone(), Expression::any(vec![second, first])]);
    assert_kleene_equivalence(&nested_or, &[]);
    assert_simplified_sql(nested_or, "((($1::bool)) OR (($2::bool)))");
}

#[test]
fn concatenate_grouping() {
    let jsonb = |index| typed_parameter(index, PostgresType::JsonB, ExpressionNullability::NonNull);

    // `(x || y) || z` and `x || y || z` are the same parse.
    assert_simplified_sql(
        jsonb(1)
            .concatenate(jsonb(2))
            .grouped()
            .concatenate(jsonb(3)),
        "($1::jsonb) || ($2::jsonb) || ($3::jsonb)",
    );
    // `{"a": 1} || ({"b": 2} || [])` is an array of two objects, `{"a": 1} || {"b": 2} || []`
    // an array of one.
    assert_simplified_sql(
        jsonb(1).concatenate(jsonb(2).concatenate(jsonb(3)).grouped()),
        "($1::jsonb) || (($2::jsonb) || ($3::jsonb))",
    );
}

#[test]
fn boolean_annihilator_error_barrier() {
    let safe_bool = nullable_bool(1);
    assert_simplified_sql(
        Expression::all(vec![safe_bool.clone(), Constant::Boolean(false).into()]),
        "FALSE",
    );
    assert_simplified_sql(
        Expression::any(vec![safe_bool, Constant::Boolean(true).into()]),
        "TRUE",
    );

    let fallible_cast = text_parameter(1)
        .cast(PostgresType::Uuid)
        .equal(text_parameter(2).cast(PostgresType::Uuid));
    assert_simplified_sql(
        Expression::all(vec![fallible_cast.clone(), Constant::Boolean(false).into()]),
        "((($1::text)::uuid) = (($2::text)::uuid)) AND (FALSE)",
    );
    assert_simplified_sql(
        Expression::any(vec![fallible_cast, Constant::Boolean(true).into()]),
        "(((($1::text)::uuid) = (($2::text)::uuid)) OR (TRUE))",
    );

    // `EXISTS` is dropped where no clause of its statement is fallible.
    let select_one =
        || SimpleSelect::builder().selects(vec![SelectExpression::new(Constant::U32(1))]);
    let exists = |select: SimpleSelect| Expression::exists(SelectStatement::from(select));
    let total = exists(
        select_one()
            .from(FromItem::table(Table::OntologyIds).build())
            .where_clause(
                Aliased::table(Table::OntologyIds)
                    .column(&OntologyIds::BaseUrl)
                    .is_null(),
            )
            .build(),
    );
    assert_simplified_sql(
        Expression::all(vec![total, Constant::Boolean(false).into()]),
        "FALSE",
    );
    let partial_where = exists(
        select_one()
            .where_clause(
                typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull)
                    .add(Constant::U32(1))
                    .equal(Constant::U32(2)),
            )
            .build(),
    );
    assert_simplified_sql(
        Expression::all(vec![partial_where, Constant::Boolean(false).into()]),
        "(EXISTS (SELECT 1\nWHERE ($1::int4) + 1 = 2)) AND (FALSE)",
    );
}

#[test]
fn boolean_complement_nullability() {
    let nullable = nullable_bool(1);
    let nullable_and = Expression::all(vec![nullable.clone(), nullable.clone().not()]);
    assert_kleene_equivalence(&nullable_and, &[]);
    assert_simplified_sql(nullable_and, "(($1::bool)) AND (NOT(($1::bool)))");

    let nullable_or = Expression::any(vec![nullable.clone(), nullable.not()]);
    assert_kleene_equivalence(&nullable_or, &[]);
    assert_simplified_sql(nullable_or, "((($1::bool)) OR (NOT(($1::bool))))");

    let non_null = non_null_bool(1);
    let non_null_and = Expression::all(vec![non_null.clone(), non_null.clone().not()]);
    assert_kleene_equivalence(&non_null_and, &[1]);
    assert_simplified_sql(non_null_and, "FALSE");

    let non_null_or = Expression::any(vec![non_null.clone(), non_null.clone().not()]);
    assert_kleene_equivalence(&non_null_or, &[1]);
    assert_simplified_sql(non_null_or, "TRUE");

    // Discarded fallible sibling blocks complement collapse.
    let fallible_division = typed_parameter(2, PostgresType::Int4, ExpressionNullability::NonNull)
        .divide(typed_parameter(
            3,
            PostgresType::Int4,
            ExpressionNullability::NonNull,
        ))
        .equal(Constant::U32(1));
    assert_simplified_sql(
        Expression::all(vec![non_null.clone(), non_null.not(), fallible_division]),
        "(($1::bool)) AND (NOT(($1::bool))) AND (($2::int4) / ($3::int4) = 1)",
    );
}

#[test]
fn boolean_absorption_and_complement_resolution() {
    let first = nullable_bool(1);
    let second = nullable_bool(2);
    let non_null_first = non_null_bool(1);

    let absorbed_and = Expression::all(vec![
        first.clone(),
        Expression::any(vec![first.clone(), second.clone()]),
    ]);
    assert_kleene_equivalence(&absorbed_and, &[]);
    assert_simplified_sql(absorbed_and, "($1::bool)");

    let absorbed_or = Expression::any(vec![
        first.clone(),
        Expression::all(vec![first.clone(), second.clone()]),
    ]);
    assert_kleene_equivalence(&absorbed_or, &[]);
    assert_simplified_sql(absorbed_or, "($1::bool)");

    // Absorption retains a fallible sibling `Y` so runtime evaluation errors survive.
    let fallible = text_parameter(2)
        .cast(PostgresType::Int4)
        .equal(Constant::U32(0));
    assert_simplified_sql(
        Expression::all(vec![
            first.clone(),
            Expression::any(vec![first.clone(), fallible]),
        ]),
        "(($1::bool)) AND (((($1::bool)) OR ((($2::text)::int4) = 0)))",
    );

    // `A AND (NOT A OR B) -> A AND B` when `A` is `NonNull`, preserved when `A` is `Nullable`.
    let nullable_resolution = Expression::all(vec![
        first.clone(),
        Expression::any(vec![first.not(), second.clone()]),
    ]);
    assert_kleene_equivalence(&nullable_resolution, &[]);
    assert_simplified_sql(
        nullable_resolution,
        "(($1::bool)) AND (((NOT(($1::bool))) OR (($2::bool))))",
    );

    let non_null_resolution_and = Expression::all(vec![
        non_null_first.clone(),
        Expression::any(vec![non_null_first.clone().not(), second.clone()]),
    ]);
    assert_kleene_equivalence(&non_null_resolution_and, &[1]);
    assert_simplified_sql(non_null_resolution_and, "(($1::bool)) AND (($2::bool))");

    let non_null_resolution_or = Expression::any(vec![
        non_null_first.clone(),
        Expression::all(vec![non_null_first.not(), second]),
    ]);
    assert_kleene_equivalence(&non_null_resolution_or, &[1]);
    assert_simplified_sql(non_null_resolution_or, "((($1::bool)) OR (($2::bool)))");
}

#[test]
fn boolean_distributive_factoring() {
    let branch_a = nullable_bool(1);
    let branch_b = nullable_bool(2);
    let common_x = nullable_bool(3);

    let or_of_ands = Expression::any(vec![
        Expression::all(vec![branch_a.clone(), common_x.clone()]),
        Expression::all(vec![branch_b.clone(), common_x.clone()]),
    ]);
    assert_kleene_equivalence(&or_of_ands, &[]);
    assert_simplified_sql(
        or_of_ands,
        "(((($1::bool)) OR (($2::bool)))) AND (($3::bool))",
    );

    let and_of_ors = Expression::all(vec![
        Expression::any(vec![branch_a.clone(), common_x.clone()]),
        Expression::any(vec![branch_b.clone(), common_x]),
    ]);
    assert_kleene_equivalence(&and_of_ors, &[]);
    assert_simplified_sql(
        and_of_ors,
        "(((($1::bool)) AND (($2::bool))) OR (($3::bool)))",
    );

    // Fallible common factor is not extracted across branches.
    let fallible_factor = text_parameter(3)
        .cast(PostgresType::Uuid)
        .equal(text_parameter(4).cast(PostgresType::Uuid));
    assert_simplified_sql(
        Expression::any(vec![
            Expression::all(vec![branch_a, fallible_factor.clone()]),
            Expression::all(vec![branch_b, fallible_factor]),
        ]),
        "(((($1::bool)) AND ((($3::text)::uuid) = (($4::text)::uuid))) OR ((($2::bool)) AND \
         ((($3::text)::uuid) = (($4::text)::uuid))))",
    );
}

#[test]
fn case_when_dead_arms_and_type() {
    let uuid_column = Aliased::table(Table::EntityIds).column(&EntityIds::WebId);

    let truncated_null = Expression::case_when(
        [
            (
                Expression::from(Constant::Boolean(false)),
                uuid_column.clone(),
            ),
            (
                Expression::from(Constant::Null).cast(PostgresType::Bool),
                uuid_column.clone(),
            ),
            (
                Expression::from(Constant::Boolean(true)),
                Expression::from(Constant::Null),
            ),
        ],
        Some(uuid_column.clone()),
    );
    let simplified_truncated = STRICT.simplify_expression(truncated_null);
    assert_eq!(simplified_truncated.info.r#type, ExpressionType::Uuid);
    assert_eq!(simplified_truncated.transpile_to_string(), "(NULL::uuid)");

    let empty_typed_case = Expression::case_when(
        [(Expression::from(Constant::Boolean(false)), uuid_column)],
        None,
    );
    let simplified_empty = STRICT.simplify_expression(empty_typed_case);
    assert_eq!(simplified_empty.info.r#type, ExpressionType::Uuid);
    assert_eq!(simplified_empty.transpile_to_string(), "(NULL::uuid)");
}

#[test]
fn case_when_dead_aggregate() {
    let count = || Expression::from(Function::Count(None));

    // without its only aggregate, the query would return one row per input row.
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(false).into(), count())],
            Some(Constant::U32(0).into()),
        ),
        "CASE WHEN FALSE THEN count(*) ELSE 0 END",
    );
    assert_simplified_sql(
        Expression::from(Constant::U32(0)).coalesce(count()),
        "COALESCE(0, count(*))",
    );

    // another aggregate remains.
    assert_simplified_sql(
        Expression::case_when([(Constant::Boolean(false).into(), count())], Some(count())),
        "count(*)",
    );

    // a window call is no aggregate of the query.
    assert_simplified_sql(
        count()
            .window(WindowDefinition::builder().build())
            .coalesce(count()),
        "COALESCE(count(*) OVER (), count(*))",
    );

    // without the column in its argument, the aggregate would belong to the query it is written
    // in.
    let direct_types =
        || Aliased::table(Table::EntityEditionCache).column(&EntityEditionCache::DirectTypes);
    assert_simplified_sql(
        Expression::from(Function::Count(Some(Box::new(Expression::case_when(
            [(Constant::Boolean(true).into(), Constant::U32(1).into())],
            Some(direct_types()),
        ))))),
        r#"count(CASE WHEN TRUE THEN 1 ELSE "entity_edition_cache"."direct_types" END)"#,
    );

    // without one of the columns in its argument, the aggregate can belong to the query of the
    // other.
    let archived = || Aliased::table(Table::EntityEditions).column(&EntityEditions::Archived);
    assert_simplified_sql(
        Expression::from(Function::Count(Some(Box::new(
            direct_types().equal(Constant::Null).coalesce(archived()),
        )))),
        r#"count(COALESCE("entity_edition_cache"."direct_types" = NULL, "entity_editions"."archived"))"#,
    );
    // every column remains.
    assert_simplified_sql(
        Expression::from(Function::Count(Some(Box::new(Expression::all(vec![
            archived(),
            archived(),
        ]))))),
        r#"count("entity_editions"."archived")"#,
    );
    // the same name inside a subquery can be a column of another query.
    let subquery = Expression::select(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(archived())])
            .build()
            .into(),
    );
    let shadowed = Expression::from(Function::Count(Some(Box::new(Expression::case_when(
        [(Constant::Boolean(false).into(), archived())],
        Some(subquery),
    )))));
    let sql = Parenthesizer::parenthesize_expression(shadowed.clone()).transpile_to_string();
    assert_simplified_sql(shadowed.clone(), &sql);
    assert_aggressive_sql(shadowed, &sql);

    // either aggregate over a column can be the only one of an enclosing query.
    let count_of = |column| Expression::from(Function::Count(Some(Box::new(column))));
    let owners = Expression::case_when(
        [(Constant::Boolean(true).into(), count_of(archived()))],
        Some(count_of(direct_types())),
    );
    let sql = owners.transpile_to_string();
    assert_simplified_sql(owners.clone(), &sql);
    assert_aggressive_sql(owners, &sql);

    // Postgres computes an aggregate that no branch selects, and the division with it.
    let maximum = || {
        Expression::from(Function::Max(Box::new(
            Expression::from(Constant::U32(1)).divide(direct_types()),
        )))
        .cast(PostgresType::Int8)
    };
    let counted = || Expression::from(Function::Count(Some(Box::new(direct_types()))));
    for expression in [
        Expression::case_when(
            [(nullable_bool(1), counted()), (nullable_bool(1), maximum())],
            Some(Constant::U32(0).into()),
        ),
        Expression::case_when(
            [
                (non_null_bool(1), counted()),
                (non_null_bool(1).not(), Constant::U32(0).into()),
            ],
            Some(maximum()),
        ),
        counted().coalesce(maximum()),
    ] {
        let sql = expression.transpile_to_string();
        assert_simplified_sql(expression, &sql);
    }
}

#[test]
fn quantified_composite_operand() {
    let null_of = |r#type| Expression::from(Constant::Null).cast(r#type);
    let row = || Expression::row([Constant::U32(1).into(), null_of(PostgresType::Int4)]);
    let rows = || {
        SelectStatement::from(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(row())])
                .build(),
        )
    };

    // a row constructor on the left of a subquery is a list of fields, one per output column. the
    // `CASE` compares as one composite value and stays.
    assert_simplified_sql(
        Expression::case_when([(Constant::Boolean(true).into(), row())], None).r#in(rows()),
        "CASE WHEN TRUE THEN ROW(1, (NULL::int4)) END = ANY(SELECT ROW(1, (NULL::int4)))",
    );
}

#[test]
fn case_when_flattening_and_guard_protection() {
    let first = nullable_bool(1);
    let second = nullable_bool(2);

    // Flatten `ELSE CASE` and merge adjacent deterministic results via `typed_disjunction`.
    let else_nested = Expression::case_when(
        [(first.clone(), Expression::from(Constant::U32(10)))],
        Some(Expression::case_when(
            [(second.clone(), Expression::from(Constant::U32(10)))],
            Some(Expression::from(Constant::U32(0))),
        )),
    );
    assert_kleene_equivalence(&else_nested, &[]);
    assert_simplified_sql(
        else_nested,
        "CASE WHEN ((($1::bool)) OR (($2::bool))) THEN 10 ELSE 0 END",
    );

    // Flatten single-arm `WHEN c1 THEN (CASE WHEN c2 THEN r END)` when `c2` is error-free.
    let safe_then_case = Expression::case_when(
        [(
            first.clone(),
            Expression::case_when([(second.clone(), Expression::from(Constant::U32(1)))], None),
        )],
        None,
    );
    assert_kleene_equivalence(&safe_then_case, &[]);
    assert_simplified_sql(
        safe_then_case,
        "CASE WHEN (($1::bool)) AND (($2::bool)) THEN 1 END",
    );

    // Inner `ELSE` forbids hoisting into `WHEN c1 AND c2` without an outer matching `ELSE`.
    let inner_else_case = Expression::case_when(
        [(
            first,
            Expression::case_when(
                [(second, Expression::from(Constant::U32(1)))],
                Some(Expression::from(Constant::U32(2))),
            ),
        )],
        None,
    );
    assert_simplified_sql(
        inner_else_case,
        "CASE WHEN ($1::bool) THEN CASE WHEN ($2::bool) THEN 1 ELSE 2 END END",
    );

    // Guarded UUID cast `t = (t::uuid)::text` inside `THEN CASE` must never hoist ahead of
    // `pg_input_is_valid`.
    let text_parameter = typed_parameter(1, PostgresType::Text, ExpressionNullability::NonNull);
    let guarded_canonical_uuid = Expression::case_when(
        [(
            text_parameter.clone().pg_input_is_valid(PostgresType::Uuid),
            Expression::case_when(
                [(
                    text_parameter.clone().equal(
                        text_parameter
                            .clone()
                            .cast(PostgresType::Uuid)
                            .cast(PostgresType::Text),
                    ),
                    text_parameter.cast(PostgresType::Uuid),
                )],
                None,
            ),
        )],
        None,
    );
    assert_simplified_sql(
        guarded_canonical_uuid,
        "CASE WHEN pg_input_is_valid(($1::text), 'uuid') THEN CASE WHEN ($1::text) = \
         ((($1::text)::uuid)::text) THEN (($1::text)::uuid) END END",
    );

    // `guarded_cast` outer `::int4` stays outside the `CASE` and never enters `THEN`.
    let guarded_int = Expression::case_when(
        [(operand(1).pg_input_is_valid(PostgresType::Int4), operand(1))],
        None,
    )
    .grouped()
    .cast(PostgresType::Int4);
    assert_simplified_sql(
        guarded_int,
        r#"(CASE WHEN pg_input_is_valid("c1", 'int4') THEN "c1" END::int4)"#,
    );

    // a comparison that converts `numeric` to `float8` stays behind its guard.
    let numeric = typed_parameter(1, PostgresType::Numeric, ExpressionNullability::Nullable);
    let float = typed_parameter(2, PostgresType::Float8, ExpressionNullability::Nullable);
    assert_simplified_sql(
        Expression::case_when(
            [(
                nullable_bool(4),
                Expression::case_when([(numeric.equal(float), Constant::U32(7).into())], None),
            )],
            None,
        ),
        "CASE WHEN ($4::bool) THEN CASE WHEN ($1::numeric) = ($2::float8) THEN 7 END END",
    );
}

#[test]
fn case_when_trailing_else_and_boolean_collapses() {
    let safe = nullable_bool(1);
    let non_null = non_null_bool(1);

    // Drop trailing arm matching `ELSE` when condition is error-free.
    assert_simplified_sql(
        Expression::case_when(
            [
                (safe.clone(), Expression::from(Constant::U32(1))),
                (nullable_bool(2), Expression::from(Constant::U32(0))),
            ],
            Some(Expression::from(Constant::U32(0))),
        ),
        "CASE WHEN ($1::bool) THEN 1 ELSE 0 END",
    );

    // Keep trailing arm matching `ELSE` when condition can raise a runtime error.
    let fallible = text_parameter(2)
        .cast(PostgresType::Int4)
        .greater(Constant::U32(0));
    assert_simplified_sql(
        Expression::case_when(
            [(fallible, Expression::from(Constant::U32(0)))],
            Some(Expression::from(Constant::U32(0))),
        ),
        "CASE WHEN (($2::text)::int4) > 0 THEN 0 ELSE 0 END",
    );

    let true_else_false_nullable = Expression::case_when(
        [(safe.clone(), Expression::from(Constant::Boolean(true)))],
        Some(Expression::from(Constant::Boolean(false))),
    );
    assert_kleene_equivalence(&true_else_false_nullable, &[]);
    assert_simplified_sql(true_else_false_nullable, "COALESCE(($1::bool), FALSE)");

    // a condition of unknown type leaves the `COALESCE` without a type the AST knows.
    let true_else_false_unknown = Expression::case_when(
        [(operand(1), Expression::from(Constant::Boolean(true)))],
        Some(Expression::from(Constant::Boolean(false))),
    );
    assert_simplified_sql(true_else_false_unknown.clone(), r#"COALESCE("c1", FALSE)"#);
    assert_aggressive_sql(true_else_false_unknown, r#"COALESCE("c1", FALSE)"#);

    let true_else_false_non_null = Expression::case_when(
        [(non_null.clone(), Expression::from(Constant::Boolean(true)))],
        Some(Expression::from(Constant::Boolean(false))),
    );
    assert_kleene_equivalence(&true_else_false_non_null, &[1]);
    assert_simplified_sql(true_else_false_non_null, "($1::bool)");

    let false_else_true_nullable = Expression::case_when(
        [(safe, Expression::from(Constant::Boolean(false)))],
        Some(Expression::from(Constant::Boolean(true))),
    );
    assert_kleene_equivalence(&false_else_true_nullable, &[]);
    assert_simplified_sql(
        false_else_true_nullable,
        "CASE WHEN ($1::bool) THEN FALSE ELSE TRUE END",
    );

    let false_else_true_non_null = Expression::case_when(
        [(non_null, Expression::from(Constant::Boolean(false)))],
        Some(Expression::from(Constant::Boolean(true))),
    );
    assert_kleene_equivalence(&false_else_true_non_null, &[1]);
    assert_simplified_sql(false_else_true_non_null, "NOT(($1::bool))");
}

#[test]
fn cast_peepholes_and_uuid_round_trips() {
    // parameters and `NULL` keep explicit casts; text constants already emit `::text` and drop
    // redundant casts.
    assert_simplified_sql(
        typed_parameter(1, PostgresType::Uuid, ExpressionNullability::NonNull)
            .cast(PostgresType::Uuid),
        "($1::uuid)",
    );
    assert_simplified_sql(
        Expression::from(Constant::Null).cast(PostgresType::Int4),
        "(NULL::int4)",
    );
    assert_simplified_sql(
        Expression::from(text("foo")).cast(PostgresType::Text),
        "'foo'::text",
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(
            Expression::from(text("foo")).cast(PostgresType::Text),
        ))),
        "to_jsonb('foo'::text)",
    );
    assert_simplified_sql(
        Expression::from(Function::JsonBuildArray(vec![
            Expression::from(text("foo")).cast(PostgresType::Text),
        ])),
        "jsonb_build_array('foo'::text)",
    );

    // Chained `NULL` cast and redundant outer casts collapse.
    assert_simplified_sql(
        Expression::from(Constant::Null)
            .cast(PostgresType::Text)
            .cast(PostgresType::Uuid),
        "(NULL::uuid)",
    );
    assert_simplified_sql(
        Expression::from(text("foo"))
            .cast(PostgresType::Text)
            .cast(PostgresType::Text),
        "'foo'::text",
    );
    assert_simplified_sql(
        typed_parameter(1, PostgresType::Text, ExpressionNullability::Nullable)
            .grouped()
            .cast(PostgresType::Text),
        "($1::text)",
    );

    let uuid_column = Aliased::table(Table::EntityIds).column(&EntityIds::WebId);
    assert_simplified_sql(
        uuid_column.clone().cast(PostgresType::Uuid),
        r#""entity_ids"."web_id""#,
    );

    // UUID round-trips `((uuid::text)::uuid)` and `((uuid_text::uuid)::text)`.
    assert_simplified_sql(
        uuid_column
            .cast(PostgresType::Text)
            .cast(PostgresType::Uuid),
        r#""entity_ids"."web_id""#,
    );
    assert_simplified_sql(
        typed_parameter(1, PostgresType::Uuid, ExpressionNullability::Nullable)
            .cast(PostgresType::Text)
            .cast(PostgresType::Uuid),
        "($1::uuid)",
    );

    let formatted_uuid_text = Expression::from(text(SAMPLE_UUID)).cast(PostgresType::Text);
    assert_eq!(
        formatted_uuid_text.info.r#type,
        ExpressionType::Text {
            format: Some(TextFormat::Uuid),
        }
    );
    assert_simplified_sql(
        formatted_uuid_text
            .cast(PostgresType::Uuid)
            .cast(PostgresType::Text),
        "'550e8400-e29b-41d4-a716-446655440000'::text",
    );
    // canonical uuid text constants round-trip through `(('uuid'::uuid)::text)`.
    assert_simplified_sql(
        Expression::from(text(SAMPLE_UUID))
            .cast(PostgresType::Uuid)
            .cast(PostgresType::Text),
        "'550e8400-e29b-41d4-a716-446655440000'::text",
    );
}

#[test]
fn cast_width_and_collation() {
    // a collation stated on canonical uuid text ends at `uuid`.
    assert_simplified_sql(
        Expression::from(text(SAMPLE_UUID))
            .collate(Collation::C)
            .cast(PostgresType::Uuid)
            .cast(PostgresType::Text),
        r#"((('550e8400-e29b-41d4-a716-446655440000'::text COLLATE "C")::uuid)::text)"#,
    );

    // a cast to `bit(n)` is redundant only for an operand of that width.
    let bit = |width| PostgresType::Bit {
        width: BitWidth::new(width).expect("should be a width `bit` accepts"),
    };
    let bits = typed_parameter(1, bit(3), ExpressionNullability::NonNull);
    assert_simplified_sql(bits.clone().cast(bit(3)), "($1::bit(3))");
    assert_simplified_sql(bits.clone().cast(bit(1)), "(($1::bit(3))::bit(1))");
    // the result of an operator has no width.
    assert_simplified_sql(
        bits.clone().bitwise_and(bits).cast(bit(3)),
        "((($1::bit(3)) & ($1::bit(3)))::bit(3))",
    );
}

#[test]
fn to_json_and_json_extract_text_peepholes() {
    let jsonb_column = Aliased::table(Table::EntityEditions).column(&EntityEditions::Properties);
    let uuid_column = Aliased::table(Table::EntityIds).column(&EntityIds::WebId);
    let text_column = Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl);

    // `ToJson`
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(jsonb_column.clone()))),
        r#""entity_editions"."properties""#,
    );
    // `json_scalar` returns `json`, and `->` on `json` returns `json`.
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(
            jsonb_column.json_scalar().json_extract("key"),
        ))),
        r#"to_jsonb(json_scalar("entity_editions"."properties")->'key')"#,
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(
            Expression::from(Constant::Null).cast(PostgresType::Int4),
        ))),
        "(NULL::jsonb)",
    );

    // `JsonExtractText`
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(text_parameter(1)))).json_extract_text(),
        "($1::text)",
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(text_column))).json_extract_text(),
        r#""ontology_ids"."base_url""#,
    );
    // the text out of `jsonb` has the default collation, whatever the collation of the column.
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(Expression::column(
            Table::OntologyIds.name().into(),
            "base_url",
            &PostgresType::Text,
            ExpressionNullability::NonNull,
            ExpressionCollation::Implicit(Collation::C),
        ))))
        .json_extract_text(),
        r#"((to_jsonb("ontology_ids"."base_url")) #>> '{}'::text[])"#,
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(uuid_column))).json_extract_text(),
        r#"("entity_ids"."web_id"::text)"#,
    );
    assert_simplified_sql(
        Expression::from(Constant::JsonNull).json_extract_text(),
        "(NULL::text)",
    );
    assert_simplified_sql(
        Expression::from(Constant::Null)
            .cast(PostgresType::JsonB)
            .json_extract_text(),
        "(NULL::text)",
    );
}

#[test]
fn json_typeof_peepholes() {
    let uuid_column = Aliased::table(Table::EntityIds).column(&EntityIds::WebId);
    let text_column = Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl);

    assert_simplified_sql(
        Expression::from(Constant::JsonNull).json_typeof(),
        "'null'::text",
    );
    assert_simplified_sql(
        Expression::from(Constant::Null)
            .cast(PostgresType::JsonB)
            .json_typeof(),
        "(NULL::text)",
    );

    let to_json_typeof = |expression: Expression| {
        Expression::from(Function::ToJson(Box::new(expression))).json_typeof()
    };
    assert_simplified_sql(to_json_typeof(non_null_bool(1)), "'boolean'::text");
    assert_simplified_sql(
        to_json_typeof(typed_parameter(
            1,
            PostgresType::Int4,
            ExpressionNullability::NonNull,
        )),
        "'number'::text",
    );
    assert_simplified_sql(
        to_json_typeof(typed_parameter(
            1,
            PostgresType::Int8,
            ExpressionNullability::NonNull,
        )),
        "'number'::text",
    );
    assert_simplified_sql(to_json_typeof(text_column), "'string'::text");
    assert_simplified_sql(to_json_typeof(uuid_column), "'string'::text");

    // Nullable, fallible, `Float8`, and `Numeric` arguments must not fold `jsonb_typeof`.
    assert_simplified_sql(
        to_json_typeof(nullable_bool(1)),
        "jsonb_typeof(to_jsonb(($1::bool)))",
    );
    assert_simplified_sql(
        to_json_typeof(
            typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull)
                .divide(Constant::U32(0)),
        ),
        "jsonb_typeof(to_jsonb(($1::int4) / 0))",
    );
    assert_simplified_sql(
        to_json_typeof(typed_parameter(
            1,
            PostgresType::Float8,
            ExpressionNullability::NonNull,
        )),
        "jsonb_typeof(to_jsonb(($1::float8)))",
    );
    assert_simplified_sql(
        to_json_typeof(typed_parameter(
            1,
            PostgresType::Numeric,
            ExpressionNullability::NonNull,
        )),
        "jsonb_typeof(to_jsonb(($1::numeric)))",
    );
}

#[test]
fn coalesce_type_and_nullability() {
    assert_simplified_sql(
        Expression::from(Constant::Null)
            .cast(PostgresType::Numeric)
            .coalesce(Constant::U32(5))
            .divide(Constant::U32(2)),
        "(5::numeric) / 2",
    );
    assert_simplified_sql(
        Expression::from(Constant::U32(5))
            .coalesce(Expression::from(Constant::Null).cast(PostgresType::Numeric))
            .divide(Constant::U32(2)),
        "(5::numeric) / 2",
    );
    assert_simplified_sql(
        Expression::from(Constant::Null)
            .cast(PostgresType::Uuid)
            .coalesce(typed_parameter(
                1,
                PostgresType::Uuid,
                ExpressionNullability::Nullable,
            )),
        "($1::uuid)",
    );
    assert_simplified_sql(
        typed_parameter(1, PostgresType::Numeric, ExpressionNullability::NonNull)
            .coalesce(Constant::U32(0)),
        "($1::numeric)",
    );

    let nullable_text = typed_parameter(1, PostgresType::Text, ExpressionNullability::Nullable);
    let second_nullable = typed_parameter(2, PostgresType::Text, ExpressionNullability::Nullable);
    let non_null_text = typed_parameter(2, PostgresType::Text, ExpressionNullability::NonNull);

    assert_simplified_sql(nullable_text.clone().coalesce(Constant::Null), "($1::text)");
    assert_simplified_sql(
        nullable_text.clone().coalesce(nullable_text.clone()),
        "($1::text)",
    );
    assert_simplified_sql(
        nullable_text
            .clone()
            .coalesce(non_null_text)
            .coalesce(text("other")),
        "COALESCE(($1::text), ($2::text))",
    );
    assert_simplified_sql(
        nullable_text
            .coalesce(second_nullable.clone())
            .coalesce(second_nullable),
        "COALESCE(($1::text), ($2::text))",
    );

    // a dropped fallback still states the collation of the result.
    assert_simplified_sql(
        Expression::from(text("a"))
            .coalesce(Expression::from(text("y")).collate(Collation::C))
            .less(text_parameter(1)),
        r#"('a'::text COLLATE "C") < ($1::text)"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                Constant::Boolean(false).into(),
                text_parameter(1).collate(Collation::C),
            )],
            Some(text_parameter(2)),
        ),
        r#"(($2::text) COLLATE "C")"#,
    );
    // a collation stated on the argument of `to_jsonb` ends there.
    assert_simplified_sql(
        text_parameter(1)
            .collate(Collation::C)
            .to_jsonb()
            .json_extract_text(),
        r#"((to_jsonb((($1::text) COLLATE "C"))) #>> '{}'::text[])"#,
    );

    // Outer-joined non-null schema columns become nullable and retain `COALESCE`.
    let outer_joined_archived = Aliased::table(Table::EntityEditions)
        .nullable()
        .column(&EntityEditions::Archived);
    assert_simplified_sql(
        outer_joined_archived.coalesce(Constant::Boolean(false)),
        r#"COALESCE("entity_editions"."archived", FALSE)"#,
    );
}

#[test]
fn coalesce_untyped_collation() {
    // the collation stated on an untyped `NULL` applies to the result as well.
    let collated_null = || Expression::from(Constant::Null).collate(Collation::C);
    assert_simplified_sql(
        Expression::from(text("a"))
            .coalesce(collated_null())
            .less(text_parameter(1)),
        r#"('a'::text COLLATE "C") < ($1::text)"#,
    );
    assert_simplified_sql(
        Expression::from(Constant::Null)
            .cast(PostgresType::Text)
            .coalesce(collated_null()),
        r#"((NULL COLLATE "C")::text)"#,
    );
    // Postgres drops the clause when the result is not collatable.
    assert_simplified_sql(collated_null().coalesce(Constant::U32(1)), "1");
    // an argument whose type the AST does not track may be one that takes no `COLLATE`.
    let untyped_column = || Expression::untyped_column(Table::EntityIds.name().into(), "web_id");
    for simplifier in [STRICT, AGGRESSIVE] {
        assert_eq!(
            simplifier
                .simplify_expression(collated_null().coalesce(untyped_column()))
                .transpile_to_string(),
            r#"COALESCE((NULL COLLATE "C"), "entity_ids"."web_id")"#
        );
    }

    // Postgres drops `COLLATE` on an argument resolved to `jsonb`, leaving the dead branch with no
    // collation to pass on.
    let dead_result = Expression::case_when(
        [(
            Constant::Boolean(false).into(),
            Function::JsonTypeof(Box::new(collated_null())).into(),
        )],
        Some(text("a").into()),
    );
    for simplifier in [STRICT, AGGRESSIVE] {
        assert_eq!(
            simplifier
                .simplify_expression(dead_result.clone())
                .transpile_to_string(),
            r#"CASE WHEN FALSE THEN jsonb_typeof((NULL COLLATE "C")) ELSE 'a'::text END"#
        );
    }

    // beside an integer column `COLLATE` is dropped, while beside a text column it applies, giving
    // the two branches different collations even though they name the same operands.
    let beside_first = operand(1)
        .coalesce(collated_null())
        .cast(PostgresType::Text)
        .coalesce(operand(2));
    let beside_second = operand(1)
        .cast(PostgresType::Text)
        .coalesce(operand(2).coalesce(collated_null()));
    let either = Expression::case_when(
        [(Constant::Boolean(true).into(), beside_first)],
        Some(beside_second),
    );
    for simplifier in [STRICT, AGGRESSIVE] {
        assert_eq!(
            simplifier
                .simplify_expression(either.clone())
                .transpile_to_string(),
            concat!(
                r#"CASE WHEN TRUE THEN COALESCE((COALESCE("c1", (NULL COLLATE "C"))::text), "c2") "#,
                r#"ELSE COALESCE(("c1"::text), COALESCE("c2", (NULL COLLATE "C"))) END"#
            )
        );
    }
}

#[test]
fn unary_not_is_null_and_is_not_false_peepholes() {
    assert_simplified_sql(Expression::from(Constant::Boolean(true)).not(), "FALSE");
    assert_simplified_sql(Expression::from(Constant::Boolean(false)).not(), "TRUE");
    assert_simplified_sql(Expression::from(Constant::Null).not(), "(NULL::bool)");

    // `NOT (NOT x)` retains `::bool` on expressions of unknown type, and strips it on concrete
    // boolean expressions.
    assert_simplified_sql(operand(1).not().not(), r#"("c1"::bool)"#);
    assert_simplified_sql(nullable_bool(1).not().not(), "($1::bool)");
    let archived = Aliased::table(Table::EntityEditions).column(&EntityEditions::Archived);
    assert_simplified_sql(
        archived.clone().not().not(),
        r#""entity_editions"."archived""#,
    );

    // `IS NULL` folds constants and error-free `NonNull` / `Null`, and preserves fallible operands.
    assert_simplified_sql(Expression::from(Constant::Null).is_null(), "TRUE");
    assert_simplified_sql(archived.clone().is_null(), "FALSE");
    assert_simplified_sql(archived.clone().is_not_null(), "TRUE");
    let fallible_integer =
        typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull).divide(
            typed_parameter(2, PostgresType::Int4, ExpressionNullability::NonNull),
        );
    assert_simplified_sql(
        fallible_integer.is_null(),
        "($1::int4) / ($2::int4) IS NULL",
    );
    // an aggregate decides the row count of its query.
    assert_simplified_sql(
        Expression::from(Function::Count(None)).is_null(),
        "count(*) IS NULL",
    );

    // a `CASE` result is a `record` value, and stays one without the `CASE`.
    let record = || {
        Expression::row([
            Expression::from(Constant::U32(1)),
            Expression::from(Constant::Null).cast(PostgresType::Int4),
        ])
    };
    assert_simplified_sql(
        Expression::case_when([(Constant::Boolean(true).into(), record())], None).equal(record()),
        "ROW(1, (NULL::int4))::record = ROW(1, (NULL::int4))",
    );

    // a row that is not `NULL` can still hold only `NULL` fields.
    let row = || Expression::row([Expression::from(Constant::Null).cast(PostgresType::Int4)]);
    assert_simplified_sql(
        Expression::any(vec![row().is_null(), row().is_null().not()]),
        "TRUE",
    );
    assert_simplified_sql(
        Expression::all(vec![nullable_bool(1), row().is_null().grouped().not()]),
        "(($1::bool)) AND (ROW((NULL::int4)) IS DISTINCT FROM NULL)",
    );
    assert_parenthesized_sql(
        Expression::from(Constant::Null).not().grouped().not(),
        "NOT(NOT(NULL))",
    );
    assert_parenthesized_sql(
        Expression::from(Constant::Null).not().not().is_null(),
        "(NOT(NOT(NULL))) IS NULL",
    );

    // `IS NOT FALSE`
    let is_not_false = |expression: Expression| {
        Expression::new(ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::IsNotFalse,
            expr: Box::new(expression),
        }))
    };
    assert_simplified_sql(is_not_false(Constant::Boolean(true).into()), "TRUE");
    assert_simplified_sql(is_not_false(Constant::Boolean(false).into()), "FALSE");
    assert_simplified_sql(is_not_false(Constant::Null.into()), "TRUE");
    assert_simplified_sql(is_not_false(archived), r#""entity_editions"."archived""#);
    assert_simplified_sql(is_not_false(non_null_bool(1)), "($1::bool)");
    assert_simplified_sql(is_not_false(cast_bool(1)), "($1::bool) IS NOT FALSE");
}

#[test]
fn binary_comparison_peepholes() {
    let safe_integer = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    assert_simplified_sql(safe_integer.clone().equal(Constant::Null), "(NULL::bool)");
    assert_simplified_sql(
        Expression::from(Constant::Null).less(safe_integer.clone()),
        "(NULL::bool)",
    );
    // Fallible sibling prevents null-propagation from erasing a runtime division error.
    assert_simplified_sql(
        safe_integer
            .divide(Constant::U32(0))
            .equal(Expression::from(Constant::Null)),
        "($1::int4) / 0 = NULL",
    );

    // Boolean, text (`=`/`!=` only), and full-range integer constant comparisons.
    assert_simplified_sql(
        Expression::from(Constant::Boolean(false)).less(Constant::Boolean(true)),
        "TRUE",
    );
    assert_simplified_sql(Expression::from(text("alpha")).equal(text("alpha")), "TRUE");
    assert_simplified_sql(
        Expression::from(text("alpha"))
            .cast(PostgresType::Text)
            .not_equal(text("beta")),
        "TRUE",
    );
    // Locale-sensitive text ordering `<` must never fold statically.
    assert_simplified_sql(
        Expression::from(text("alpha")).less(text("beta")),
        "'alpha'::text < 'beta'::text",
    );
    // a `"C"` collation on either operand orders them by their bytes.
    assert_simplified_sql(
        Expression::from(text("a"))
            .collate(Collation::C)
            .less(text("B")),
        "FALSE",
    );
    assert_simplified_sql(
        Expression::from(text("B")).less(Expression::from(text("a")).collate(Collation::C)),
        "TRUE",
    );
    assert_simplified_sql(
        Expression::from(Constant::I128(-5)).less(Constant::U128(u128::MAX)),
        "TRUE",
    );
    assert_simplified_sql(
        Expression::from(Constant::U32(10))
            .cast(PostgresType::Numeric)
            .greater(Expression::from(Constant::U32(2)).cast(PostgresType::Numeric)),
        "TRUE",
    );

    // `bool_expr = TRUE` and `bool_expr = FALSE`.
    let archived = Aliased::table(Table::EntityEditions).column(&EntityEditions::Archived);
    assert_simplified_sql(
        archived.clone().equal(Constant::Boolean(true)),
        r#""entity_editions"."archived""#,
    );
    assert_simplified_sql(
        archived.equal(Constant::Boolean(false)),
        r#"NOT("entity_editions"."archived")"#,
    );
    assert_simplified_sql(
        nullable_bool(1).equal(Constant::Boolean(true)),
        "($1::bool)",
    );
    assert_simplified_sql(
        Expression::from(Constant::Boolean(false)).equal(nullable_bool(1)),
        "NOT(($1::bool))",
    );
}

#[test]
fn binary_integer_range_bounds() {
    let ordered_integers = [
        Expression::from(Constant::I128(i128::MIN)),
        Expression::from(Constant::I128(-1)),
        Expression::from(Constant::I128(0)),
        Expression::from(Constant::U32(1)),
        Expression::from(Constant::I128(i128::MAX)),
        Expression::from(Constant::U128((i128::MAX as u128) + 1)),
        Expression::from(Constant::U128(u128::MAX)),
    ];
    for [smaller, larger] in ordered_integers.array_windows() {
        assert_simplified_sql(smaller.clone().less(larger.clone()), "TRUE");
        assert_simplified_sql(larger.clone().less(smaller.clone()), "FALSE");
    }
    assert_simplified_sql(
        Expression::from(Constant::I128(i128::from(i32::MIN)))
            .cast(PostgresType::Int4)
            .less(Expression::from(Constant::I128(i128::from(i32::MAX))).cast(PostgresType::Int4)),
        "TRUE",
    );
    assert_simplified_sql(
        Expression::from(Constant::I128(i128::from(i32::MAX) + 1))
            .cast(PostgresType::Int4)
            .greater(Constant::U32(0)),
        "(2147483648::int4) > 0",
    );
    assert_simplified_sql(
        Expression::from(Constant::I128(i128::from(i32::MIN) - 1))
            .cast(PostgresType::Int4)
            .less(Constant::U32(0)),
        "((-2147483649)::int4) < 0",
    );
    assert_simplified_sql(
        Expression::from(Constant::I128(i128::from(i64::MIN)))
            .cast(PostgresType::Int8)
            .less(Expression::from(Constant::I128(i128::from(i64::MAX))).cast(PostgresType::Int8)),
        "TRUE",
    );
    assert_simplified_sql(
        Expression::from(Constant::I128(i128::from(i64::MAX) + 1))
            .cast(PostgresType::Int8)
            .greater(Constant::U32(0)),
        "(9223372036854775808::int8) > 0",
    );
    assert_simplified_sql(
        Expression::from(Constant::I128(i128::from(i64::MIN) - 1))
            .cast(PostgresType::Int8)
            .less(Constant::U32(0)),
        "((-9223372036854775809)::int8) < 0",
    );
}

#[test]
fn parenthesize_precedence_and_associativity() {
    let first = operand(1);
    let second = operand(2);
    let third = operand(3);

    assert_parenthesized_sql(
        first.clone().subtract(second.clone().add(third.clone())),
        r#""c1" - ("c2" + "c3")"#,
    );
    assert_parenthesized_sql(
        first
            .clone()
            .grouped()
            .subtract(second.clone())
            .grouped()
            .add(third.clone()),
        r#""c1" - "c2" + "c3""#,
    );
    assert_parenthesized_sql(
        first.clone().divide(second.clone().multiply(third.clone())),
        r#""c1" / ("c2" * "c3")"#,
    );
    assert_parenthesized_sql(
        first.clone().add(second.clone()).collate(Collation::C),
        r#"(("c1" + "c2") COLLATE "C")"#,
    );
    assert_parenthesized_sql(
        first.clone().add(second.clone()).cast(PostgresType::Int8),
        r#"(("c1" + "c2")::int8)"#,
    );
    assert_parenthesized_sql(
        first.clone().negate().cast(PostgresType::Int8),
        r#"((-("c1"))::int8)"#,
    );

    // Generic operators (`%left Op`) and bitwise operators.
    assert_parenthesized_sql(
        first
            .clone()
            .bitwise_or(second.clone())
            .bitwise_and(third.clone()),
        r#""c1" | "c2" & "c3""#,
    );
    assert_parenthesized_sql(
        first
            .clone()
            .bitwise_and(second.clone().bitwise_or(third.clone())),
        r#""c1" & ("c2" | "c3")"#,
    );
    assert_parenthesized_sql(
        first.clone().bitwise_not().add(second.clone()),
        r#"(~("c1")) + "c2""#,
    );
    assert_parenthesized_sql(
        first
            .clone()
            .json_extract("outer")
            .json_extract_as_text("inner"),
        r#""c1"->'outer'->>'inner'"#,
    );
    let jsonb = |index| typed_parameter(index, PostgresType::JsonB, ExpressionNullability::NonNull);
    assert_parenthesized_sql(
        jsonb(1).concatenate(jsonb(2)).json_extract("key"),
        "($1::jsonb) || ($2::jsonb)->'key'",
    );
    assert_parenthesized_sql(
        first
            .clone()
            .contains(second.clone().add(third).cast(PostgresType::TimestampTz)),
        r#""c1" @> (("c2" + "c3")::timestamptz)"#,
    );

    // `%nonassoc` comparisons, `IS NULL`, `IS NOT NULL`, `NOT`, and `= ANY(...)`.
    assert_parenthesized_sql(
        first
            .clone()
            .equal(second.clone())
            .equal(Constant::Boolean(true)),
        r#"("c1" = "c2") = TRUE"#,
    );
    assert_parenthesized_sql(
        first.clone().equal(second.clone()).is_null(),
        r#""c1" = "c2" IS NULL"#,
    );
    assert_parenthesized_sql(
        first.clone().equal(second.clone()).is_not_null(),
        r#""c1" = "c2" IS NOT NULL"#,
    );
    assert_parenthesized_sql(
        first.clone().not().equal(Constant::Boolean(false)),
        r#"(NOT("c1")) = FALSE"#,
    );
    let direct_types =
        Aliased::table(Table::EntityEditionCache).column(&EntityEditionCache::DirectTypes);
    assert_parenthesized_sql(
        first.clone().r#in(direct_types.clone().grouped()),
        r#""c1" = ANY("entity_edition_cache"."direct_types")"#,
    );
    assert_parenthesized_sql(
        second.clone().equal(first.clone().r#in(direct_types)),
        r#""c2" = ("c1" = ANY("entity_edition_cache"."direct_types"))"#,
    );
    assert_parenthesized_sql(
        first.ends_with(second.equal(text("x"))),
        r#"right("c1", length(("c2" = 'x'::text))) = ("c2" = 'x'::text)"#,
    );
}

#[test]
fn parenthesize_self_delimited_forms_and_scalar_subqueries() {
    let scalar_select = || {
        Expression::new(ExpressionKind::Select(Box::new(SelectStatement::from(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(Constant::U32(1))])
                .build(),
        ))))
    };

    assert_parenthesized_sql(scalar_select(), "(SELECT 1)");
    assert_parenthesized_sql(scalar_select().equal(Constant::U32(1)), "(SELECT 1) = 1");
    assert_parenthesized_sql(
        Expression::new(ExpressionKind::FieldAccess {
            expr: Box::new(operand(1).grouped()),
            field: "filter".into(),
        }),
        r#"("c1")."filter""#,
    );
    assert_parenthesized_sql(
        Expression::new(ExpressionKind::FieldAccess {
            expr: Box::new(scalar_select()),
            field: "filter".into(),
        }),
        r#"((SELECT 1))."filter""#,
    );
    assert_parenthesized_sql(
        operand(1)
            .grouped()
            .array_element(NonZero::new(1).expect("non-zero index")),
        r#"("c1")[1]"#,
    );
    assert_parenthesized_sql(
        operand(1).grouped().json_extract_text(),
        r#"(("c1") #>> '{}'::text[])"#,
    );

    let statement = Statement::from(SelectClause::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(scalar_select())])
            .build(),
    ));
    assert_eq!(
        Parenthesizer::parenthesize_statement(statement).transpile_to_string(),
        "SELECT (SELECT 1)"
    );
    let select_statement = SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(
                Parenthesizer
                    .fold_expression(operand(1).grouped())
                    .unwrap_or_else(|never| match never {}),
            )])
            .build(),
    );
    assert_eq!(
        Parenthesizer::parenthesize_select_statement(select_statement).transpile_to_string(),
        r#"SELECT "c1""#
    );
}

#[test]
fn in_subquery_forms() {
    let integer = || typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    let array = |value: u32| {
        Expression::array_literal([Expression::from(Constant::U32(value))], PostgresType::Int4)
    };
    let select = |expression: Expression| {
        SelectStatement::from(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(expression)])
                .build(),
        )
    };

    // a scalar subquery left by a collapsed `CASE` stays one array rather than a set of rows.
    assert_simplified_sql(
        integer().r#in(Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                Expression::select(select(array(1))).grouped(),
            )],
            Some(array(2)),
        )),
        "($1::int4) = ANY((SELECT ARRAY[1]::int4[])::anyarray)",
    );

    let membership = integer().equal(Constant::U32(1)).grouped().r#in(select(
        Expression::from(Constant::Boolean(true)).not().not(),
    ));
    assert_simplified_sql(membership, "(($1::int4) = 1) = ANY(SELECT TRUE)");
    assert_simplified_sql(
        Expression::row([integer().grouped(), integer().grouped()]).r#in(select(integer())),
        "ROW(($1::int4), ($1::int4)) = ANY(SELECT ($1::int4))",
    );
}

#[test]
fn case_when_collapsed_type_promotion() {
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(true).into(), Constant::U32(1).into())],
            Some(Expression::from(Constant::U32(2)).cast(PostgresType::Float8)),
        )
        .divide(Constant::U32(2)),
        "(1::float8) / 2",
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                Expression::from(Constant::U32(1)).cast(PostgresType::Int4),
            )],
            Some(Expression::from(Constant::U32(2)).cast(PostgresType::Int8)),
        ),
        "(1::int8)",
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                Expression::from(Constant::U32(1)).cast(PostgresType::Int8),
            )],
            Some(Expression::from(Constant::U32(2)).cast(PostgresType::Numeric)),
        ),
        "((1::int8)::numeric)",
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                typed_parameter(
                    1,
                    PostgresType::Array(Box::new(PostgresType::Int4)),
                    ExpressionNullability::NonNull,
                ),
            )],
            Some(typed_parameter(
                2,
                PostgresType::Array(Box::new(PostgresType::Int8)),
                ExpressionNullability::NonNull,
            )),
        ),
        "(($1::int4[])::int8[])",
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                Constant::I128(i128::from(i64::MAX)).into(),
            )],
            Some(Expression::from(Constant::U32(2)).cast(PostgresType::Numeric)),
        ),
        "(9223372036854775807::numeric)",
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                Expression::from(Constant::U32(1)).cast(PostgresType::Numeric),
            )],
            Some(Expression::from(Constant::U32(2)).cast(PostgresType::Float8)),
        ),
        "((1::numeric)::float8)",
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(Expression::case_when(
            [(Constant::Boolean(true).into(), text("foo").into())],
            Some(text("bar").into()),
        )))),
        "to_jsonb('foo'::text)",
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(Expression::case_when(
            [(
                Constant::Boolean(true).into(),
                Expression::from(text("foo")).collate(Collation::C),
            )],
            Some(text("bar").into()),
        )))),
        "to_jsonb(('foo'::text COLLATE \"C\"))",
    );
    assert_simplified_sql(
        Expression::from(Function::ToJson(Box::new(Expression::case_when(
            [(Constant::Boolean(true).into(), text_parameter(1))],
            Some(Expression::from(text("bar")).cast(PostgresType::Text)),
        )))),
        "to_jsonb(($1::text))",
    );
}

#[test]
fn case_when_typed_else_null() {
    // typed `ELSE NULL` takes part in the result type.
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(true).into(), Constant::U32(1).into())],
            Some(Expression::from(Constant::Null).cast(PostgresType::Int8)),
        ),
        "(1::int8)",
    );
    assert_simplified_sql(
        Expression::case_when(
            [(
                nullable_bool(2),
                typed_parameter(1, PostgresType::Int4, ExpressionNullability::Nullable),
            )],
            Some(Expression::from(Constant::Null).cast(PostgresType::Numeric)),
        ),
        "CASE WHEN ($2::bool) THEN ($1::int4) ELSE (NULL::numeric) END",
    );
}

#[test]
fn case_when_surviving_type_preservation() {
    let flag_first = nullable_bool(1);
    let flag_second = nullable_bool(2);
    let flag_third = nullable_bool(3);

    assert_simplified_sql(
        Expression::case_when(
            [
                (
                    Constant::Boolean(false).into(),
                    Expression::from(Constant::U32(2)).cast(PostgresType::Float8),
                ),
                (flag_first.clone(), Constant::U32(1).into()),
            ],
            Some(Constant::U32(3).into()),
        )
        .divide(Constant::U32(2)),
        "CASE WHEN ($1::bool) THEN (1::float8) ELSE 3 END / 2",
    );
    assert_simplified_sql(
        Expression::case_when(
            [
                (flag_first.clone(), Constant::U32(1).into()),
                (
                    flag_second,
                    Expression::from(Constant::Null).cast(PostgresType::Numeric),
                ),
            ],
            None,
        )
        .divide(Constant::U32(2)),
        "CASE WHEN ($1::bool) THEN (1::numeric) END / 2",
    );
    assert_simplified_sql(
        Expression::case_when(
            [
                (
                    flag_first,
                    typed_parameter(2, PostgresType::Uuid, ExpressionNullability::Nullable),
                ),
                (
                    flag_third,
                    Expression::from(Constant::Null).cast(PostgresType::Uuid),
                ),
            ],
            None,
        ),
        "CASE WHEN ($1::bool) THEN ($2::uuid) END",
    );
}

#[test]
fn collate_coalesce_and_polymorphic_json_text_preservation() {
    let to_json = |expression: Expression| Expression::from(Function::ToJson(Box::new(expression)));

    assert_simplified_sql(
        to_json(
            Expression::from(text("foo"))
                .collate(Collation::C)
                .cast(PostgresType::Text),
        ),
        "to_jsonb(('foo'::text COLLATE \"C\"))",
    );
    assert_simplified_sql(
        to_json(
            Expression::from(Constant::Null)
                .collate(Collation::C)
                .cast(PostgresType::Text),
        ),
        "to_jsonb(((NULL COLLATE \"C\")::text))",
    );
    assert_simplified_sql(
        to_json(operand(1).collate(Collation::C).cast(PostgresType::Text)),
        r#"to_jsonb((("c1" COLLATE "C")::text))"#,
    );
    assert_simplified_sql(
        Expression::from(text("foo"))
            .cast(PostgresType::Text)
            .collate(Collation::C)
            .cast(PostgresType::Text),
        "('foo'::text COLLATE \"C\")",
    );

    // `COALESCE` over a text constant and an untyped `NULL` resolves to `text`.
    assert_simplified_sql(
        to_json(Expression::from(text("foo")).coalesce(Constant::Null)),
        "to_jsonb('foo'::text)",
    );
    assert_simplified_sql(
        to_json(Expression::from(Constant::Null).coalesce(text("foo"))),
        "to_jsonb('foo'::text)",
    );
    assert_simplified_sql(
        to_json(
            Expression::from(text("foo"))
                .collate(Collation::C)
                .coalesce(Constant::Null),
        ),
        "to_jsonb(('foo'::text COLLATE \"C\"))",
    );
    assert_simplified_sql(
        to_json(Expression::from(text("foo")).coalesce(text("foo"))),
        "to_jsonb('foo'::text)",
    );

    // polymorphic JSON builders accept folded `jsonb_typeof` text constants directly.
    let text_column = Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl);
    assert_simplified_sql(
        to_json(Expression::from(Constant::JsonNull).json_typeof()),
        "to_jsonb('null'::text)",
    );
    assert_simplified_sql(
        Expression::from(Function::JsonBuildArray(vec![
            to_json(text_column.clone()).json_typeof(),
        ])),
        "jsonb_build_array('string'::text)",
    );
    assert_simplified_sql(
        Expression::json_build_object([(text("kind").into(), to_json(text_column).json_typeof())]),
        "jsonb_build_object('kind'::text, 'string'::text)",
    );
}

#[test]
fn opaque_ast_unknown_expressions_avoid_spurious_casts() {
    let untyped_column = || Expression::untyped_column(Table::EntityIds.name().into(), "web_id");
    let ln_unknown = || Expression::from(Function::Ln(Box::new(untyped_column())));

    // a typed branch takes part in a result type that a branch of unknown type leaves
    // undetermined, and no cast restores it.
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(true).into(), ln_unknown())],
            Some(Constant::U32(1).into()),
        ),
        r#"CASE WHEN TRUE THEN ln("entity_ids"."web_id") ELSE 1 END"#,
    );
    let non_null_column = || {
        let mut column = untyped_column();
        column.info.nullability = ExpressionNullability::NonNull;

        column
    };
    assert_simplified_sql(
        non_null_column().coalesce(Constant::U32(1)),
        r#"COALESCE("entity_ids"."web_id", 1)"#,
    );
    assert_simplified_sql(
        non_null_column().coalesce(Constant::Null),
        r#""entity_ids"."web_id""#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(false).into(), untyped_column())],
            Some(ln_unknown()),
        ),
        r#"CASE WHEN FALSE THEN "entity_ids"."web_id" ELSE ln("entity_ids"."web_id") END"#,
    );
    // the same expression has the same type.
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(false).into(), untyped_column())],
            Some(untyped_column()),
        ),
        r#""entity_ids"."web_id""#,
    );
    assert_simplified_sql(
        Expression::case_when([(Constant::Boolean(true).into(), ln_unknown())], None),
        r#"ln("entity_ids"."web_id")"#,
    );
    assert_simplified_sql(
        ln_unknown().coalesce(Constant::Null),
        r#"ln("entity_ids"."web_id")"#,
    );
    assert_simplified_sql(
        Expression::from(Constant::Null).coalesce(ln_unknown()),
        r#"ln("entity_ids"."web_id")"#,
    );
    assert_simplified_sql(
        untyped_column().coalesce(Constant::Null),
        r#""entity_ids"."web_id""#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [(Constant::Boolean(true).into(), untyped_column())],
            Some(Expression::from(Constant::Null).cast(PostgresType::Uuid)),
        ),
        r#"CASE WHEN TRUE THEN "entity_ids"."web_id" ELSE (NULL::uuid) END"#,
    );
}

#[test]
fn case_when_undetermined_unresolved_results() {
    let untyped_column = || Expression::untyped_column(Table::EntityIds.name().into(), "web_id");

    // Postgres resolves the type from the results in order, `ELSE` first.
    let uuid = |index| typed_parameter(index, PostgresType::Uuid, ExpressionNullability::Nullable);
    let null_of = |r#type| Expression::from(Constant::Null).cast(r#type);
    let unchanged = [
        Expression::case_when([(Constant::Boolean(false).into(), untyped_column())], None),
        // a row has a known type and no cast that restores it.
        Expression::case_when(
            [(
                Constant::Boolean(false).into(),
                Expression::row([Constant::U32(1).into(), null_of(PostgresType::Int4)]),
            )],
            None,
        ),
        Expression::case_when(
            [
                (Constant::Boolean(false).into(), Constant::U32(1).into()),
                (nullable_bool(1), untyped_column()),
                (nullable_bool(2), Constant::U32(1).into()),
            ],
            None,
        ),
        Expression::case_when(
            [
                (nullable_bool(1), untyped_column()),
                (nullable_bool(1), Constant::U32(1).into()),
            ],
            None,
        ),
        Expression::case_when(
            [
                (nullable_bool(1), Constant::U32(1).into()),
                (Constant::Boolean(true).into(), untyped_column()),
            ],
            Some(Constant::U32(1).into()),
        ),
        Expression::case_when(
            [
                (Constant::Boolean(true).into(), Constant::U32(1).into()),
                (nullable_bool(1), untyped_column()),
            ],
            None,
        ),
        Expression::case_when(
            [
                (nullable_bool(1), untyped_column()),
                (nullable_bool(2), null_of(PostgresType::Int8)),
            ],
            None,
        ),
        Expression::case_when(
            [
                (nullable_bool(1), untyped_column()),
                (nullable_bool(2), uuid(3)),
            ],
            Some(null_of(PostgresType::Uuid)),
        ),
        // a nested `CASE` resolves a type of its own.
        Expression::case_when(
            [(nullable_bool(1), Constant::U32(1).into())],
            Some(Expression::case_when(
                [(nullable_bool(2), untyped_column())],
                None,
            )),
        ),
        Expression::case_when(
            [(nullable_bool(1), Constant::U32(1).into())],
            Some(Expression::case_when(
                [(nullable_bool(2), untyped_column())],
                Some(Constant::U32(1).into()),
            )),
        ),
    ];
    for expression in unchanged {
        let sql = expression.transpile_to_string();
        assert_simplified_sql(expression, &sql);
    }
}

#[test]
fn case_when_undetermined_resolved_results() {
    let untyped_column = || Expression::untyped_column(Table::EntityIds.name().into(), "web_id");
    let uuid = |index| typed_parameter(index, PostgresType::Uuid, ExpressionNullability::Nullable);
    let null_of = |r#type| Expression::from(Constant::Null).cast(r#type);

    // a result is dropped when an earlier result has its type.
    assert_simplified_sql(
        Expression::case_when(
            [
                (nullable_bool(1), Constant::U32(1).into()),
                (nullable_bool(2), untyped_column()),
                (Constant::Boolean(false).into(), Constant::U32(2).into()),
            ],
            None,
        ),
        r#"CASE WHEN ($1::bool) THEN 1 WHEN ($2::bool) THEN "entity_ids"."web_id" END"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [
                (nullable_bool(1), Constant::U32(1).into()),
                (nullable_bool(2), untyped_column()),
                (nullable_bool(3), untyped_column()),
            ],
            None,
        ),
        r#"CASE WHEN ($1::bool) THEN 1 WHEN ((($2::bool)) OR (($3::bool))) THEN "entity_ids"."web_id" END"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [
                (non_null_bool(1), untyped_column()),
                (non_null_bool(1).not(), untyped_column()),
            ],
            Some(Constant::U32(1).into()),
        ),
        r#"CASE WHEN TRUE THEN "entity_ids"."web_id" ELSE 1 END"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [
                (nullable_bool(1), Constant::U32(1).into()),
                (Constant::Boolean(true).into(), untyped_column()),
            ],
            Some(untyped_column()),
        ),
        r#"CASE WHEN ($1::bool) THEN 1 ELSE "entity_ids"."web_id" END"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [(nullable_bool(1), Constant::U32(1).into())],
            Some(Expression::case_when(
                [(nullable_bool(2), Constant::Null.into())],
                Some(untyped_column()),
            )),
        ),
        r#"CASE WHEN ($1::bool) THEN 1 WHEN ($2::bool) THEN NULL ELSE "entity_ids"."web_id" END"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [(nullable_bool(1), Constant::Null.into())],
            Some(Expression::case_when(
                [(nullable_bool(2), untyped_column())],
                None,
            )),
        ),
        r#"CASE WHEN ($1::bool) THEN NULL WHEN ($2::bool) THEN "entity_ids"."web_id" END"#,
    );
    assert_simplified_sql(
        Expression::case_when(
            [
                (nullable_bool(1), uuid(3)),
                (nullable_bool(2), untyped_column()),
            ],
            Some(null_of(PostgresType::Uuid)),
        ),
        r#"CASE WHEN ($1::bool) THEN ($3::uuid) WHEN ($2::bool) THEN "entity_ids"."web_id" END"#,
    );
}

#[test]
fn compact_dropped_parameters() {
    let parameter =
        |index| typed_parameter(index, PostgresType::Int4, ExpressionNullability::NonNull);
    let dropped = |index| {
        Expression::any(vec![
            Constant::Boolean(true).into(),
            parameter(index).equal(Constant::U32(1)),
        ])
    };

    let mut expression = STRICT.simplify_expression(Expression::all(vec![
        dropped(1),
        parameter(4).equal(parameter(2)),
        dropped(3),
        parameter(2).equal(Constant::U32(2)),
    ]));
    assert_eq!(
        expression.transpile_to_string(),
        "(($4::int4) = ($2::int4)) AND (($2::int4) = 2)"
    );

    let retained = ParameterCompactor::compact_expression(&mut expression);
    assert_eq!(
        expression.transpile_to_string(),
        "(($2::int4) = ($1::int4)) AND (($1::int4) = 2)"
    );
    assert_eq!(
        retained.retain(["a", "b", "c", "d"]).collect::<Vec<_>>(),
        ["b", "d"]
    );
}

#[test]
fn compact_statement_parameters() {
    let subquery = SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(text_parameter(3))])
            .from(FromItem::table(Table::OntologyIds).build())
            .build(),
    );
    let select = || {
        SelectStatement::from(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(text_parameter(7))])
                .where_clause(Expression::exists(subquery.clone()))
                .build(),
        )
    };
    let expected = "SELECT ($2::text)\nWHERE EXISTS (SELECT ($1::text)\nFROM \"ontology_ids\")";

    let mut select_statement = select();
    let retained = ParameterCompactor::compact_select_statement(&mut select_statement);
    assert_eq!(select_statement.transpile_to_string(), expected);
    assert_eq!(retained.retain(1..=8).collect::<Vec<_>>(), [3, 7]);

    let mut statement = Statement::Select(select());
    let retained = ParameterCompactor::compact_statement(&mut statement);
    assert_eq!(statement.transpile_to_string(), expected);
    assert_eq!(retained.retain(1..=8).collect::<Vec<_>>(), [3, 7]);

    // already-compact parameters keep their indices.
    let retained = ParameterCompactor::compact_statement(&mut statement);
    assert_eq!(statement.transpile_to_string(), expected);
    assert_eq!(retained.retain(["a", "b"]).collect::<Vec<_>>(), ["a", "b"]);

    let mut constant = Expression::from(Constant::Boolean(true));
    let retained = ParameterCompactor::compact_expression(&mut constant);
    assert_eq!(retained.retain(["a", "b"]).count(), 0);
}

#[test]
fn aggressive_drops_fallible_operands() {
    let first = nullable_bool(1);
    let non_null = non_null_bool(1);
    let fallible = || {
        text_parameter(2)
            .cast(PostgresType::Int4)
            .greater(Constant::U32(0))
    };
    let fallible_integer = || {
        typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull).divide(
            typed_parameter(2, PostgresType::Int4, ExpressionNullability::NonNull),
        )
    };

    // annihilator and complement.
    assert_aggressive_sql(
        Expression::all(vec![fallible(), Constant::Boolean(false).into()]),
        "FALSE",
    );
    assert_aggressive_sql(
        Expression::any(vec![fallible(), Constant::Boolean(true).into()]),
        "TRUE",
    );
    assert_aggressive_sql(
        Expression::all(vec![non_null.clone(), non_null.not(), fallible()]),
        "FALSE",
    );

    // absorption.
    assert_aggressive_sql(
        Expression::all(vec![
            first.clone(),
            Expression::any(vec![first, fallible()]),
        ]),
        "($1::bool)",
    );

    // trailing arm matching `ELSE`.
    assert_aggressive_sql(
        Expression::case_when(
            [(fallible(), Expression::from(Constant::U32(0)))],
            Some(Expression::from(Constant::U32(0))),
        ),
        "0",
    );

    // `IS NULL`, `NULL` comparison and `jsonb_typeof`.
    assert_aggressive_sql(fallible_integer().is_null(), "FALSE");
    assert_aggressive_sql(
        Expression::from(Constant::Null).equal(fallible_integer()),
        "(NULL::bool)",
    );
    assert_aggressive_sql(
        Function::JsonTypeof(Box::new(
            Function::ToJson(Box::new(fallible_integer())).into(),
        ))
        .into(),
        "'number'::text",
    );

    // an aggregate decides the row count of its query in both modes.
    assert_aggressive_sql(
        Expression::from(Function::Count(None)).is_null(),
        "count(*) IS NULL",
    );
}

#[test]
fn aggressive_keeps_fallible_operands_guarded() {
    let first = nullable_bool(1);
    let second = nullable_bool(2);
    let fallible = || {
        text_parameter(3)
            .cast(PostgresType::Uuid)
            .equal(text_parameter(4).cast(PostgresType::Uuid))
    };

    // each rewrite would evaluate the fallible operand on rows where the original skips it.
    let guarded = [
        Expression::any(vec![
            Expression::all(vec![first.clone(), fallible()]),
            Expression::all(vec![second, fallible()]),
        ]),
        Expression::case_when(
            [(
                first.clone(),
                Expression::case_when([(fallible(), Expression::from(Constant::U32(1)))], None),
            )],
            None,
        ),
        Expression::case_when(
            [
                (first, Expression::from(Constant::U32(1))),
                (fallible(), Expression::from(Constant::U32(1))),
            ],
            None,
        ),
    ];
    for expression in guarded {
        let sql = Parenthesizer::parenthesize_expression(expression.clone()).transpile_to_string();
        assert_aggressive_sql(expression, &sql);
    }
}

#[test]
fn aggressive_restates_collation() {
    let untyped_column = || Expression::untyped_column(Table::EntityIds.name().into(), "web_id");
    let collated = || {
        Expression::from(Constant::Null)
            .cast(PostgresType::Text)
            .collate(Collation::C)
    };

    // the collation stated on a dropped result is restated on a result of the shared type.
    assert_aggressive_sql(
        collated().coalesce(untyped_column()),
        r#"("entity_ids"."web_id" COLLATE "C")"#,
    );
    assert_aggressive_sql(
        Expression::case_when(
            [
                (Constant::Boolean(false).into(), collated()),
                (nullable_bool(1), untyped_column()),
            ],
            Some(untyped_column()),
        ),
        r#"("entity_ids"."web_id" COLLATE "C")"#,
    );
}

#[test]
fn aggressive_shares_undetermined_result_type() {
    let untyped_column = || Expression::untyped_column(Table::EntityIds.name().into(), "web_id");
    let uuid = |index| typed_parameter(index, PostgresType::Uuid, ExpressionNullability::Nullable);
    let null_of = |r#type| Expression::from(Constant::Null).cast(r#type);

    // a typed result is dropped while another typed result stays.
    assert_aggressive_sql(
        Expression::case_when(
            [
                (Constant::Boolean(false).into(), Constant::U32(1).into()),
                (nullable_bool(1), untyped_column()),
                (nullable_bool(2), Constant::U32(1).into()),
            ],
            None,
        ),
        r#"CASE WHEN ($1::bool) THEN "entity_ids"."web_id" WHEN ($2::bool) THEN 1 END"#,
    );
    assert_aggressive_sql(
        Expression::case_when(
            [
                (nullable_bool(1), untyped_column()),
                (nullable_bool(1), Constant::U32(1).into()),
            ],
            None,
        ),
        r#"CASE WHEN ($1::bool) THEN "entity_ids"."web_id" END"#,
    );
    assert_aggressive_sql(
        Expression::case_when(
            [
                (nullable_bool(1), Constant::U32(1).into()),
                (Constant::Boolean(true).into(), untyped_column()),
            ],
            Some(Constant::U32(1).into()),
        ),
        r#"CASE WHEN ($1::bool) THEN 1 ELSE "entity_ids"."web_id" END"#,
    );
    assert_aggressive_sql(
        Expression::case_when(
            [
                (Constant::Boolean(true).into(), Constant::U32(1).into()),
                (nullable_bool(1), untyped_column()),
            ],
            None,
        ),
        "1",
    );
    assert_aggressive_sql(
        Expression::case_when(
            [
                (nullable_bool(1), untyped_column()),
                (nullable_bool(2), null_of(PostgresType::Int8)),
            ],
            None,
        ),
        r#"CASE WHEN ($1::bool) THEN "entity_ids"."web_id" END"#,
    );
    assert_aggressive_sql(
        Expression::case_when(
            [
                (nullable_bool(1), untyped_column()),
                (nullable_bool(2), uuid(3)),
            ],
            Some(null_of(PostgresType::Uuid)),
        ),
        r#"CASE WHEN ($1::bool) THEN "entity_ids"."web_id" WHEN ($2::bool) THEN ($3::uuid) END"#,
    );
    assert_aggressive_sql(
        null_of(PostgresType::Int4).coalesce(untyped_column()),
        r#""entity_ids"."web_id""#,
    );

    // a nested `CASE` is flattened.
    assert_aggressive_sql(
        Expression::case_when(
            [(nullable_bool(1), Constant::U32(1).into())],
            Some(Expression::case_when(
                [(nullable_bool(2), untyped_column())],
                Some(Constant::U32(2).into()),
            )),
        ),
        r#"CASE WHEN ($1::bool) THEN 1 WHEN ($2::bool) THEN "entity_ids"."web_id" ELSE 2 END"#,
    );

    // the last typed result stays, as an untyped `NULL` in its place has no type to adopt.
    let unchanged = [
        Expression::case_when([(Constant::Boolean(false).into(), untyped_column())], None),
        Expression::case_when(
            [(
                Constant::Boolean(false).into(),
                Expression::row([Constant::U32(1).into(), null_of(PostgresType::Int4)]),
            )],
            None,
        ),
    ];
    for expression in unchanged {
        let sql = expression.transpile_to_string();
        assert_aggressive_sql(expression, &sql);
    }
}
