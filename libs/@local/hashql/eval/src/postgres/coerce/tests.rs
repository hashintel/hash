use hash_graph_postgres_store::store::postgres::query::{
    Aliased, Constant, Expression, ExpressionInfo, ExpressionKind, ExpressionNullability,
    ExpressionType, Parameter, ParameterIndex, Table, TextFormat, TextLiteral, Transpile as _,
    table::EntityIds,
};

use super::{
    BitwiseInt8, BitwiseNumeric, Bool, Coerce, Float8, Int8, IntegralNumeric, JsonObjectKey, Jsonb,
    JsonbElement, Numeric, Uuid,
};

fn parameter(r#type: ExpressionType, nullability: ExpressionNullability) -> Expression {
    Expression {
        kind: ExpressionKind::Parameter(Parameter {
            index: ParameterIndex::MIN,
            r#type: r#type
                .to_postgres_type()
                .expect("should be a type a parameter can be declared as"),
        }),
        info: ExpressionInfo::new(r#type, nullability),
    }
}

fn text(value: &'static str) -> Expression {
    Expression::from(Constant::Text(
        TextLiteral::new(value).expect("should not contain NUL"),
    ))
}

fn coerce<T>(expression: Expression) -> String
where
    T: Coerce + ?Sized,
{
    T::coerce(expression)
        .into_expression()
        .transpile_to_string()
}

#[test]
fn bool_jsonb() {
    let coerced = Bool::coerce(parameter(
        ExpressionType::JsonB,
        ExpressionNullability::NonNull,
    ))
    .into_expression();

    assert_eq!(coerced.info.nullability, ExpressionNullability::Nullable);
    assert_eq!(
        coerced.transpile_to_string(),
        "CASE WHEN jsonb_typeof(($1::jsonb)) = 'boolean'::text THEN ((($1::jsonb))::bool) END"
    );
}

#[test]
fn bool_or_false() {
    let nullable = Bool::coerce(parameter(
        ExpressionType::JsonB,
        ExpressionNullability::NonNull,
    ))
    .or_false();

    assert_eq!(nullable.info.nullability, ExpressionNullability::NonNull);
    assert_eq!(
        nullable.transpile_to_string(),
        "COALESCE(CASE WHEN jsonb_typeof(($1::jsonb)) = 'boolean'::text THEN \
         ((($1::jsonb))::bool) END, FALSE)"
    );

    let non_null = Bool::coerce(parameter(
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    ))
    .or_false();

    assert_eq!(non_null.transpile_to_string(), "($1::bool)");
}

#[test]
fn int8_jsonb() {
    assert_eq!(
        coerce::<Int8>(parameter(
            ExpressionType::JsonB,
            ExpressionNullability::NonNull
        )),
        "CASE WHEN jsonb_typeof(($1::jsonb)) = 'number'::text THEN CASE WHEN \
         (floor((((($1::jsonb))::numeric))) = (((($1::jsonb))::numeric))) AND \
         ((((($1::jsonb))::numeric)) >= ((-9223372036854775808)::numeric)) AND \
         ((((($1::jsonb))::numeric)) <= (9223372036854775807::numeric)) THEN \
         ((((($1::jsonb))::numeric))::int8) END END"
    );
}

#[test]
fn bitwise_int8_jsonb() {
    assert_eq!(
        coerce::<BitwiseInt8>(parameter(
            ExpressionType::JsonB,
            ExpressionNullability::NonNull
        )),
        "CASE WHEN jsonb_typeof(($1::jsonb)) = 'boolean'::text THEN \
         ((((($1::jsonb))::bool)::int4)::int8) WHEN jsonb_typeof(($1::jsonb)) = 'number'::text \
         THEN CASE WHEN (floor((((($1::jsonb))::numeric))) = (((($1::jsonb))::numeric))) AND \
         ((((($1::jsonb))::numeric)) >= ((-9223372036854775808)::numeric)) AND \
         ((((($1::jsonb))::numeric)) <= (9223372036854775807::numeric)) THEN \
         ((((($1::jsonb))::numeric))::int8) END END"
    );
}

#[test]
fn float8_numeric() {
    assert_eq!(
        coerce::<Float8>(parameter(
            ExpressionType::Numeric,
            ExpressionNullability::NonNull
        )),
        "((CASE WHEN pg_input_is_valid(((($1::numeric))::text), 'float8') THEN ($1::numeric) \
         END)::float8)"
    );
}

#[test]
fn integral_numeric_numeric() {
    assert_eq!(
        coerce::<IntegralNumeric>(parameter(
            ExpressionType::Numeric,
            ExpressionNullability::NonNull
        )),
        "CASE WHEN ((($1::numeric)) != ('NaN'::text::numeric)) AND ((($1::numeric)) != \
         ('Infinity'::text::numeric)) AND ((($1::numeric)) != ('-Infinity'::text::numeric)) AND \
         (floor((($1::numeric))) = (($1::numeric))) THEN (($1::numeric)) END"
    );
}

#[test]
fn bitwise_numeric_bool() {
    assert_eq!(
        coerce::<BitwiseNumeric>(parameter(
            ExpressionType::Bool,
            ExpressionNullability::NonNull
        )),
        "(((($1::bool))::int4)::numeric)"
    );
}

#[test]
fn uuid_text() {
    assert_eq!(
        coerce::<Uuid>(parameter(
            ExpressionType::TEXT,
            ExpressionNullability::NonNull
        )),
        "CASE WHEN (($1::text)) = ((((CASE WHEN pg_input_is_valid(($1::text), 'uuid') THEN \
         ($1::text) END)::uuid))::text) THEN ((CASE WHEN pg_input_is_valid(($1::text), 'uuid') \
         THEN ($1::text) END)::uuid) END"
    );
}

#[test]
fn uuid_text_formatted() {
    let formatted = ExpressionType::Text {
        format: Some(TextFormat::Uuid),
        collation: None,
    };

    assert_eq!(
        coerce::<Uuid>(parameter(formatted, ExpressionNullability::NonNull)),
        "((($1::text))::uuid)"
    );
    assert_eq!(
        coerce::<Uuid>(text("550e8400-e29b-41d4-a716-446655440000")),
        "(('550e8400-e29b-41d4-a716-446655440000'::text)::uuid)"
    );
    assert_eq!(
        coerce::<Uuid>(text("550E8400-E29B-41D4-A716-446655440000")),
        "CASE WHEN ('550E8400-E29B-41D4-A716-446655440000'::text) = ((((CASE WHEN \
         pg_input_is_valid('550E8400-E29B-41D4-A716-446655440000'::text, 'uuid') THEN \
         '550E8400-E29B-41D4-A716-446655440000'::text END)::uuid))::text) THEN ((CASE WHEN \
         pg_input_is_valid('550E8400-E29B-41D4-A716-446655440000'::text, 'uuid') THEN \
         '550E8400-E29B-41D4-A716-446655440000'::text END)::uuid) END"
    );
}

#[test]
fn uuid_jsonb() {
    assert_eq!(
        coerce::<Uuid>(parameter(
            ExpressionType::JsonB,
            ExpressionNullability::NonNull
        )),
        "CASE WHEN (((($1::jsonb)) #>> '{}'::text[])) = ((((CASE WHEN (jsonb_typeof(($1::jsonb)) \
         = 'string'::text) AND (pg_input_is_valid(((($1::jsonb)) #>> '{}'::text[]), 'uuid')) THEN \
         ((($1::jsonb)) #>> '{}'::text[]) END)::uuid))::text) THEN ((CASE WHEN \
         (jsonb_typeof(($1::jsonb)) = 'string'::text) AND (pg_input_is_valid(((($1::jsonb)) #>> \
         '{}'::text[]), 'uuid')) THEN ((($1::jsonb)) #>> '{}'::text[]) END)::uuid) END"
    );
}

#[test]
fn jsonb_float8() {
    let float = || parameter(ExpressionType::Float8, ExpressionNullability::NonNull);
    let exact = coerce::<Numeric>(float());

    assert_eq!(coerce::<JsonbElement>(float()), exact);
    assert_eq!(coerce::<Jsonb>(float()), format!("to_jsonb({exact})"));
}

#[test]
fn jsonb_text_literal() {
    assert_eq!(
        coerce::<Jsonb>(text("archived")),
        "to_jsonb('archived'::text)"
    );
}

#[test]
fn jsonb_untyped() {
    const ENTITIES: Aliased<EntityIds> = Aliased::of(Table::EntityIds, "entities");

    assert_eq!(
        coerce::<Jsonb>(ENTITIES.column(&EntityIds::WebId)),
        "to_jsonb(\"entities\".\"web_id\")"
    );
    assert_eq!(
        coerce::<Jsonb>(Expression::new(ExpressionKind::Row(vec![
            Expression::from(Constant::Boolean(true))
        ]))),
        "to_jsonb(ROW(TRUE))"
    );
    assert_eq!(coerce::<Jsonb>(Expression::from(Constant::Null)), "NULL");
}

#[test]
fn json_object_key_jsonb() {
    assert_eq!(
        coerce::<JsonObjectKey>(parameter(
            ExpressionType::JsonB,
            ExpressionNullability::Nullable
        )),
        "((($1::jsonb)) #>> '{}'::text[])"
    );
}
