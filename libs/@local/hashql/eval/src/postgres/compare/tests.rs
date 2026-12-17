use hash_graph_postgres_store::store::postgres::query::{
    Aliased, Constant, EqualityOperator, Expression, ExpressionNullability, ExpressionType,
    ParameterIndex, Table, TextFormat, Transpile as _, table::EntityIds,
};

use super::{ComparisonOrdering, EqualityOperand, ordering};
use crate::postgres::{
    coerce::{Coerce as _, Numeric},
    types::{NullDomain, ScalarOrderingDomain},
};

const ENTITIES: Aliased<EntityIds> = Aliased::of(Table::EntityIds, "entities");

fn equality(operator: EqualityOperator, left: Expression, right: Expression) -> Expression {
    let unknown = |expression| EqualityOperand {
        expression,
        null: NullDomain::Unknown,
    };

    super::equality(operator, unknown(left), unknown(right))
}

fn parameter(
    index: usize,
    r#type: ExpressionType,
    nullability: ExpressionNullability,
) -> Expression {
    let mut parameter = Expression::parameter(
        ParameterIndex::new(index).expect("should be a parameter index above zero"),
        r#type
            .to_postgres_type()
            .expect("should be a type a parameter can be declared as"),
        nullability,
    );
    parameter.info.r#type = r#type;

    parameter
}

fn entity_uuid() -> Expression {
    ENTITIES.column(&EntityIds::EntityUuid)
}

#[test]
fn equality_uuid_jsonb() {
    let jsonb = |nullability| parameter(1, ExpressionType::JsonB, nullability);

    let nullable = equality(
        EqualityOperator::Equal,
        entity_uuid(),
        jsonb(ExpressionNullability::Nullable),
    );
    assert_eq!(nullable.info.nullability, ExpressionNullability::Nullable);
    assert_eq!(
        nullable.transpile_to_string(),
        "((\"entities\".\"entity_uuid\") = (CASE WHEN (((($1::jsonb)) #>> '{}'::text[])) = \
         ((((CASE WHEN (jsonb_typeof(($1::jsonb)) = 'string'::text) AND \
         (pg_input_is_valid(((($1::jsonb)) #>> '{}'::text[]), 'uuid')) THEN ((($1::jsonb)) #>> \
         '{}'::text[]) END)::uuid))::text) THEN ((CASE WHEN (jsonb_typeof(($1::jsonb)) = \
         'string'::text) AND (pg_input_is_valid(((($1::jsonb)) #>> '{}'::text[]), 'uuid')) THEN \
         ((($1::jsonb)) #>> '{}'::text[]) END)::uuid) END)) AND ((((CASE WHEN (((($1::jsonb)) #>> \
         '{}'::text[])) = ((((CASE WHEN (jsonb_typeof(($1::jsonb)) = 'string'::text) AND \
         (pg_input_is_valid(((($1::jsonb)) #>> '{}'::text[]), 'uuid')) THEN ((($1::jsonb)) #>> \
         '{}'::text[]) END)::uuid))::text) THEN ((CASE WHEN (jsonb_typeof(($1::jsonb)) = \
         'string'::text) AND (pg_input_is_valid(((($1::jsonb)) #>> '{}'::text[]), 'uuid')) THEN \
         ((($1::jsonb)) #>> '{}'::text[]) END)::uuid) END) IS NOT NULL) OR ((($1::jsonb)) IS \
         NULL)))"
    );

    let non_null = equality(
        EqualityOperator::Equal,
        entity_uuid(),
        jsonb(ExpressionNullability::NonNull),
    );
    assert_eq!(non_null.info.nullability, ExpressionNullability::NonNull);
}

#[test]
fn equality_uuid_text_formatted() {
    let formatted = parameter(
        1,
        ExpressionType::Text {
            format: Some(TextFormat::Uuid),
        },
        ExpressionNullability::NonNull,
    );
    let comparison = equality(EqualityOperator::Equal, entity_uuid(), formatted);

    assert_eq!(comparison.info.nullability, ExpressionNullability::NonNull);
    assert_eq!(
        comparison.transpile_to_string(),
        r#"("entities"."entity_uuid") = (((($1::text))::uuid))"#
    );
}

#[test]
fn inequality_uuid_jsonb() {
    let jsonb = |nullability| parameter(1, ExpressionType::JsonB, nullability);

    let nullable = equality(
        EqualityOperator::NotEqual,
        entity_uuid(),
        jsonb(ExpressionNullability::Nullable),
    );
    assert_eq!(nullable.info.nullability, ExpressionNullability::Nullable);
    assert_eq!(
        nullable.transpile_to_string(),
        "CASE WHEN (($1::jsonb)) IS NULL THEN NULL ELSE COALESCE((\"entities\".\"entity_uuid\") \
         != (CASE WHEN (((($1::jsonb)) #>> '{}'::text[])) = ((((CASE WHEN \
         (jsonb_typeof(($1::jsonb)) = 'string'::text) AND (pg_input_is_valid(((($1::jsonb)) #>> \
         '{}'::text[]), 'uuid')) THEN ((($1::jsonb)) #>> '{}'::text[]) END)::uuid))::text) THEN \
         ((CASE WHEN (jsonb_typeof(($1::jsonb)) = 'string'::text) AND \
         (pg_input_is_valid(((($1::jsonb)) #>> '{}'::text[]), 'uuid')) THEN ((($1::jsonb)) #>> \
         '{}'::text[]) END)::uuid) END), TRUE) END"
    );

    let non_null = equality(
        EqualityOperator::NotEqual,
        entity_uuid(),
        jsonb(ExpressionNullability::NonNull),
    );
    assert_eq!(non_null.info.nullability, ExpressionNullability::NonNull);
}

#[test]
fn equality_float8_jsonb() {
    let float = || parameter(1, ExpressionType::Float8, ExpressionNullability::NonNull);
    let jsonb = parameter(2, ExpressionType::JsonB, ExpressionNullability::Nullable);
    let exact = Numeric::coerce(float())
        .into_expression()
        .transpile_to_string();

    assert_eq!(
        equality(EqualityOperator::NotEqual, jsonb, float()).transpile_to_string(),
        format!(
            "CASE WHEN (($2::jsonb)) IS NULL THEN NULL WHEN jsonb_typeof(($2::jsonb)) = \
             'number'::text THEN (((($2::jsonb))::numeric)) != ({exact}) ELSE TRUE END"
        )
    );
}

#[test]
fn equality_integer_jsonb() {
    let jsonb = || parameter(2, ExpressionType::JsonB, ExpressionNullability::NonNull);
    let integer = parameter(1, ExpressionType::Int4, ExpressionNullability::NonNull);

    assert_eq!(
        equality(EqualityOperator::Equal, integer, jsonb()).transpile_to_string(),
        "((($1::int4)) = (CASE WHEN jsonb_typeof(($2::jsonb)) = 'number'::text THEN CASE WHEN \
         (floor((((($2::jsonb))::numeric))) = (((($2::jsonb))::numeric))) AND \
         ((((($2::jsonb))::numeric)) >= ((-2147483648)::numeric)) AND ((((($2::jsonb))::numeric)) \
         <= (2147483647::numeric)) THEN ((((($2::jsonb))::numeric))::int4) END END)) AND ((CASE \
         WHEN jsonb_typeof(($2::jsonb)) = 'number'::text THEN CASE WHEN \
         (floor((((($2::jsonb))::numeric))) = (((($2::jsonb))::numeric))) AND \
         ((((($2::jsonb))::numeric)) >= ((-2147483648)::numeric)) AND ((((($2::jsonb))::numeric)) \
         <= (2147483647::numeric)) THEN ((((($2::jsonb))::numeric))::int4) END END) IS NOT NULL)"
    );
    assert_eq!(
        equality(
            EqualityOperator::Equal,
            Expression::from(Constant::U32(5)),
            jsonb()
        )
        .transpile_to_string(),
        "((5) = (CASE WHEN jsonb_typeof(($2::jsonb)) = 'number'::text THEN \
         ((($2::jsonb))::numeric) END)) AND ((CASE WHEN jsonb_typeof(($2::jsonb)) = \
         'number'::text THEN ((($2::jsonb))::numeric) END) IS NOT NULL)"
    );
}

#[test]
fn equality_disjoint_types() {
    let boolean = parameter(1, ExpressionType::Bool, ExpressionNullability::NonNull);
    let text = parameter(2, ExpressionType::TEXT, ExpressionNullability::NonNull);

    assert_eq!(
        equality(EqualityOperator::Equal, boolean, text).transpile_to_string(),
        "(to_jsonb(($1::bool))) = (to_jsonb(($2::text)))"
    );
}

#[test]
fn ordering_text() {
    let text = |index| parameter(index, ExpressionType::TEXT, ExpressionNullability::NonNull);

    assert_eq!(
        equality(EqualityOperator::Equal, text(1), text(2)).transpile_to_string(),
        "(($1::text)) = (($2::text))"
    );
    assert_eq!(
        ordering(ComparisonOrdering::Less, text(1), text(2), None).transpile_to_string(),
        r#"(((($1::text)) COLLATE "C")) < (((($2::text)) COLLATE "C"))"#
    );
}

#[test]
fn ordering_jsonb() {
    let jsonb = |index| parameter(index, ExpressionType::JsonB, ExpressionNullability::NonNull);

    assert_eq!(
        ordering(ComparisonOrdering::GreaterOrEqual, jsonb(1), jsonb(2), None)
            .transpile_to_string(),
        "CASE WHEN (jsonb_typeof(($1::jsonb)) = 'number'::text) AND (jsonb_typeof(($2::jsonb)) = \
         'number'::text) THEN (((($1::jsonb))::numeric)) >= (((($2::jsonb))::numeric)) WHEN \
         (jsonb_typeof(($1::jsonb)) = 'string'::text) AND (jsonb_typeof(($2::jsonb)) = \
         'string'::text) THEN (((((($1::jsonb)) #>> '{}'::text[])) COLLATE \"C\")) >= \
         (((((($2::jsonb)) #>> '{}'::text[])) COLLATE \"C\")) WHEN (jsonb_typeof(($1::jsonb)) = \
         'boolean'::text) AND (jsonb_typeof(($2::jsonb)) = 'boolean'::text) THEN \
         (((($1::jsonb))::bool)) >= (((($2::jsonb))::bool)) END"
    );
}

#[test]
fn ordering_jsonb_domain() {
    let jsonb = |index| parameter(index, ExpressionType::JsonB, ExpressionNullability::NonNull);
    let ordered = |domain| {
        ordering(
            ComparisonOrdering::LessOrEqual,
            jsonb(1),
            jsonb(2),
            Some(domain),
        )
        .transpile_to_string()
    };

    assert_eq!(
        ordered(ScalarOrderingDomain::Numeric),
        "(CASE WHEN jsonb_typeof(($1::jsonb)) = 'number'::text THEN ((($1::jsonb))::numeric) END) \
         <= (CASE WHEN jsonb_typeof(($2::jsonb)) = 'number'::text THEN ((($2::jsonb))::numeric) \
         END)"
    );
    assert_eq!(
        ordered(ScalarOrderingDomain::Text),
        "(((CASE WHEN jsonb_typeof(($1::jsonb)) = 'string'::text THEN ((($1::jsonb)) #>> \
         '{}'::text[]) END) COLLATE \"C\")) <= (((CASE WHEN jsonb_typeof(($2::jsonb)) = \
         'string'::text THEN ((($2::jsonb)) #>> '{}'::text[]) END) COLLATE \"C\"))"
    );
    assert_eq!(
        ordered(ScalarOrderingDomain::Bool),
        "(CASE WHEN jsonb_typeof(($1::jsonb)) = 'boolean'::text THEN ((($1::jsonb))::bool) END) \
         <= (CASE WHEN jsonb_typeof(($2::jsonb)) = 'boolean'::text THEN ((($2::jsonb))::bool) END)"
    );
}

#[test]
fn ordering_integer_jsonb() {
    let integer = parameter(1, ExpressionType::Int8, ExpressionNullability::NonNull);
    let jsonb = parameter(2, ExpressionType::JsonB, ExpressionNullability::NonNull);

    assert_eq!(
        ordering(ComparisonOrdering::Greater, integer, jsonb, None).transpile_to_string(),
        "(($1::int8)) > (CASE WHEN jsonb_typeof(($2::jsonb)) = 'number'::text THEN \
         ((($2::jsonb))::numeric) END)"
    );
}

#[test]
fn ordering_uuid_text() {
    let text = parameter(1, ExpressionType::TEXT, ExpressionNullability::NonNull);

    assert_eq!(
        ordering(ComparisonOrdering::Less, text, entity_uuid(), None).transpile_to_string(),
        r#"(((($1::text)) COLLATE "C")) < ((((("entities"."entity_uuid")::text)) COLLATE "C"))"#
    );
}

#[test]
fn ordering_disjoint_types() {
    let boolean = parameter(1, ExpressionType::Bool, ExpressionNullability::NonNull);
    let text = parameter(2, ExpressionType::TEXT, ExpressionNullability::NonNull);

    assert_eq!(
        ordering(ComparisonOrdering::Less, boolean, text, None).transpile_to_string(),
        "(NULL::bool)"
    );
}

#[test]
fn equality_untyped_null() {
    let null = || Expression::from(Constant::Null);

    let equal = equality(EqualityOperator::Equal, entity_uuid(), null());
    assert_eq!(equal.info.nullability, ExpressionNullability::Null);
    assert_eq!(equal.transpile_to_string(), "(NULL::bool)");

    let ordered = ordering(ComparisonOrdering::Less, null(), entity_uuid(), None);
    assert_eq!(ordered.info.nullability, ExpressionNullability::Null);
    assert_eq!(ordered.transpile_to_string(), "(NULL::bool)");
}

#[test]
fn comparison_jsonpath() {
    let path = |index| {
        parameter(
            index,
            ExpressionType::JsonPath,
            ExpressionNullability::NonNull,
        )
    };
    let paths = |index| {
        parameter(
            index,
            ExpressionType::Array(Box::new(ExpressionType::JsonPath)),
            ExpressionNullability::NonNull,
        )
    };
    let jsonb = |index| parameter(index, ExpressionType::JsonB, ExpressionNullability::NonNull);

    assert_eq!(
        equality(EqualityOperator::Equal, path(1), path(2)).transpile_to_string(),
        "(to_jsonb(($1::jsonpath))) = (to_jsonb(($2::jsonpath)))"
    );
    assert_eq!(
        equality(EqualityOperator::NotEqual, paths(1), paths(2)).transpile_to_string(),
        "(to_jsonb(($1::jsonpath[]))) != (to_jsonb(($2::jsonpath[])))"
    );
    assert_eq!(
        equality(EqualityOperator::Equal, jsonb(1), path(2)).transpile_to_string(),
        "(($1::jsonb)) = (to_jsonb(($2::jsonpath)))"
    );
    assert_eq!(
        ordering(ComparisonOrdering::Less, path(1), path(2), None).transpile_to_string(),
        "(NULL::bool)"
    );
    assert_eq!(
        ordering(ComparisonOrdering::GreaterOrEqual, path(1), jsonb(2), None).transpile_to_string(),
        "(NULL::bool)"
    );
}

#[test]
fn equality_continuation_null_guard() {
    let continuation = || {
        parameter(
            1,
            ExpressionType::Continuation,
            ExpressionNullability::Nullable,
        )
    };
    let jsonb = || parameter(2, ExpressionType::JsonB, ExpressionNullability::NonNull);

    assert_eq!(
        equality(EqualityOperator::Equal, continuation(), jsonb()).transpile_to_string(),
        "((($1::continuation)) = ((NULL::continuation))) AND (((((NULL::continuation)) IS \
         DISTINCT FROM NULL) OR (((($1::continuation))::text) IS NULL)))"
    );
    assert_eq!(
        equality(EqualityOperator::NotEqual, jsonb(), continuation()).transpile_to_string(),
        "CASE WHEN ((($1::continuation))::text) IS NULL THEN NULL ELSE \
         COALESCE(((NULL::continuation)) != (($1::continuation)), TRUE) END"
    );
}

fn optional(expression: Expression) -> EqualityOperand {
    EqualityOperand {
        expression,
        null: NullDomain::Null,
    }
}

fn draft_id() -> Expression {
    parameter(1, ExpressionType::Uuid, ExpressionNullability::Nullable)
}

#[test]
fn equality_optional_with_null() {
    let null = || optional(Expression::from(Constant::JsonNull));

    let equal = super::equality(EqualityOperator::Equal, optional(draft_id()), null());
    assert_eq!(equal.info.nullability, ExpressionNullability::NonNull);
    assert_eq!(equal.transpile_to_string(), "(($1::uuid)) IS NULL");

    let not_equal = super::equality(EqualityOperator::NotEqual, null(), optional(draft_id()));
    assert_eq!(not_equal.info.nullability, ExpressionNullability::NonNull);
    assert_eq!(not_equal.transpile_to_string(), "(($1::uuid)) IS NOT NULL");

    let path = parameter(1, ExpressionType::JsonB, ExpressionNullability::Nullable);
    assert_eq!(
        super::equality(EqualityOperator::Equal, optional(path), null()).transpile_to_string(),
        "(((($1::jsonb)) IS NULL) OR ((($1::jsonb)) = ('null'::jsonb)))"
    );
}

#[test]
fn equality_optional_with_value() {
    let value = || EqualityOperand {
        expression: parameter(2, ExpressionType::Uuid, ExpressionNullability::NonNull),
        null: NullDomain::Unknown,
    };

    assert_eq!(
        super::equality(EqualityOperator::Equal, optional(draft_id()), value())
            .transpile_to_string(),
        "((($1::uuid)) = (($2::uuid))) AND ((($1::uuid)) IS NOT NULL)"
    );
    assert_eq!(
        super::equality(EqualityOperator::NotEqual, value(), optional(draft_id()))
            .transpile_to_string(),
        "(((($2::uuid)) != (($1::uuid))) OR ((($1::uuid)) IS NULL))"
    );

    let nullable = EqualityOperand {
        expression: parameter(2, ExpressionType::Uuid, ExpressionNullability::Nullable),
        null: NullDomain::Unknown,
    };
    assert_eq!(
        super::equality(EqualityOperator::Equal, optional(draft_id()), nullable)
            .transpile_to_string(),
        "((($1::uuid)) = (($2::uuid))) AND ((((($1::uuid)) IS NOT NULL) OR ((($2::uuid)) IS \
         NULL)))"
    );
}

#[test]
fn equality_optional_pair() {
    let other = || {
        optional(parameter(
            2,
            ExpressionType::Uuid,
            ExpressionNullability::Nullable,
        ))
    };

    assert_eq!(
        super::equality(EqualityOperator::Equal, optional(draft_id()), other())
            .transpile_to_string(),
        "((((($1::uuid)) = (($2::uuid))) AND ((($1::uuid)) IS NOT NULL) AND ((($2::uuid)) IS NOT \
         NULL)) OR (((($1::uuid)) IS NULL) AND ((($2::uuid)) IS NULL)))"
    );
    assert_eq!(
        super::equality(EqualityOperator::NotEqual, optional(draft_id()), other())
            .transpile_to_string(),
        "((((($1::uuid)) != (($2::uuid))) OR ((($1::uuid)) IS NULL) OR ((($2::uuid)) IS NULL))) \
         AND (NOT(((($1::uuid)) IS NULL) AND ((($2::uuid)) IS NULL)))"
    );
}
