use core::num::NonZero;

use crate::store::postgres::query::{
    Aliased, BinaryExpression, BinaryOperator, BitWidth, CatalogType, Collation, ColumnName,
    ColumnReference, Constant, Expression, ExpressionCardinality, ExpressionCollation,
    ExpressionFallibility, ExpressionInfo, ExpressionKind, ExpressionNullability,
    ExpressionReferences, ExpressionType, ExpressionVolatility, Fold, FromItem, Function,
    Identifier, Operator, OperatorName, OrderByClause, ParameterIndex, PostgresType,
    QuantifiedExpression, QuantifiedOperator, SamplePercentage, SamplingMethod, ScalarType,
    SelectClause, SelectExpression, SelectStatement, SetOperator, SimpleSelect, SortBy,
    SortDirection, Table, TableSample, TextFormat, TextLiteral, Transpile as _, WindowDefinition,
    fold, table::OntologyIds,
};

const UUID: TextLiteral =
    TextLiteral::new("550e8400-e29b-41d4-a716-446655440000").expect("should not contain NUL");
const ENTITY: TextLiteral = TextLiteral::new("entity").expect("should not contain NUL");

#[track_caller]
fn assert_fallible(expression: &Expression) {
    assert_eq!(expression.info.fallible, ExpressionFallibility::Fallible);
}

#[track_caller]
fn assert_infallible(expression: &Expression) {
    assert_eq!(expression.info.fallible, ExpressionFallibility::Infallible);
}

/// Info of [`integer`], with every fact besides the type at its lowest value.
const INTEGER: ExpressionInfo = ExpressionInfo {
    r#type: ExpressionType::Int4,
    collation: ExpressionCollation::None,
    nullability: ExpressionNullability::NonNull,
    cardinality: ExpressionCardinality::Unaffected,
    volatility: ExpressionVolatility::Immutable,
    fallible: ExpressionFallibility::Infallible,
    references: ExpressionReferences::Nothing,
};

fn column() -> Expression {
    Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl)
}

/// Column of unknown type, as an operand every operator accepts.
fn unknown(index: usize) -> Expression {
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
    let index = NonZero::new(index).expect("should be a parameter index above zero");

    Expression::parameter(ParameterIndex::from_usize(index), r#type, nullability)
}

fn nullable_bool(index: usize) -> Expression {
    typed_parameter(index, PostgresType::Bool, ExpressionNullability::Nullable)
}

fn text_parameter(index: usize) -> Expression {
    typed_parameter(index, PostgresType::Text, ExpressionNullability::Nullable)
}

fn integer() -> Expression {
    Expression::parameter(
        ParameterIndex::MIN,
        PostgresType::Int4,
        ExpressionNullability::NonNull,
    )
}

fn count(argument: Option<Expression>) -> Expression {
    Expression::from(Function::Count(argument.map(Box::new)))
}

fn select(expression: Expression) -> SelectStatement {
    SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(expression)])
            .from(FromItem::table(Table::OntologyIds).build())
            .build(),
    )
}

#[test]
fn leaf_info() {
    assert_eq!(Expression::from(Constant::U32(1)).info, INTEGER);
    assert_eq!(integer().info, INTEGER);
    assert_eq!(
        unknown(1).info,
        ExpressionInfo {
            r#type: ExpressionType::Unknown,
            collation: ExpressionCollation::Unknown,
            nullability: ExpressionNullability::Nullable,
            references: ExpressionReferences::Column,
            ..INTEGER
        }
    );

    // a `vector` dimension is checked against the bound value.
    let vector = Expression::parameter(
        ParameterIndex::MIN,
        PostgresType::Vector {
            dimensions: Some(3),
        },
        ExpressionNullability::NonNull,
    );
    assert_eq!(
        vector.info,
        ExpressionInfo {
            r#type: ExpressionType::Vector {
                dimensions: Some(3)
            },
            fallible: ExpressionFallibility::Fallible,
            ..INTEGER
        }
    );
}

#[test]
fn operand_info_join() {
    let division = integer().divide(Constant::U32(2));
    assert_fallible(&division);

    // every expression around an operand carries its fallibility and references.
    let guarded = Expression::case_when(
        [(column().is_null(), division.grouped().is_null().not())],
        Some(Constant::Boolean(true).into()),
    );
    assert_eq!(
        guarded.info,
        ExpressionInfo {
            r#type: ExpressionType::Bool,
            fallible: ExpressionFallibility::Fallible,
            references: ExpressionReferences::Column,
            ..INTEGER
        }
    );

    let scalar = Expression::select(select(Constant::U32(1).into()));
    assert_eq!(
        Expression::all(vec![scalar.is_null(), column().is_null()])
            .info
            .volatility,
        ExpressionVolatility::Volatile
    );
}

#[test]
fn column_in_subquery() {
    assert_eq!(
        Expression::exists(select(integer())).info.references,
        ExpressionReferences::Nothing
    );
    assert_eq!(
        Expression::exists(select(column())).info.references,
        ExpressionReferences::Column
    );
    assert_eq!(
        Expression::select(select(column())).info.references,
        ExpressionReferences::Column
    );
    assert_eq!(
        integer().r#in(select(column())).info.references,
        ExpressionReferences::Column
    );

    // a function in `FROM` is not an expression of its own.
    let unnested = Expression::exists(SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(Constant::U32(1))])
            .from(FromItem::function(Function::Unnest(vec![column()])).build())
            .build(),
    ));
    assert_eq!(unnested.info.references, ExpressionReferences::Column);

    // nor does it hide a column beside it.
    let beside = Expression::exists(SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(column())])
            .from(FromItem::function(Function::Unnest(vec![integer()])).build())
            .build(),
    ));
    assert_eq!(beside.info.references, ExpressionReferences::Column);
}

#[test]
fn cardinality_own_query() {
    // an aggregate over no column belongs to the query it is written in.
    assert_eq!(count(None).info.cardinality, ExpressionCardinality::Query);
    assert_eq!(
        count(Some(integer())).info.cardinality,
        ExpressionCardinality::Query
    );
    assert_eq!(
        Expression::from(Function::Unnest(vec![column()]))
            .info
            .cardinality,
        ExpressionCardinality::Query
    );
    // an aggregate called as a window function keeps the row count, and an aggregate among its
    // arguments is still one of the query.
    let window = |call: Expression| call.window(WindowDefinition::builder().build());
    assert_eq!(
        window(count(None)).info.cardinality,
        ExpressionCardinality::Unaffected
    );
    assert_eq!(
        window(count(Some(column()))).info.cardinality,
        ExpressionCardinality::Unaffected
    );
    assert_eq!(
        window(Function::Max(Box::new(count(None))).into())
            .info
            .cardinality,
        ExpressionCardinality::Query
    );

    assert_eq!(
        window(Function::RowNumber.into()).info.cardinality,
        ExpressionCardinality::Unaffected
    );
}

#[test]
fn cardinality_enclosing_query() {
    let over_column = count(Some(column().is_null()));
    assert_eq!(
        over_column.info.cardinality,
        ExpressionCardinality::Enclosing
    );

    // only an aggregate over a column carries over a subquery boundary.
    let subqueries: [fn(SelectStatement) -> Expression; 3] =
        [Expression::exists, Expression::select, |statement| {
            integer().r#in(statement)
        }];
    for subquery in subqueries {
        assert_eq!(
            subquery(select(count(None))).info.cardinality,
            ExpressionCardinality::Unaffected
        );
        assert_eq!(
            subquery(select(Function::Unnest(vec![column()]).into()))
                .info
                .cardinality,
            ExpressionCardinality::Unaffected
        );
        assert_eq!(
            subquery(select(over_column.clone())).info.cardinality,
            ExpressionCardinality::Enclosing
        );
        // and over every further one.
        assert_eq!(
            subquery(select(Expression::exists(select(over_column.clone()))))
                .info
                .cardinality,
            ExpressionCardinality::Enclosing
        );
    }
}

#[test]
fn cardinality_join() {
    const ALL: [ExpressionCardinality; 3] = [
        ExpressionCardinality::Unaffected,
        ExpressionCardinality::Query,
        ExpressionCardinality::Enclosing,
    ];

    for (index, lower) in ALL.into_iter().enumerate() {
        for upper in &ALL[index..] {
            assert_eq!(lower.join(*upper), *upper);
            assert_eq!(upper.join(lower), *upper);
        }
    }

    assert_eq!(
        ALL.map(ExpressionCardinality::enclosing),
        [
            ExpressionCardinality::Unaffected,
            ExpressionCardinality::Unaffected,
            ExpressionCardinality::Enclosing,
        ]
    );
}

#[test]
fn recompute_info_fallible_operand() {
    let mut negation = integer().is_null().not();
    let info = ExpressionInfo {
        r#type: ExpressionType::Bool,
        ..INTEGER
    };
    assert_eq!(negation.info, info);

    let ExpressionKind::Unary(unary) = &mut negation.kind else {
        unreachable!("`not` builds a unary expression")
    };
    *unary.expr = integer().divide(Constant::U32(2)).is_null();
    assert_eq!(negation.info, info);

    negation.recompute_info();
    assert_eq!(
        negation.info,
        ExpressionInfo {
            fallible: ExpressionFallibility::Fallible,
            ..info
        }
    );
}

#[test]
fn fold_stale_info() {
    struct Identity;

    impl fold::Fold for Identity {
        type Output<T> = Result<T, !>;
        type Residual = Result<!, !>;
    }

    // a hand-built expression states facts it cannot know.
    let conservative = |mut expression: Expression| {
        expression.info.fallible = ExpressionFallibility::Fallible;
        expression.info.volatility = ExpressionVolatility::Volatile;

        expression
    };
    let expression = conservative(conservative(integer()).is_null());

    let Ok(folded) = Identity.fold_expression(expression);
    assert_eq!(
        folded.info,
        ExpressionInfo {
            r#type: ExpressionType::Bool,
            ..INTEGER
        }
    );
}

#[test]
fn fallible_parameter_casts() {
    assert_infallible(&typed_parameter(
        1,
        PostgresType::Uuid,
        ExpressionNullability::Nullable,
    ));
    assert_fallible(&text_parameter(1).cast(PostgresType::Uuid));
    let vector = PostgresType::Vector {
        dimensions: Some(3),
    };
    assert_fallible(&typed_parameter(
        1,
        vector.clone(),
        ExpressionNullability::Nullable,
    ));
    assert_fallible(&typed_parameter(
        1,
        PostgresType::Array(Box::new(vector)),
        ExpressionNullability::Nullable,
    ));
    let timestamp = typed_parameter(
        2,
        PostgresType::TimestampTz,
        ExpressionNullability::Nullable,
    );
    assert_infallible(&unknown(1).contains(timestamp));
    assert_fallible(&unknown(1).contains(text_parameter(2).cast(PostgresType::TimestampTz)));
}

#[test]
fn fallible_casts_and_operators() {
    let text_column = Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl);
    let integer_parameter = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);

    assert_infallible(&Expression::from(Constant::Null).cast(PostgresType::Uuid));
    assert_infallible(&typed_parameter(
        1,
        PostgresType::Text,
        ExpressionNullability::Nullable,
    ));
    assert_infallible(&integer_parameter.clone().cast(PostgresType::Int4));
    assert_infallible(&text_column);

    // a cast into a type that holds every value of the source type is total.
    for (source, target) in [
        (PostgresType::Int4, PostgresType::Int8),
        (PostgresType::Int4, PostgresType::Float8),
        (PostgresType::Int4, PostgresType::Numeric),
        (PostgresType::Int8, PostgresType::Float8),
        (PostgresType::Int8, PostgresType::Numeric),
        (PostgresType::Float8, PostgresType::Numeric),
        (PostgresType::Bool, PostgresType::Int4),
        (PostgresType::Int4, PostgresType::Bool),
        // array casts convert element by element.
        (
            PostgresType::Array(Box::new(PostgresType::Int4)),
            PostgresType::Array(Box::new(PostgresType::Int8)),
        ),
        (
            PostgresType::Array(Box::new(PostgresType::JsonB)),
            PostgresType::Array(Box::new(PostgresType::Text)),
        ),
    ] {
        let cast =
            typed_parameter(1, source.clone(), ExpressionNullability::NonNull).cast(target.clone());
        assert_eq!(
            cast.info.fallible,
            ExpressionFallibility::Infallible,
            "{source:?} -> {target:?}"
        );
    }
    for (source, target) in [
        (PostgresType::Int8, PostgresType::Int4),
        (PostgresType::Float8, PostgresType::Int4),
        (PostgresType::Float8, PostgresType::Int8),
        (PostgresType::Numeric, PostgresType::Int4),
        (PostgresType::Numeric, PostgresType::Int8),
        (PostgresType::Numeric, PostgresType::Float8),
        (PostgresType::JsonB, PostgresType::Int4),
        (
            PostgresType::Array(Box::new(PostgresType::Int8)),
            PostgresType::Array(Box::new(PostgresType::Int4)),
        ),
        (
            PostgresType::Array(Box::new(PostgresType::Text)),
            PostgresType::Array(Box::new(PostgresType::Int4)),
        ),
    ] {
        let cast =
            typed_parameter(1, source.clone(), ExpressionNullability::NonNull).cast(target.clone());
        assert_eq!(
            cast.info.fallible,
            ExpressionFallibility::Fallible,
            "{source:?} -> {target:?}"
        );
    }

    // an aggregate and a set-returning function can be total, and neither is removable.
    let count = Expression::from(Function::Count(None));
    let unnest = Expression::from(Function::Unnest(vec![unknown(1)]));
    assert_infallible(&count);
    assert!(!count.info.is_removable());
    assert_infallible(&unnest);
    assert!(!unnest.info.is_removable());
    assert!(Expression::from(Function::RowNumber).info.is_removable());

    // window calls are total when their function and window definition are.
    assert_infallible(
        &Expression::from(Function::RowNumber).window(
            WindowDefinition::builder()
                .partition_by(text_column)
                .build(),
        ),
    );
    assert_fallible(
        &Expression::from(Function::RowNumber).window(
            WindowDefinition::builder()
                .partition_by(integer_parameter.clone().add(Constant::U32(1)))
                .build(),
        ),
    );

    assert_fallible(&integer_parameter.clone().add(Constant::U32(1)));
    assert_fallible(&integer_parameter.clone().subtract(Constant::U32(1)));
    assert_fallible(&integer_parameter.clone().multiply(Constant::U32(2)));
    assert_fallible(&integer_parameter.clone().divide(Constant::U32(2)));
    assert_fallible(&integer_parameter.clone().modulo(Constant::U32(2)));
    assert_fallible(&integer_parameter.negate());
    assert_fallible(&unknown(1).regex_match(text("a")));
    assert_fallible(&Expression::hamming_distance(unknown(1), unknown(2)));
}

#[test]
fn fallible_implicit_conversions() {
    let parameter = |index, r#type| typed_parameter(index, r#type, ExpressionNullability::Nullable);
    let numeric = || parameter(1, PostgresType::Numeric);
    let float = || parameter(2, PostgresType::Float8);
    let integer = || parameter(3, PostgresType::Int4);
    let integers = || parameter(5, PostgresType::Array(Box::new(PostgresType::Int4)));

    // Postgres compares `numeric` with `float8` as `float8`, and that conversion overflows.
    assert_fallible(&numeric().equal(float()));
    assert_infallible(&integer().equal(numeric()));
    assert_infallible(&integer().less(float()));
    assert_fallible(&numeric().r#in(parameter(
        2,
        PostgresType::Array(Box::new(PostgresType::Float8)),
    )));
    assert_infallible(&integer().r#in(integers()));
    // operands of unknown type hide the conversion between them.
    assert_fallible(&unknown(1).equal(unknown(2)));
    // `record` comparison errors on fields of dissimilar types.
    assert_fallible(&Expression::row([integer()]).equal(Expression::row([integer()])));
    let mut rows = unknown(6);
    rows.info.r#type = ExpressionType::array(ExpressionType::Row(Box::new([ExpressionType::Int4])));
    rows.info.nullability = ExpressionNullability::NonNull;
    assert_fallible(&Expression::row([integer()]).r#in(rows.clone()));
    // an array operator compares its elements the same way.
    assert_fallible(&rows.clone().equal(rows.clone()));
    assert_fallible(&rows.clone().contains(rows.clone()));
    assert_fallible(&rows.clone().overlap(rows));
    assert_infallible(&integers().contains(integers()));

    // `CASE` and `COALESCE` convert every result to their common type.
    assert_fallible(&numeric().coalesce(float()));
    assert_infallible(&integer().coalesce(numeric()));
    assert_fallible(&Expression::case_when(
        [(nullable_bool(4), numeric())],
        Some(float()),
    ));
    assert_infallible(&Expression::case_when(
        [(nullable_bool(4), numeric())],
        None,
    ));
    assert_fallible(&unknown(1).coalesce(unknown(2)));
    assert_infallible(&unknown(1).coalesce(Constant::Null));

    // rounding a negative `numeric` down can add a digit.
    assert_fallible(&numeric().floor());
    assert_infallible(&float().floor());
    assert_infallible(&integer().floor());
    assert_infallible(&numeric().trunc());

    // a slice bound of another integer type is converted to `int4`.
    assert_infallible(&integers().array_slice(Constant::U32(1), integer()));
    assert_fallible(&integers().array_slice(Constant::U32(1), parameter(2, PostgresType::Int8)));
}

#[test]
fn fallible_partial_functions() {
    assert_fallible(&Expression::from(Function::Ln(Box::new(unknown(1)))));
    assert_fallible(&Expression::from(Function::Substring {
        string: Box::new(unknown(1)),
        start: Box::new(Constant::U32(1).into()),
    }));
    assert_fallible(&Expression::from(Function::RegexpReplace {
        string: Box::new(unknown(1)),
        pattern: Box::new(text("a").into()),
        replacement: Box::new(text("b").into()),
    }));
    assert_fallible(&Expression::json_build_object([(unknown(1), unknown(2))]));
    assert_fallible(&Expression::from(Function::JsonSet {
        target: Box::new(unknown(1)),
        path: Box::new(unknown(2)),
        value: Box::new(unknown(3)),
    }));
    assert_fallible(&Expression::from(Function::JsonPathQueryFirst(
        Box::new(unknown(1)),
        Box::new(unknown(2)),
    )));
    assert_fallible(&Expression::from(Function::JsonPathQueryArray(
        Box::new(unknown(1)),
        Box::new(unknown(2)),
    )));
    assert_fallible(
        &typed_parameter(1, PostgresType::TimestampTz, ExpressionNullability::NonNull)
            .extract_epoch_ms(),
    );
    assert_fallible(&Expression::binary_quantize(unknown(1)));
    assert_fallible(&Expression::from(Function::L2Normalize(Box::new(unknown(
        1,
    )))));
    assert_fallible(&Expression::from(Function::Subvector {
        vector: Box::new(unknown(1)),
        start: 1,
        count: 3,
    }));

    assert_infallible(&unknown(1).pg_input_is_valid(PostgresType::Uuid));
    assert_fallible(&unknown(1).pg_input_is_valid(PostgresType::Vector { dimensions: None }));
    assert_fallible(&unknown(1).pg_input_is_valid(PostgresType::Array(Box::new(
        PostgresType::Vector {
            dimensions: Some(3),
        },
    ))));
}

#[test]
fn subquery_info() {
    let integer_parameter = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    let select_one =
        || SimpleSelect::builder().selects(vec![SelectExpression::new(Constant::U32(1))]);
    let exists = |select: SimpleSelect| Expression::exists(SelectStatement::from(select));

    // a scalar subquery is fallible and volatile, whatever its statement is.
    let scalar = Expression::new(ExpressionKind::Select(Box::new(SelectStatement::from(
        select_one().build(),
    ))));
    assert_fallible(&scalar);
    assert_eq!(scalar.info.volatility, ExpressionVolatility::Volatile);

    // so is a quantified subquery.
    let membership = integer_parameter
        .clone()
        .r#in(SelectStatement::from(select_one().build()));
    assert_fallible(&membership);
    assert_eq!(membership.info.volatility, ExpressionVolatility::Volatile);

    // `EXISTS` is fallible where a clause of its statement is.
    let total = exists(
        select_one()
            .from(FromItem::table(Table::OntologyIds).build())
            .where_clause(column().is_null())
            .build(),
    );
    assert!(total.info.is_removable());
    assert_eq!(total.info.volatility, ExpressionVolatility::Stable);

    let partial_where = exists(
        select_one()
            .where_clause(
                integer_parameter
                    .clone()
                    .add(Constant::U32(1))
                    .equal(Constant::U32(2)),
            )
            .build(),
    );
    assert_fallible(&partial_where);

    assert_fallible(&exists(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(
                integer_parameter.clone().divide(Constant::U32(2)),
            )])
            .build(),
    ));
    assert_fallible(&Expression::exists(
        SelectStatement::builder()
            .select_clause(select_one().build())
            .order_by(
                OrderByClause::builder().sort_by(
                    SortBy::builder()
                        .expression(integer_parameter.negate())
                        .direction(SortDirection::Ascending),
                ),
            )
            .build(),
    ));

    // a set-returning function in the `FROM` of a subquery decides the rows of the subquery.
    assert!(
        exists(
            select_one()
                .from(FromItem::function(Function::Unnest(vec![unknown(1)])).build())
                .build()
        )
        .info
        .is_removable()
    );
    assert_fallible(&exists(
        select_one()
            .from(FromItem::function(Function::JsonEach(Box::new(unknown(1)))).build())
            .build(),
    ));
}

#[test]
fn subquery_aggregate() {
    let column = || Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl);

    // an aggregate in a subquery that references no column belongs to the subquery. one that
    // references a column can belong to the query of the visited expression.
    let aggregate = |function: Function| {
        Expression::exists(SelectStatement::from(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(function)])
                .from(FromItem::table(Table::OntologyIds).build())
                .build(),
        ))
    };
    assert!(aggregate(Function::Count(None)).info.is_removable());
    let column_aggregate = aggregate(Function::Count(Some(Box::new(column()))));
    assert_infallible(&column_aggregate);
    assert!(!column_aggregate.info.is_removable());
}

#[test]
fn volatility_join() {
    // `now()` is `STABLE`, and every expression around it carries that.
    let now = Expression::from(Function::Now);
    assert_eq!(now.info.volatility, ExpressionVolatility::Stable);
    assert_eq!(
        now.is_null().not().info.volatility,
        ExpressionVolatility::Stable
    );

    // a subquery without a table reads nothing.
    let constant = Expression::exists(SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(Constant::U32(1))])
            .build(),
    ));
    assert_eq!(constant.info.volatility, ExpressionVolatility::Immutable);

    // every scan of a table within one statement reads the same rows.
    assert_eq!(
        Expression::exists(select(integer())).info.volatility,
        ExpressionVolatility::Stable
    );
}

#[test]
fn operator_volatility() {
    let volatility = |expression: Expression| expression.info.volatility;

    // `int4pl` is `IMMUTABLE`, while `textanycat` runs the output function of its right operand.
    assert_eq!(
        volatility(non_null(ExpressionType::Int4).add(non_null(ExpressionType::Int4))),
        ExpressionVolatility::Immutable
    );
    assert_eq!(
        volatility(
            non_null(ExpressionType::TEXT).concatenate(non_null(ExpressionType::TimestampTz))
        ),
        ExpressionVolatility::Stable
    );
    assert_eq!(
        volatility(
            non_null(ExpressionType::Int4)
                .r#in(non_null(ExpressionType::array(ExpressionType::Int4)))
        ),
        ExpressionVolatility::Immutable
    );

    // an operator that does not resolve hides its function.
    assert_eq!(
        volatility(non_null(ExpressionType::Unknown).equal(non_null(ExpressionType::Int4))),
        ExpressionVolatility::Stable
    );
}

#[test]
fn cast_volatility() {
    let volatility = |source: ExpressionType, target: PostgresType| {
        non_null(source).cast(target).info.volatility
    };
    let array = |element| PostgresType::Array(Box::new(element));

    for (source, target, expected) in [
        // `timestamptz_out` and `timestamptz_in` read the session's time zone.
        (
            ExpressionType::TimestampTz,
            PostgresType::Text,
            ExpressionVolatility::Stable,
        ),
        (
            ExpressionType::TEXT,
            PostgresType::TimestampTz,
            ExpressionVolatility::Stable,
        ),
        (
            ExpressionType::TimestampTz,
            PostgresType::TimestampTz,
            ExpressionVolatility::Immutable,
        ),
        (
            ExpressionType::Untyped,
            PostgresType::TimestampTz,
            ExpressionVolatility::Immutable,
        ),
        (
            ExpressionType::Int4,
            PostgresType::Text,
            ExpressionVolatility::Immutable,
        ),
        (
            ExpressionType::Int4,
            PostgresType::Int8,
            ExpressionVolatility::Immutable,
        ),
        (
            ExpressionType::Unknown,
            PostgresType::Text,
            ExpressionVolatility::Stable,
        ),
        // `array_out` is `STABLE`, and an array cast converts its elements.
        (
            ExpressionType::array(ExpressionType::Int4),
            PostgresType::Text,
            ExpressionVolatility::Stable,
        ),
        (
            ExpressionType::array(ExpressionType::Int4),
            array(PostgresType::Int8),
            ExpressionVolatility::Immutable,
        ),
        (
            ExpressionType::array(ExpressionType::TimestampTz),
            array(PostgresType::Text),
            ExpressionVolatility::Stable,
        ),
    ] {
        assert_eq!(
            volatility(source.clone(), target.clone()),
            expected,
            "{source:?} to {target:?}"
        );
    }
}

#[test]
fn subquery_tablesample() {
    // `TABLESAMPLE` selects the same rows for every scan only with `REPEATABLE`.
    let sample = |repeatable_seed: Option<i64>| {
        Expression::exists(SelectStatement::from(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(Constant::U32(1))])
                .from(
                    FromItem::table(Table::OntologyIds)
                        .tablesample(TableSample {
                            method: SamplingMethod::Bernoulli {
                                percentage: SamplePercentage::try_from(50.0)
                                    .expect("should be in range"),
                            },
                            repeatable_seed,
                        })
                        .build(),
                )
                .build(),
        ))
    };
    assert!(sample(None).info.is_removable());
    assert_eq!(sample(None).info.volatility, ExpressionVolatility::Volatile);
    assert!(sample(Some(7)).info.is_removable());
    assert_eq!(
        sample(Some(7)).info.volatility,
        ExpressionVolatility::Stable
    );
}

#[test]
fn fallible_set_operation() {
    let select_one = || {
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(Constant::U32(1))])
            .build()
    };

    // a set operation converts the columns of both sides to a common type.
    assert_fallible(&Expression::exists(
        SelectStatement::builder()
            .select_clause(SelectClause::from(select_one()).set_operation(
                SetOperator::Union,
                None,
                select_one(),
            ))
            .build(),
    ));
}

#[test]
fn fallible_bitwise_operations() {
    let integer_left = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    let integer_right = typed_parameter(2, PostgresType::Int8, ExpressionNullability::NonNull);
    let bit = PostgresType::Bit {
        width: BitWidth::new(3).expect("should be a width `bit` accepts"),
    };
    let bit_left = typed_parameter(1, bit.clone(), ExpressionNullability::NonNull);
    let bit_right = typed_parameter(2, bit, ExpressionNullability::NonNull);

    assert_infallible(&integer_left.clone().bitwise_and(integer_right.clone()));
    assert_infallible(&integer_left.bitwise_or(integer_right));
    assert_fallible(&bit_left.clone().bitwise_and(bit_right.clone()));
    assert_fallible(&bit_left.bitwise_or(bit_right));
    assert_fallible(&unknown(1).bitwise_and(unknown(2)));
}

#[test]
fn fallible_array_operations() {
    let integer_left = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    let integer_right = typed_parameter(2, PostgresType::Int8, ExpressionNullability::NonNull);
    let array_parameter = typed_parameter(
        1,
        PostgresType::Array(Box::new(PostgresType::Int4)),
        ExpressionNullability::NonNull,
    );

    assert_fallible(&Expression::from(Function::ArrayPositions(
        Box::new(array_parameter.clone()),
        Box::new(Constant::U32(1).into()),
    )));

    assert_infallible(&Expression::array_literal([], PostgresType::Int4));
    assert_infallible(&Expression::array_literal(
        [text_parameter(1)],
        PostgresType::Text,
    ));
    // an array element adds a dimension, and Postgres allows six.
    assert_fallible(&Expression::array_literal(
        [array_parameter.clone()],
        PostgresType::Array(Box::new(PostgresType::Int4)),
    ));
    assert_fallible(&Expression::array_literal([unknown(1)], PostgresType::Text));
    assert_infallible(&Expression::array_literal(
        [integer_left.clone(), integer_left.clone()],
        PostgresType::Int4,
    ));
    // the trailing `::<type>[]` casts every element.
    assert_infallible(&Expression::array_literal(
        [integer_left.clone(), integer_right.clone()],
        PostgresType::Int8,
    ));
    assert_fallible(&Expression::array_literal(
        [text_parameter(1)],
        PostgresType::Int4,
    ));
    assert_fallible(&Expression::array_literal(
        [integer_left, integer_right],
        PostgresType::Int4,
    ));
    assert_fallible(&Expression::array_literal(
        [array_parameter.clone(), array_parameter],
        PostgresType::Int4,
    ));
    assert_fallible(&Expression::array_literal(
        [unknown(1), unknown(2)],
        PostgresType::Int4,
    ));
    assert_fallible(&Expression::array_literal(
        [Constant::U32(1).into(), Constant::U32(2).into()],
        PostgresType::Array(Box::new(PostgresType::Int4)),
    ));
}

#[test]
fn fallible_concatenation() {
    let text_parameter = typed_parameter(1, PostgresType::Text, ExpressionNullability::NonNull);
    let text_array = typed_parameter(
        2,
        PostgresType::Array(Box::new(PostgresType::Text)),
        ExpressionNullability::NonNull,
    );
    assert_infallible(&text_parameter.clone().concatenate(text_parameter.clone()));
    assert_fallible(&text_array.clone().concatenate(text_array));
    assert_fallible(&text_parameter.concatenate(unknown(2)));
}

fn operand(r#type: ExpressionType, nullability: ExpressionNullability) -> Expression {
    let mut operand = Expression::from(ColumnReference {
        correlation: None,
        name: ColumnName::from(Identifier::from("operand")),
    });
    operand.info.r#type = r#type;
    operand.info.nullability = nullability;

    operand
}

fn untyped() -> Expression {
    operand(ExpressionType::Untyped, ExpressionNullability::Nullable)
}

fn non_null(r#type: ExpressionType) -> Expression {
    operand(r#type, ExpressionNullability::NonNull)
}

fn null() -> Expression {
    Expression::from(Constant::Null)
}

fn operator_function(expression: &Expression) -> Option<&'static str> {
    let (ExpressionKind::Binary(BinaryExpression { operator, .. })
    | ExpressionKind::Quantified(QuantifiedExpression { operator, .. })) = &expression.kind
    else {
        unreachable!("the builders under test build a binary or quantified expression")
    };

    operator.map(|operator| operator.function)
}

#[track_caller]
fn assert_info(
    expression: &Expression,
    r#type: ExpressionType,
    nullability: ExpressionNullability,
) {
    assert_eq!(
        (expression.info.r#type.clone(), expression.info.nullability),
        (r#type, nullability)
    );
}

#[test]
fn constant_integer_width() {
    for (value, r#type) in [
        (i128::from(i32::MIN), ExpressionType::Int4),
        (i128::from(i32::MAX) + 1, ExpressionType::Int8),
        (i128::from(i64::MIN), ExpressionType::Int8),
        (i128::from(i64::MAX) + 1, ExpressionType::Numeric),
    ] {
        assert_info(
            &Expression::from(Constant::I128(value)),
            r#type,
            ExpressionNullability::NonNull,
        );
    }

    assert_info(
        &Expression::from(Constant::U128(u128::MAX)),
        ExpressionType::Numeric,
        ExpressionNullability::NonNull,
    );
}

#[test]
fn constant_null() {
    assert_info(
        &null(),
        ExpressionType::Untyped,
        ExpressionNullability::Null,
    );
    assert_info(
        &null().cast(PostgresType::Uuid),
        ExpressionType::Uuid,
        ExpressionNullability::Null,
    );
    assert_info(
        &Expression::from(Constant::JsonNull),
        ExpressionType::JsonB,
        ExpressionNullability::NonNull,
    );
}

#[test]
fn text_uuid_format() {
    let uuid_text = ExpressionType::Text {
        format: Some(TextFormat::Uuid),
    };

    assert_eq!(
        Expression::from(Constant::Text(UUID)).info.r#type,
        uuid_text
    );
    assert_eq!(
        Expression::from(Constant::Text(ENTITY)).info.r#type,
        ExpressionType::TEXT
    );

    let printed = non_null(ExpressionType::Uuid).cast(PostgresType::Text);
    assert_eq!(printed.info.r#type, uuid_text);
    assert_eq!(
        printed
            .clone()
            .collate(Collation::C)
            .cast(PostgresType::Text)
            .info
            .r#type,
        uuid_text
    );
    assert_eq!(
        printed.clone().concatenate(printed).info.r#type,
        ExpressionType::TEXT
    );
    assert_eq!(
        non_null(ExpressionType::Int4)
            .cast(PostgresType::Text)
            .info
            .r#type,
        ExpressionType::TEXT
    );
}

#[test]
fn comparison_nullability() {
    let non_null_text = || non_null(ExpressionType::TEXT);

    assert_info(
        &non_null_text().equal(non_null_text()),
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &non_null_text().equal(untyped()),
        ExpressionType::Bool,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &non_null_text().less(null()),
        ExpressionType::Bool,
        ExpressionNullability::Null,
    );
}

#[test]
fn comparison_row() {
    let row = || non_null(ExpressionType::Row(Box::new([ExpressionType::Int4])));

    // a subquery has the type of its output column, or none with several.
    for operand in [
        row(),
        non_null(ExpressionType::Int4),
        non_null(ExpressionType::Unknown),
    ] {
        assert_eq!(
            row().equal(operand.clone()).info.nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            operand.less(row()).info.nullability,
            ExpressionNullability::Nullable
        );
    }

    assert_eq!(
        row().not_equal(null()).info.nullability,
        ExpressionNullability::Null
    );
}

#[test]
fn comparison_composite() {
    let row = ExpressionType::Row(Box::new([ExpressionType::Int4]));

    for r#type in [
        ExpressionType::array(ExpressionType::Int4),
        ExpressionType::array(row),
        ExpressionType::Continuation,
    ] {
        assert_eq!(
            non_null(r#type.clone())
                .equal(non_null(r#type))
                .info
                .nullability,
            ExpressionNullability::NonNull
        );
    }
}

#[test]
fn in_null_operand() {
    let array = || non_null(ExpressionType::Array(Box::new(ExpressionType::Int4)));

    assert_eq!(
        non_null(ExpressionType::Int4)
            .r#in(array())
            .info
            .nullability,
        ExpressionNullability::Nullable
    );
    assert_eq!(
        null().r#in(array()).info.nullability,
        ExpressionNullability::Nullable
    );
    assert_eq!(
        non_null(ExpressionType::Int4).r#in(null()).info.nullability,
        ExpressionNullability::Null
    );
}

#[test]
fn quantified_array_operator() {
    let integer = || non_null(ExpressionType::Int4);
    let array = |element| non_null(ExpressionType::Array(Box::new(element)));

    // the operator is the one that compares the left operand with an element.
    assert_eq!(
        operator_function(&integer().r#in(array(ExpressionType::Int8))),
        Some("int48eq")
    );
    assert_eq!(
        operator_function(
            &integer().r#in(array(ExpressionType::Array(Box::new(ExpressionType::Int8))))
        ),
        Some("int48eq")
    );
    assert_eq!(operator_function(&integer().r#in(null())), Some("int4eq"));

    assert_eq!(operator_function(&integer().r#in(integer())), None);
    assert_eq!(
        operator_function(&integer().r#in(non_null(ExpressionType::Unknown))),
        None
    );
    // `int4[] = <untyped>` resolves to `array_eq`, whose right argument `int4[]` has no array
    // type.
    assert_eq!(
        operator_function(&array(ExpressionType::Int4).r#in(null())),
        None
    );
}

#[test]
fn quantified_operator_result() {
    const OPERATORS: [QuantifiedOperator; 9] = [
        QuantifiedOperator::Equal,
        QuantifiedOperator::NotEqual,
        QuantifiedOperator::Greater,
        QuantifiedOperator::GreaterOrEqual,
        QuantifiedOperator::Less,
        QuantifiedOperator::LessOrEqual,
        QuantifiedOperator::RegexMatch,
        QuantifiedOperator::Contains,
        QuantifiedOperator::Overlap,
    ];
    const BOOL: CatalogType = CatalogType {
        scalar: ScalarType::Bool,
        array: false,
    };

    // Postgres rejects an operator in front of `ANY` and `ALL` that does not yield `bool`. the
    // operators that yield `bool` for every pair of operands are the quantified ones.
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_oper.c
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_expr.c
    let quantified = OPERATORS.map(|operator| BinaryOperator::from(operator).name());
    for name in OperatorName::ALL {
        assert_eq!(
            Operator::common_result(name) == Some(BOOL),
            quantified.contains(&name),
            "`{}`",
            name.as_str()
        );
    }
}

#[test]
fn quantified_subquery_operator() {
    let integer = || non_null(ExpressionType::Int4);
    let select = |columns: Vec<Expression>| {
        SelectStatement::from(
            SimpleSelect::builder()
                .selects(columns.into_iter().map(SelectExpression::new).collect())
                .build(),
        )
    };
    let wide = || select(vec![non_null(ExpressionType::Int8)]);

    assert_eq!(operator_function(&integer().r#in(wide())), Some("int48eq"));
    // a row constructor of one field is that field.
    assert_eq!(
        operator_function(&Expression::row([integer()]).grouped().r#in(wide())),
        Some("int48eq")
    );
    // more than one field resolves an operator for every column.
    assert_eq!(
        operator_function(
            &Expression::row([integer(), integer()]).r#in(select(vec![integer(), integer()]))
        ),
        None
    );
    assert_eq!(
        operator_function(&Expression::row([integer(), integer()]).r#in(wide())),
        None
    );

    // an untyped output column is `text`.
    assert_eq!(
        operator_function(&non_null(ExpressionType::TEXT).r#in(select(vec![null()]))),
        Some("texteq")
    );
    assert_eq!(
        operator_function(&integer().r#in(select(vec![null()]))),
        None
    );
}

#[test]
fn arithmetic_type() {
    let add = |left, right| {
        Expression::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Add,
            Box::new(non_null(left)),
            Box::new(non_null(right)),
        )))
        .info
        .r#type
    };

    let ascending = [
        ExpressionType::Int4,
        ExpressionType::Int8,
        ExpressionType::Numeric,
        ExpressionType::Float8,
    ];
    for (index, lesser) in ascending.iter().enumerate() {
        for greater in &ascending[index..] {
            assert_eq!(add(lesser.clone(), greater.clone()), *greater);
            assert_eq!(add(greater.clone(), lesser.clone()), *greater);
        }
    }
    assert_eq!(
        add(ExpressionType::TimestampTz, ExpressionType::TimestampTz),
        ExpressionType::Unknown
    );
    assert_eq!(
        add(ExpressionType::Untyped, ExpressionType::Int8),
        ExpressionType::Int8
    );
    assert_eq!(
        add(ExpressionType::Unknown, ExpressionType::Int8),
        ExpressionType::Unknown
    );
}

#[test]
fn operator_untyped_operand() {
    let jsonb = || non_null(ExpressionType::JsonB);

    // Postgres reads an untyped key as `text`, and a key of a type it knows may be `int4`.
    let untyped = jsonb().json_access(untyped());
    assert_eq!(operator_function(&untyped), Some("jsonb_object_field"));

    // every form of `->>` returns `text`, while `->` returns `json` for a `json` operand.
    let unknown = jsonb().json_access(non_null(ExpressionType::Unknown));
    assert_eq!(operator_function(&unknown), None);
    assert_info(
        &unknown,
        ExpressionType::Unknown,
        ExpressionNullability::Nullable,
    );

    let unknown = jsonb().json_access_as_text(non_null(ExpressionType::Unknown));
    assert_eq!(operator_function(&unknown), None);
    assert_info(
        &unknown,
        ExpressionType::TEXT,
        ExpressionNullability::Nullable,
    );
}

#[test]
fn operator_range_contains_element() {
    let contains =
        non_null(ExpressionType::TstzRange).contains(non_null(ExpressionType::TimestampTz));

    assert_eq!(operator_function(&contains), Some("range_contains_elem"));
}

#[test]
fn boolean_connective_nullability() {
    let boolean = |nullability| operand(ExpressionType::Bool, nullability);

    assert_info(
        &Expression::all(Vec::new()),
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    );
    assert_eq!(
        Expression::any(vec![
            boolean(ExpressionNullability::NonNull),
            boolean(ExpressionNullability::NonNull),
        ])
        .info
        .nullability,
        ExpressionNullability::NonNull
    );
    assert_eq!(
        Expression::all(vec![boolean(ExpressionNullability::NonNull), null()])
            .info
            .nullability,
        ExpressionNullability::Nullable
    );
    assert_eq!(
        Expression::any(vec![null(), null()]).info.nullability,
        ExpressionNullability::Null
    );
    assert_info(
        &boolean(ExpressionNullability::Nullable).is_null(),
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    );
    assert_eq!(null().not().info.nullability, ExpressionNullability::Null);
}

#[test]
fn case_when_results() {
    let condition = || non_null(ExpressionType::Bool);

    assert_info(
        &Expression::case_when([(condition(), non_null(ExpressionType::Int4))], None),
        ExpressionType::Int4,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &Expression::case_when(
            [(condition(), non_null(ExpressionType::Int4))],
            Some(non_null(ExpressionType::Int4)),
        ),
        ExpressionType::Int4,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &Expression::case_when(
            [
                (condition(), null()),
                (condition(), non_null(ExpressionType::JsonB)),
            ],
            Some(null()),
        ),
        ExpressionType::JsonB,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &Expression::case_when(
            [(condition(), non_null(ExpressionType::Int4))],
            Some(non_null(ExpressionType::JsonB)),
        ),
        ExpressionType::Unknown,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &Expression::case_when([(condition(), null())], None),
        ExpressionType::TEXT,
        ExpressionNullability::Null,
    );
}

#[test]
fn coalesce_operands() {
    let nullable_bool = || operand(ExpressionType::Bool, ExpressionNullability::Nullable);

    assert_info(
        &nullable_bool().coalesce(Constant::Boolean(false)),
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &nullable_bool().coalesce(nullable_bool()),
        ExpressionType::Bool,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &null().coalesce(nullable_bool()),
        ExpressionType::Bool,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &null().coalesce(null()),
        ExpressionType::TEXT,
        ExpressionNullability::Null,
    );
    assert_eq!(
        nullable_bool().coalesce(untyped()).info.r#type,
        ExpressionType::Bool
    );
}

#[test]
fn function_argument_nullability() {
    assert_info(
        &non_null(ExpressionType::Int4).floor(),
        ExpressionType::Unknown,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &operand(ExpressionType::Numeric, ExpressionNullability::Nullable).trunc(),
        ExpressionType::Numeric,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &null().json_typeof(),
        ExpressionType::TEXT,
        ExpressionNullability::Null,
    );
    assert_info(
        &non_null(ExpressionType::JsonB).json_extract("key"),
        ExpressionType::JsonB,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &non_null(ExpressionType::Unknown).json_extract("key"),
        ExpressionType::Unknown,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &non_null(ExpressionType::TimestampTz).extract_epoch_ms(),
        ExpressionType::Int8,
        ExpressionNullability::NonNull,
    );
}

/// Asserts that `function` yields `NULL` exactly when one of its arguments is `NULL`.
#[track_caller]
fn assert_strict<const N: usize>(function: impl Fn([Expression; N]) -> Function) {
    let nullability = |arguments: [ExpressionNullability; N]| {
        let arguments = arguments.map(|nullability| operand(ExpressionType::Unknown, nullability));

        Expression::from(function(arguments)).info.nullability
    };

    assert_eq!(
        nullability([ExpressionNullability::NonNull; N]),
        ExpressionNullability::NonNull
    );

    for index in 0..N {
        for argument in [ExpressionNullability::Nullable, ExpressionNullability::Null] {
            let mut arguments = [ExpressionNullability::NonNull; N];
            arguments[index] = argument;

            assert_eq!(nullability(arguments), argument);
        }
    }
}

#[test]
fn function_strict_arguments() {
    assert_strict(|[target, path]| Function::JsonPathQueryArray(Box::new(target), Box::new(path)));
    assert_strict(|[target, path, value]| Function::JsonSet {
        target: Box::new(target),
        path: Box::new(path),
        value: Box::new(value),
    });
    assert_strict(|[string, pattern, replacement]| Function::RegexpReplace {
        string: Box::new(string),
        pattern: Box::new(pattern),
        replacement: Box::new(replacement),
    });
    assert_strict(|[argument]| Function::JsonScalar(Box::new(argument)));
    assert_strict(|[argument]| Function::Ln(Box::new(argument)));
    assert_strict(|[vector]| Function::BinaryQuantize(Box::new(vector)));
    assert_strict(|[vector]| Function::L2Normalize(Box::new(vector)));
    assert_strict(|[vector]| Function::Subvector {
        vector: Box::new(vector),
        start: 1,
        count: 1,
    });
}

#[test]
fn function_skipped_argument() {
    let concat_ws = |separator, expression| {
        Expression::from(Function::ConcatWs {
            separator: Box::new(separator),
            expressions: vec![expression],
        })
        .info
        .nullability
    };
    let array_positions = |array, value| {
        Expression::from(Function::ArrayPositions(Box::new(array), Box::new(value)))
            .info
            .nullability
    };

    let value = || non_null(ExpressionType::Unknown);

    assert_eq!(concat_ws(value(), null()), ExpressionNullability::NonNull);
    assert_eq!(concat_ws(null(), value()), ExpressionNullability::Null);
    assert_eq!(
        array_positions(value(), null()),
        ExpressionNullability::NonNull
    );
    assert_eq!(
        array_positions(null(), value()),
        ExpressionNullability::Null
    );
}

#[test]
fn json_set_returning_nullability() {
    let json = || Box::new(non_null(ExpressionType::JsonB));

    for function in [
        Function::JsonArrayElements(json()),
        Function::JsonEach(json()),
    ] {
        assert_eq!(
            Expression::from(function).info.nullability,
            ExpressionNullability::Nullable
        );
    }
}

#[test]
fn array_slice_nullability() {
    let array = |nullability| {
        operand(
            ExpressionType::Array(Box::new(ExpressionType::Int4)),
            nullability,
        )
    };
    let bound = |nullability| operand(ExpressionType::Int4, nullability);
    let non_null = ExpressionNullability::NonNull;
    let nullable = ExpressionNullability::Nullable;

    for (slice, nullability) in [
        ([non_null, non_null, non_null], non_null),
        ([nullable, non_null, non_null], nullable),
        ([non_null, nullable, non_null], nullable),
        ([non_null, non_null, nullable], nullable),
        (
            [non_null, nullable, ExpressionNullability::Null],
            ExpressionNullability::Null,
        ),
    ] {
        let [expr, lower, upper] = slice;

        assert_info(
            &array(expr).array_slice(bound(lower), bound(upper)),
            ExpressionType::Array(Box::new(ExpressionType::Int4)),
            nullability,
        );
    }
}

#[test]
fn window_function_nullability() {
    let window = |function: Expression| {
        function
            .window(WindowDefinition::builder().build())
            .info
            .nullability
    };

    assert_eq!(window(count(None)), ExpressionNullability::NonNull);
    assert_eq!(
        window(Function::RowNumber.into()),
        ExpressionNullability::NonNull
    );
    assert_eq!(
        window(Function::Max(Box::new(integer())).into()),
        ExpressionNullability::Nullable
    );
}

#[test]
fn range_bound() {
    let bound = |range: Expression| {
        [
            Expression::from(Function::Lower(Box::new(range.clone()))),
            Expression::from(Function::Upper(Box::new(range))),
        ]
    };

    for bound in bound(non_null(ExpressionType::TstzRange)) {
        assert_info(
            &bound,
            ExpressionType::TimestampTz,
            ExpressionNullability::Nullable,
        );
    }
    for bound in bound(non_null(ExpressionType::TEXT)) {
        assert_info(
            &bound,
            ExpressionType::Unknown,
            ExpressionNullability::Nullable,
        );
    }
}

#[test]
fn scalar_subquery_output() {
    let scalar = |selects: Vec<Expression>| {
        Expression::select(
            SimpleSelect::builder()
                .selects(selects.into_iter().map(SelectExpression::new).collect())
                .build()
                .into(),
        )
    };

    assert_info(
        &scalar(vec![non_null(ExpressionType::Int4)]),
        ExpressionType::Int4,
        ExpressionNullability::Nullable,
    );
    assert_info(
        &scalar(vec![null()]),
        ExpressionType::TEXT,
        ExpressionNullability::Null,
    );
    assert_info(
        &scalar(vec![null().collate(Collation::C)]),
        ExpressionType::TEXT,
        ExpressionNullability::Null,
    );
    assert_info(
        &scalar(vec![
            non_null(ExpressionType::Int4),
            non_null(ExpressionType::Int4),
        ]),
        ExpressionType::Unknown,
        ExpressionNullability::Nullable,
    );
}

#[test]
fn continuation_field() {
    let field = |name: &'static str| {
        non_null(ExpressionType::Continuation).field_access(Identifier::from(name))
    };
    let nullable = ExpressionNullability::Nullable;

    assert_info(&field("filter"), ExpressionType::Bool, nullable);
    assert_info(&field("block"), ExpressionType::Int4, nullable);
    assert_info(
        &field("locals"),
        ExpressionType::array(ExpressionType::Int4),
        nullable,
    );
    assert_info(
        &field("values"),
        ExpressionType::array(ExpressionType::JsonB),
        nullable,
    );
    assert_info(&field("row"), ExpressionType::Unknown, nullable);
    assert_info(
        &non_null(ExpressionType::Row(Box::default())).field_access(Identifier::from("filter")),
        ExpressionType::Unknown,
        nullable,
    );
}

#[test]
fn cast_json_null() {
    let jsonb = || non_null(ExpressionType::JsonB);

    for target in [
        PostgresType::Bool,
        PostgresType::Int4,
        PostgresType::Int8,
        PostgresType::Float8,
        PostgresType::Numeric,
    ] {
        assert_eq!(
            jsonb().cast(target.clone()).info.nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            non_null(ExpressionType::Unknown)
                .cast(target)
                .info
                .nullability,
            ExpressionNullability::Nullable
        );
    }

    assert_eq!(
        jsonb().cast(PostgresType::Text).info.nullability,
        ExpressionNullability::NonNull
    );
    assert_eq!(
        non_null(ExpressionType::TEXT)
            .cast(PostgresType::Int4)
            .info
            .nullability,
        ExpressionNullability::NonNull
    );
    assert_eq!(
        operand(ExpressionType::JsonB, ExpressionNullability::Null)
            .cast(PostgresType::Bool)
            .info
            .nullability,
        ExpressionNullability::Null
    );
}

#[test]
fn result_type_null() {
    let condition = || non_null(ExpressionType::Bool);
    let typed_null = || null().cast(PostgresType::Numeric);

    assert_info(
        &typed_null().coalesce(non_null(ExpressionType::Int4)),
        ExpressionType::Numeric,
        ExpressionNullability::NonNull,
    );
    assert_eq!(
        Expression::case_when(
            [(condition(), typed_null())],
            Some(non_null(ExpressionType::Int4)),
        )
        .info
        .r#type,
        ExpressionType::Numeric
    );
    // an untyped operand takes the type of the other argument.
    assert_eq!(
        operand(ExpressionType::Untyped, ExpressionNullability::Null)
            .coalesce(non_null(ExpressionType::Int4))
            .info
            .r#type,
        ExpressionType::Int4
    );
    // other expressions of unknown type remain unknown.
    let untyped_sum = Expression::new(ExpressionKind::Binary(BinaryExpression::new(
        BinaryOperator::Add,
        Box::new(non_null(ExpressionType::TimestampTz)),
        Box::new(non_null(ExpressionType::TimestampTz)),
    )));
    assert_eq!(
        untyped_sum
            .coalesce(non_null(ExpressionType::Int4))
            .info
            .r#type,
        ExpressionType::Unknown
    );
    assert_eq!(
        null()
            .grouped()
            .coalesce(non_null(ExpressionType::Int4))
            .info
            .r#type,
        ExpressionType::Int4
    );
}

#[test]
fn result_type_array() {
    let array = |element| ExpressionType::Array(Box::new(element));
    let common = |left, right| {
        non_null(array(left))
            .coalesce(non_null(array(right)))
            .info
            .r#type
    };

    assert_eq!(
        common(ExpressionType::Int4, ExpressionType::Int8),
        array(ExpressionType::Int8)
    );
    assert_eq!(
        common(ExpressionType::Float8, ExpressionType::Numeric),
        array(ExpressionType::Float8)
    );
    // Postgres has no common type for `text[]` and `int4[]`.
    assert_eq!(
        common(ExpressionType::TEXT, ExpressionType::Int4),
        ExpressionType::Unknown
    );
}

#[test]
fn concatenate_type() {
    let concatenate = |left, right| non_null(left).concatenate(non_null(right));
    let text_array = ExpressionType::Array(Box::new(ExpressionType::TEXT));

    // `(int4 || text) || text[]` prepends the concatenated text to the array.
    assert_eq!(
        concatenate(ExpressionType::Int4, ExpressionType::TEXT)
            .concatenate(non_null(text_array.clone()))
            .info
            .r#type,
        text_array
    );
    // Postgres has no `int4 || int4`.
    assert_eq!(
        concatenate(ExpressionType::Int4, ExpressionType::Int4)
            .concatenate(non_null(ExpressionType::TEXT))
            .info
            .r#type,
        ExpressionType::Unknown
    );
    assert_eq!(
        concatenate(ExpressionType::Untyped, ExpressionType::Int4)
            .info
            .r#type,
        ExpressionType::TEXT
    );
}

#[test]
fn concatenate_nullability() {
    let array = |nullability| {
        operand(
            ExpressionType::Array(Box::new(ExpressionType::Int4)),
            nullability,
        )
    };
    let nullability =
        |left: Expression, right: Expression| left.concatenate(right).info.nullability;

    // `array_cat`
    assert_eq!(
        nullability(
            array(ExpressionNullability::Null),
            array(ExpressionNullability::NonNull),
        ),
        ExpressionNullability::NonNull
    );
    assert_eq!(
        nullability(
            array(ExpressionNullability::Null),
            array(ExpressionNullability::Nullable),
        ),
        ExpressionNullability::Nullable
    );
    assert_eq!(
        nullability(
            array(ExpressionNullability::Null),
            array(ExpressionNullability::Null),
        ),
        ExpressionNullability::Null
    );

    // `array_append` and `array_prepend`
    assert_eq!(
        nullability(
            array(ExpressionNullability::Null),
            null().cast(PostgresType::Int4),
        ),
        ExpressionNullability::NonNull
    );
    assert_eq!(
        nullability(
            null().cast(PostgresType::Int4),
            array(ExpressionNullability::Nullable),
        ),
        ExpressionNullability::NonNull
    );

    // unresolved
    assert_eq!(
        nullability(non_null(ExpressionType::Unknown), null()),
        ExpressionNullability::Nullable
    );
    assert_eq!(
        nullability(
            non_null(ExpressionType::Unknown),
            non_null(ExpressionType::Unknown),
        ),
        ExpressionNullability::NonNull
    );

    // `textcat` and `anytextcat`
    assert_eq!(
        nullability(
            non_null(ExpressionType::TEXT),
            null().cast(PostgresType::Text),
        ),
        ExpressionNullability::Null
    );
    assert_eq!(
        nullability(
            non_null(ExpressionType::JsonB),
            non_null(ExpressionType::TEXT),
        ),
        ExpressionNullability::NonNull
    );
}

#[test]
fn result_type_bit() {
    let bit = |width| ExpressionType::Bit {
        width: BitWidth::new(width),
    };
    let common = |left, right| non_null(left).coalesce(non_null(right)).info.r#type;

    assert_eq!(common(bit(3), bit(3)), bit(3));
    // `bit` values of different widths keep their own width under the type `bit`.
    assert_eq!(common(bit(3), bit(1)), ExpressionType::Bit { width: None });
    assert_eq!(
        bit(3).to_postgres_type(),
        BitWidth::new(3).map(|width| PostgresType::Bit { width })
    );
    assert_eq!(ExpressionType::Bit { width: None }.to_postgres_type(), None);

    // Postgres has no `bit` type wider than `BitWidth::MAX`.
    assert_eq!(BitWidth::new(0), None);
    assert_eq!(BitWidth::new(83_886_080), Some(BitWidth::MAX));
    assert_eq!(BitWidth::new(83_886_081), None);
}

#[test]
fn collate_type() {
    let text_array = ExpressionType::Array(Box::new(ExpressionType::TEXT));

    // `COLLATE` keeps the type of its operand, also an untyped one.
    assert_info(
        &non_null(ExpressionType::TEXT).collate(Collation::C),
        ExpressionType::TEXT,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &non_null(text_array.clone()).collate(Collation::C),
        text_array,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &untyped().collate(Collation::C),
        ExpressionType::Untyped,
        ExpressionNullability::Nullable,
    );
    for (fallback, common) in [
        (non_null(ExpressionType::TEXT), ExpressionType::TEXT),
        (untyped(), ExpressionType::TEXT),
        (non_null(ExpressionType::Int4), ExpressionType::Int4),
    ] {
        assert_eq!(
            untyped()
                .collate(Collation::C)
                .coalesce(fallback)
                .info
                .r#type,
            common
        );
    }
}

#[test]
fn array_dimensions() {
    let nested = PostgresType::Array(Box::new(PostgresType::Array(Box::new(PostgresType::Int4))));
    let array = ExpressionType::Array(Box::new(ExpressionType::Int4));
    let index = NonZero::<usize>::MIN;

    let cast = null().cast(nested);
    assert_eq!(cast.info.r#type, array);
    assert_eq!(cast.array_element(index).info.r#type, ExpressionType::Int4);

    assert_eq!(
        Expression::from(Function::ArrayLiteral {
            elements: Vec::new(),
            element_type: PostgresType::Array(Box::new(PostgresType::Int4)),
        })
        .info
        .r#type,
        array
    );
    assert_eq!(
        ExpressionType::Array(Box::new(array.clone())).to_catalog_type(),
        array.to_catalog_type()
    );
    assert_eq!(
        non_null(ExpressionType::Array(Box::new(array)))
            .array_element(index)
            .info
            .r#type,
        ExpressionType::Int4
    );
}

#[test]
fn substring_type() {
    let substring = |string| {
        Expression::from(Function::Substring {
            string: Box::new(non_null(string)),
            start: Box::new(Expression::from(Constant::U32(2))),
        })
        .info
        .r#type
    };

    assert_eq!(substring(ExpressionType::TEXT), ExpressionType::TEXT);
    assert_eq!(
        substring(ExpressionType::Bit { width: None }),
        ExpressionType::Unknown
    );
    assert_eq!(substring(ExpressionType::Unknown), ExpressionType::Unknown);
}

fn function_type(function: Function) -> ExpressionType {
    Expression::from(function).info.r#type
}

#[test]
fn logarithm_type() {
    for (argument, result) in [
        (ExpressionType::Float8, ExpressionType::Float8),
        (ExpressionType::Numeric, ExpressionType::Numeric),
        (ExpressionType::Int4, ExpressionType::Unknown),
        (ExpressionType::Unknown, ExpressionType::Unknown),
    ] {
        assert_eq!(
            function_type(Function::Ln(Box::new(non_null(argument)))),
            result
        );
    }
}

#[test]
fn extremum_type() {
    for extremum in [Function::Min, Function::Max] {
        for (argument, result) in [
            (ExpressionType::Int4, ExpressionType::Int4),
            (ExpressionType::Unknown, ExpressionType::Unknown),
            (ExpressionType::Untyped, ExpressionType::TEXT),
        ] {
            assert_eq!(
                function_type(extremum(Box::new(non_null(argument)))),
                result
            );
        }
    }
}

#[test]
fn array_function_type() {
    let int4_array = || ExpressionType::array(ExpressionType::Int4);
    let array_agg = |r#type| {
        function_type(Function::ArrayAgg {
            expression: Box::new(non_null(r#type)),
            order_by: None,
        })
    };
    let unnest = |arrays: Vec<ExpressionType>| {
        function_type(Function::Unnest(arrays.into_iter().map(non_null).collect()))
    };

    assert_eq!(
        function_type(Function::ArrayPositions(
            Box::new(non_null(ExpressionType::array(ExpressionType::TEXT))),
            Box::new(non_null(ExpressionType::TEXT)),
        )),
        int4_array()
    );

    assert_eq!(array_agg(ExpressionType::Int4), int4_array());
    assert_eq!(array_agg(int4_array()), int4_array());
    assert_eq!(
        array_agg(ExpressionType::TEXT),
        ExpressionType::array(ExpressionType::TEXT)
    );
    assert_eq!(array_agg(ExpressionType::Unknown), ExpressionType::Unknown);
    assert_eq!(array_agg(ExpressionType::Untyped), ExpressionType::Unknown);

    assert_eq!(unnest(vec![int4_array()]), ExpressionType::Int4);
    assert_eq!(
        unnest(vec![ExpressionType::Array(Box::new(int4_array()))]),
        ExpressionType::Int4
    );
    assert_eq!(
        unnest(vec![ExpressionType::array(ExpressionType::TEXT)]),
        ExpressionType::TEXT
    );
    assert_eq!(unnest(vec![ExpressionType::Int4]), ExpressionType::Unknown);
    assert_eq!(
        unnest(vec![int4_array(), int4_array()]),
        ExpressionType::Unknown
    );
    assert_eq!(unnest(Vec::new()), ExpressionType::Unknown);
}

#[test]
fn vector_function_type() {
    let vector = || {
        Box::new(non_null(ExpressionType::Vector {
            dimensions: Some(3),
        }))
    };
    let unknown = || Box::new(non_null(ExpressionType::Unknown));
    let subvector = |vector| Function::Subvector {
        vector,
        start: 1,
        count: 2,
    };

    assert_eq!(
        function_type(Function::BinaryQuantize(vector())),
        ExpressionType::Bit { width: None }
    );
    assert_eq!(
        function_type(Function::BinaryQuantize(unknown())),
        ExpressionType::Bit { width: None }
    );
    assert_eq!(
        function_type(Function::L2Normalize(vector())),
        ExpressionType::Vector {
            dimensions: Some(3)
        }
    );
    assert_eq!(
        function_type(Function::L2Normalize(unknown())),
        ExpressionType::Unknown
    );
    assert_eq!(
        function_type(subvector(vector())),
        ExpressionType::Vector { dimensions: None }
    );
    assert_eq!(function_type(subvector(unknown())), ExpressionType::Unknown);
}

#[test]
fn json_function_type() {
    let json = || Box::new(non_null(ExpressionType::JsonB));

    assert_eq!(
        function_type(Function::JsonArrayElements(json())),
        ExpressionType::JsonB
    );
    assert_eq!(
        function_type(Function::JsonArrayElementsText(json())),
        ExpressionType::TEXT
    );
    assert_eq!(
        function_type(Function::JsonEach(json())),
        ExpressionType::Unknown
    );
    assert_eq!(
        function_type(Function::JsonScalar(Box::new(integer()))),
        ExpressionType::Unknown
    );
}

#[test]
fn boolean_connective_single_operand() {
    assert_info(
        &Expression::all(vec![null()]),
        ExpressionType::Untyped,
        ExpressionNullability::Null,
    );
    assert_info(
        &Expression::any(vec![non_null(ExpressionType::Unknown)]),
        ExpressionType::Unknown,
        ExpressionNullability::NonNull,
    );
    assert_info(
        &Expression::all(vec![non_null(ExpressionType::Bool)]),
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    );
}

#[test]
fn recompute_info_changed_operand() {
    let mut comparison = non_null(ExpressionType::Int4).equal(non_null(ExpressionType::Int4));

    let ExpressionKind::Binary(binary) = &mut comparison.kind else {
        unreachable!("`equal` builds a binary expression")
    };
    *binary.right = null();
    assert_eq!(comparison.info.nullability, ExpressionNullability::NonNull);

    comparison.recompute_info();
    assert_eq!(comparison.info.nullability, ExpressionNullability::Null);
}

#[test]
fn recompute_info_operator() {
    let mut comparison = non_null(ExpressionType::Int4).equal(non_null(ExpressionType::Int4));
    assert_eq!(operator_function(&comparison), Some("int4eq"));

    let ExpressionKind::Binary(binary) = &mut comparison.kind else {
        unreachable!("`equal` builds a binary expression")
    };
    *binary.right = non_null(ExpressionType::Int8);
    assert_eq!(operator_function(&comparison), Some("int4eq"));

    comparison.recompute_info();
    assert_eq!(operator_function(&comparison), Some("int48eq"));

    let array = |element| non_null(ExpressionType::Array(Box::new(element)));
    let mut membership = non_null(ExpressionType::Int4).r#in(array(ExpressionType::Int4));
    assert_eq!(operator_function(&membership), Some("int4eq"));

    let ExpressionKind::Quantified(quantified) = &mut membership.kind else {
        unreachable!("`in` builds a quantified expression")
    };
    quantified.right = array(ExpressionType::Int8).into();
    assert_eq!(operator_function(&membership), Some("int4eq"));

    membership.recompute_info();
    assert_eq!(operator_function(&membership), Some("int48eq"));
}

#[test]
fn parameter_cast() {
    let mut parameter = Expression::parameter(
        ParameterIndex::MIN,
        PostgresType::Bool,
        ExpressionNullability::NonNull,
    );
    assert_eq!(parameter.transpile_to_string(), "($1::bool)");

    parameter.recompute_info();
    assert_info(
        &parameter,
        ExpressionType::Bool,
        ExpressionNullability::NonNull,
    );
}

#[test]
fn recompute_info_stated_leaf() {
    let mut column = non_null(ExpressionType::Uuid);
    column.recompute_info();

    assert_info(
        &column,
        ExpressionType::Uuid,
        ExpressionNullability::NonNull,
    );

    // a parameter can have a narrower type stated than it is declared as.
    let uuid_text = ExpressionType::Text {
        format: Some(TextFormat::Uuid),
    };
    let mut parameter = Expression::parameter(
        ParameterIndex::MIN,
        PostgresType::Text,
        ExpressionNullability::NonNull,
    );
    parameter.info.r#type = uuid_text.clone();
    parameter.recompute_info();

    assert_info(&parameter, uuid_text, ExpressionNullability::NonNull);
}

#[test]
fn fold_rebuilt_info() {
    struct NullConstants;

    impl Fold for NullConstants {
        type Output<T> = Result<T, !>;
        type Residual = Result<!, !>;

        fn fold_constant(&mut self, _: Constant) -> Result<Constant, !> {
            Ok(Constant::Null)
        }
    }

    let folded = non_null(ExpressionType::Int4)
        .equal(Constant::U32(1))
        .grouped()
        .fold(&mut NullConstants);

    assert_info(&folded, ExpressionType::Bool, ExpressionNullability::Null);

    let ExpressionKind::Grouped(comparison) = folded.kind else {
        unreachable!("the fold keeps the kind of each expression")
    };
    let ExpressionKind::Binary(binary) = comparison.kind else {
        unreachable!("the fold keeps the kind of each expression")
    };
    assert_info(
        &binary.left,
        ExpressionType::Int4,
        ExpressionNullability::NonNull,
    );
}

fn collation(expression: &Expression) -> ExpressionCollation {
    expression.info.collation
}

fn text_constant() -> Expression {
    Expression::from(Constant::Text(ENTITY))
}

fn collated() -> Expression {
    text_constant().collate(Collation::C)
}

fn text_column(collation: ExpressionCollation) -> Expression {
    Expression::column(
        Table::OntologyIds.name().into(),
        "base_url",
        &PostgresType::Text,
        ExpressionNullability::NonNull,
        collation,
    )
}

#[test]
fn collation_leaf() {
    assert_eq!(collation(&text_constant()), ExpressionCollation::Default);
    assert_eq!(collation(&integer()), ExpressionCollation::None);
    assert_eq!(collation(&null()), ExpressionCollation::None);
    // a column reference has the collation it states.
    assert_eq!(collation(&unknown(1)), ExpressionCollation::Unknown);
    assert_eq!(collation(&column()), ExpressionCollation::Default);
    assert_eq!(
        collation(&text_column(ExpressionCollation::Implicit(Collation::C))),
        ExpressionCollation::Implicit(Collation::C)
    );

    assert_eq!(
        collation(&collated()),
        ExpressionCollation::Explicit(Collation::C)
    );
    assert_eq!(
        collation(&null().collate(Collation::C)),
        ExpressionCollation::Explicit(Collation::C)
    );
}

#[test]
fn collation_operand() {
    let undefined = || text_column(ExpressionCollation::Unknown);

    // the collation of an operand carries over to a collatable result, and to no other.
    for expression in [
        collated().concatenate(column()),
        text_constant().concatenate(collated()),
        text_constant().coalesce(collated()),
        Expression::from(Function::Md5(Box::new(collated()))),
        collated().cast(PostgresType::Text),
    ] {
        assert_eq!(
            collation(&expression),
            ExpressionCollation::Explicit(Collation::C)
        );
    }
    assert_eq!(
        collation(&text_constant().concatenate(column())),
        ExpressionCollation::Default
    );
    assert_eq!(
        collation(&text_constant().concatenate(undefined())),
        ExpressionCollation::Unknown
    );
    assert_eq!(
        collation(&collated().less(text_constant())),
        ExpressionCollation::None
    );
    assert_eq!(collation(&collated().to_jsonb()), ExpressionCollation::None);
    // a collatable result without a collatable operand has the default collation.
    for expression in [
        collated().to_jsonb().json_extract_text(),
        integer().cast(PostgresType::Text),
        collated().cast(PostgresType::Uuid).cast(PostgresType::Text),
    ] {
        assert_eq!(collation(&expression), ExpressionCollation::Default);
    }

    // a collation stated on an untyped operand applies to the type Postgres resolves it to.
    let untyped = || null().collate(Collation::C);
    for expression in [
        untyped().coalesce(text_constant()),
        untyped().coalesce(null()),
        Expression::from(Function::Min(Box::new(untyped()))),
    ] {
        assert_eq!(
            collation(&expression),
            ExpressionCollation::Explicit(Collation::C)
        );
    }
    assert_eq!(
        collation(&untyped().coalesce(integer())),
        ExpressionCollation::None
    );
    // a function or subscript resolves the `NULL` to its parameter type, which may not be
    // collatable.
    for expression in [
        Expression::from(Function::JsonTypeof(Box::new(untyped()))),
        Expression::array_literal([text_constant()], PostgresType::Text)
            .array_slice(untyped(), integer())
            .array_element(NonZero::<usize>::MIN),
    ] {
        assert_eq!(collation(&expression), ExpressionCollation::Unknown);
    }

    // the conditions of a `CASE` are no operands of its result.
    assert_eq!(
        collation(&Expression::case_when(
            [(collated().less(text_constant()), text_constant())],
            Some(text_constant())
        )),
        ExpressionCollation::Default
    );
    // nor are the sort keys of an aggregate.
    assert_eq!(
        collation(&Expression::from(Function::ArrayAgg {
            expression: Box::new(text_constant()),
            order_by: Some(OrderByClause::from(SortBy::ascending(collated()))),
        })),
        ExpressionCollation::Default
    );
}

#[test]
fn collation_subquery() {
    let undefined = || text_column(ExpressionCollation::Unknown);

    // a collation stated inside a subquery is an implicit one outside of it.
    let subquery = Expression::select(select(collated()));
    assert_eq!(
        collation(&subquery),
        ExpressionCollation::Implicit(Collation::C)
    );
    assert_eq!(
        collation(&subquery.clone().coalesce(text_constant())),
        ExpressionCollation::Implicit(Collation::C)
    );
    assert_eq!(
        collation(&subquery.clone().coalesce(column())),
        ExpressionCollation::Implicit(Collation::C)
    );
    assert_eq!(
        collation(&subquery.clone().coalesce(undefined())),
        ExpressionCollation::Unknown
    );
    assert_eq!(
        collation(&subquery.coalesce(undefined()).collate(Collation::C)),
        ExpressionCollation::Explicit(Collation::C)
    );

    // an untyped output column is `text`, with its default collation unless one is stated.
    assert_eq!(
        collation(&Expression::select(select(null()))),
        ExpressionCollation::Default
    );
    assert_eq!(
        collation(&Expression::select(select(null().collate(Collation::C)))),
        ExpressionCollation::Implicit(Collation::C)
    );
}
