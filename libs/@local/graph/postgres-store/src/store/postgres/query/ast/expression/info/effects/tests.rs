use core::num::NonZero;

use super::{ExpressionCardinality, ExpressionEffects};
use crate::store::postgres::query::{
    Aliased, ColumnName, ColumnReference, Constant, Expression, ExpressionKind,
    ExpressionNullability, ExpressionType, Fold as _, FromItem, Function, Identifier,
    OrderByClause, ParameterIndex, PostgresType, SamplePercentage, SamplingMethod, SelectClause,
    SelectExpression, SelectStatement, SetOperator, SimpleSelect, SortBy, SortDirection, Table,
    TableSample, TextLiteral, WindowDefinition, fold, table::OntologyIds,
};

const fn effects(expression: &Expression) -> ExpressionEffects {
    expression.info.effects
}

fn column() -> Expression {
    Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl)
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
fn leaf_effects() {
    assert_eq!(
        Expression::from(Constant::U32(1)).info.effects,
        ExpressionEffects::NONE
    );
    assert_eq!(integer().info.effects, ExpressionEffects::NONE);
    assert_eq!(
        column().info.effects,
        ExpressionEffects {
            references_column: true,
            ..ExpressionEffects::NONE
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
        vector.info.effects,
        ExpressionEffects {
            fallible: true,
            ..ExpressionEffects::NONE
        }
    );
}

#[test]
fn operand_effects_join() {
    let division = integer().divide(Constant::U32(2));
    assert!(division.info.effects.fallible);

    // every expression around an operand carries its effects.
    let guarded = Expression::case_when(
        [(column().is_null(), division.grouped().is_null().not())],
        Some(Constant::Boolean(true).into()),
    );
    assert_eq!(
        guarded.info.effects,
        ExpressionEffects {
            fallible: true,
            references_column: true,
            ..ExpressionEffects::NONE
        }
    );

    let scalar = Expression::select(select(Constant::U32(1).into()));
    assert!(
        Expression::all(vec![scalar.is_null(), column().is_null()])
            .info
            .effects
            .volatile
    );
}

#[test]
fn column_in_subquery() {
    assert!(
        !Expression::exists(select(integer()))
            .info
            .effects
            .references_column
    );
    assert!(
        Expression::exists(select(column()))
            .info
            .effects
            .references_column
    );
    assert!(
        Expression::select(select(column()))
            .info
            .effects
            .references_column
    );
    assert!(
        integer()
            .r#in(select(column()))
            .info
            .effects
            .references_column
    );

    // a function in `FROM` is not an expression of its own.
    let unnested = Expression::exists(SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(Constant::U32(1))])
            .from(FromItem::function(Function::Unnest(vec![column()])).build())
            .build(),
    ));
    assert!(unnested.info.effects.references_column);

    // nor does it hide a column beside it.
    let beside = Expression::exists(SelectStatement::from(
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(column())])
            .from(FromItem::function(Function::Unnest(vec![integer()])).build())
            .build(),
    ));
    assert!(beside.info.effects.references_column);
}

#[test]
fn cardinality_own_query() {
    // an aggregate over no column belongs to the query it is written in.
    assert_eq!(
        count(None).info.effects.cardinality,
        ExpressionCardinality::Query
    );
    assert_eq!(
        count(Some(integer())).info.effects.cardinality,
        ExpressionCardinality::Query
    );
    assert_eq!(
        Expression::from(Function::Unnest(vec![column()]))
            .info
            .effects
            .cardinality,
        ExpressionCardinality::Query
    );
    assert_eq!(
        count(None)
            .window(WindowDefinition::builder().build())
            .info
            .effects
            .cardinality,
        ExpressionCardinality::Query
    );

    assert_eq!(
        Expression::from(Function::RowNumber)
            .window(WindowDefinition::builder().build())
            .info
            .effects
            .cardinality,
        ExpressionCardinality::Unaffected
    );
}

#[test]
fn cardinality_enclosing_query() {
    let over_column = count(Some(column().is_null()));
    assert_eq!(
        over_column.info.effects.cardinality,
        ExpressionCardinality::Enclosing
    );

    // only an aggregate over a column carries over a subquery boundary.
    let subqueries: [fn(SelectStatement) -> Expression; 3] =
        [Expression::exists, Expression::select, |statement| {
            integer().r#in(statement)
        }];
    for subquery in subqueries {
        assert_eq!(
            subquery(select(count(None))).info.effects.cardinality,
            ExpressionCardinality::Unaffected
        );
        assert_eq!(
            subquery(select(Function::Unnest(vec![column()]).into()))
                .info
                .effects
                .cardinality,
            ExpressionCardinality::Unaffected
        );
        assert_eq!(
            subquery(select(over_column.clone()))
                .info
                .effects
                .cardinality,
            ExpressionCardinality::Enclosing
        );
        // and over every further one.
        assert_eq!(
            subquery(select(Expression::exists(select(over_column.clone()))))
                .info
                .effects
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
fn recompute_info_changed_operand() {
    let mut negation = integer().is_null().not();
    assert_eq!(negation.info.effects, ExpressionEffects::NONE);

    let ExpressionKind::Unary(unary) = &mut negation.kind else {
        unreachable!("`not` builds a unary expression")
    };
    *unary.expr = integer().divide(Constant::U32(2)).is_null();
    assert_eq!(negation.info.effects, ExpressionEffects::NONE);

    negation.recompute_info();
    assert_eq!(
        negation.info.effects,
        ExpressionEffects {
            fallible: true,
            ..ExpressionEffects::NONE
        }
    );
}

#[test]
fn fold_rebuilt_effects() {
    struct Identity;

    impl fold::Fold for Identity {
        type Output<T> = Result<T, !>;
        type Residual = Result<!, !>;
    }

    // a hand-built expression states effects it cannot know.
    let conservative = |mut expression: Expression| {
        expression.info.effects = ExpressionEffects::UNKNOWN;

        expression
    };
    let expression = conservative(conservative(integer()).is_null());

    let Ok(folded) = Identity.fold_expression(expression);
    assert_eq!(folded.info.effects, ExpressionEffects::NONE);
}

#[test]
fn fallible_parameter_casts() {
    assert!(
        !effects(&typed_parameter(
            1,
            PostgresType::Uuid,
            ExpressionNullability::Nullable
        ))
        .fallible
    );
    assert!(effects(&text_parameter(1).cast(PostgresType::Uuid)).fallible);
    let vector = PostgresType::Vector {
        dimensions: Some(3),
    };
    assert!(
        effects(&typed_parameter(
            1,
            vector.clone(),
            ExpressionNullability::Nullable
        ))
        .fallible
    );
    assert!(
        effects(&typed_parameter(
            1,
            PostgresType::Array(Box::new(vector)),
            ExpressionNullability::Nullable
        ))
        .fallible
    );
    let timestamp = typed_parameter(
        2,
        PostgresType::TimestampTz,
        ExpressionNullability::Nullable,
    );
    assert!(!effects(&operand(1).contains(timestamp)).fallible);
    assert!(
        effects(&operand(1).contains(text_parameter(2).cast(PostgresType::TimestampTz))).fallible
    );
}

#[test]
fn fallible_casts_and_operators() {
    let text_column = Aliased::table(Table::OntologyIds).column(&OntologyIds::BaseUrl);
    let integer_parameter = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);

    assert!(!effects(&Expression::from(Constant::Null).cast(PostgresType::Uuid)).fallible);
    assert!(
        !effects(&typed_parameter(
            1,
            PostgresType::Text,
            ExpressionNullability::Nullable
        ))
        .fallible
    );
    assert!(!effects(&integer_parameter.clone().cast(PostgresType::Int4)).fallible);
    assert!(!text_column.info.effects.fallible);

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
        assert!(!cast.info.effects.fallible, "{source:?} -> {target:?}");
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
        assert!(cast.info.effects.fallible, "{source:?} -> {target:?}");
    }

    // an aggregate and a set-returning function can be total, and neither is removable.
    let count = Expression::from(Function::Count(None));
    let unnest = Expression::from(Function::Unnest(vec![operand(1)]));
    assert!(!count.info.effects.fallible && !count.info.effects.is_removable());
    assert!(!unnest.info.effects.fallible && !unnest.info.effects.is_removable());
    assert!(effects(&Expression::from(Function::RowNumber)).is_removable());

    // window calls are total when their function and window definition are.
    assert!(
        !effects(
            &Expression::from(Function::RowNumber).window(
                WindowDefinition::builder()
                    .partition_by(text_column)
                    .build()
            )
        )
        .fallible
    );
    assert!(
        effects(
            &Expression::from(Function::RowNumber).window(
                WindowDefinition::builder()
                    .partition_by(integer_parameter.clone().add(Constant::U32(1)))
                    .build()
            )
        )
        .fallible
    );

    assert!(effects(&integer_parameter.clone().add(Constant::U32(1))).fallible);
    assert!(effects(&integer_parameter.clone().subtract(Constant::U32(1))).fallible);
    assert!(effects(&integer_parameter.clone().multiply(Constant::U32(2))).fallible);
    assert!(effects(&integer_parameter.clone().divide(Constant::U32(2))).fallible);
    assert!(effects(&integer_parameter.clone().modulo(Constant::U32(2))).fallible);
    assert!(effects(&integer_parameter.negate()).fallible);
    assert!(effects(&operand(1).regex_match(text("a"))).fallible);
    assert!(effects(&Expression::hamming_distance(operand(1), operand(2),)).fallible);
}

#[test]
fn fallible_implicit_conversions() {
    let parameter = |index, r#type| typed_parameter(index, r#type, ExpressionNullability::Nullable);
    let numeric = || parameter(1, PostgresType::Numeric);
    let float = || parameter(2, PostgresType::Float8);
    let integer = || parameter(3, PostgresType::Int4);
    let integers = || parameter(5, PostgresType::Array(Box::new(PostgresType::Int4)));

    // Postgres compares `numeric` with `float8` as `float8`, and that conversion overflows.
    assert!(effects(&numeric().equal(float())).fallible);
    assert!(!effects(&integer().equal(numeric())).fallible);
    assert!(!effects(&integer().less(float())).fallible);
    assert!(
        effects(&numeric().r#in(parameter(
            2,
            PostgresType::Array(Box::new(PostgresType::Float8))
        )))
        .fallible
    );
    assert!(!effects(&integer().r#in(integers())).fallible);
    // operands of unknown type hide the conversion between them.
    assert!(effects(&operand(1).equal(operand(2))).fallible);
    // `record` comparison errors on fields of dissimilar types.
    assert!(effects(&Expression::row([integer()]).equal(Expression::row([integer()]))).fallible);
    let mut rows = operand(6);
    rows.info.r#type = ExpressionType::array(ExpressionType::Row(Box::new([ExpressionType::Int4])));
    rows.info.nullability = ExpressionNullability::NonNull;
    assert!(effects(&Expression::row([integer()]).r#in(rows)).fallible);

    // `CASE` and `COALESCE` convert every result to their common type.
    assert!(effects(&numeric().coalesce(float())).fallible);
    assert!(!effects(&integer().coalesce(numeric())).fallible);
    assert!(
        effects(&Expression::case_when(
            [(nullable_bool(4), numeric())],
            Some(float())
        ))
        .fallible
    );
    assert!(
        !effects(&Expression::case_when(
            [(nullable_bool(4), numeric())],
            None
        ))
        .fallible
    );
    assert!(effects(&operand(1).coalesce(operand(2))).fallible);
    assert!(!effects(&operand(1).coalesce(Constant::Null)).fallible);

    // rounding a negative `numeric` down can add a digit.
    assert!(effects(&numeric().floor()).fallible);
    assert!(!effects(&float().floor()).fallible);
    assert!(!effects(&integer().floor()).fallible);
    assert!(!effects(&numeric().trunc()).fallible);

    // a slice bound of another integer type is converted to `int4`.
    assert!(!effects(&integers().array_slice(Constant::U32(1), integer())).fallible);
    assert!(
        effects(&integers().array_slice(Constant::U32(1), parameter(2, PostgresType::Int8)))
            .fallible
    );
}

#[test]
fn fallible_partial_functions() {
    assert!(effects(&Expression::from(Function::Ln(Box::new(operand(1))))).fallible);
    assert!(
        effects(&Expression::from(Function::Substring {
            string: Box::new(operand(1)),
            start: Box::new(Constant::U32(1).into()),
        }))
        .fallible
    );
    assert!(
        effects(&Expression::from(Function::RegexpReplace {
            string: Box::new(operand(1)),
            pattern: Box::new(text("a").into()),
            replacement: Box::new(text("b").into()),
        }))
        .fallible
    );
    assert!(effects(&Expression::json_build_object([(operand(1), operand(2),)])).fallible);
    assert!(
        effects(&Expression::from(Function::JsonSet {
            target: Box::new(operand(1)),
            path: Box::new(operand(2)),
            value: Box::new(operand(3)),
        }))
        .fallible
    );
    assert!(
        effects(&Expression::from(Function::JsonPathQueryFirst(
            Box::new(operand(1)),
            Box::new(operand(2)),
        )))
        .fallible
    );
    assert!(
        effects(&Expression::from(Function::JsonPathQueryArray(
            Box::new(operand(1)),
            Box::new(operand(2)),
        )))
        .fallible
    );
    assert!(
        effects(
            &typed_parameter(1, PostgresType::TimestampTz, ExpressionNullability::NonNull)
                .extract_epoch_ms()
        )
        .fallible
    );
    assert!(effects(&Expression::binary_quantize(operand(1))).fallible);
    assert!(
        effects(&Expression::from(Function::L2Normalize(Box::new(operand(
            1
        )))))
        .fallible
    );
    assert!(
        effects(&Expression::from(Function::Subvector {
            vector: Box::new(operand(1)),
            start: 1,
            count: 3,
        }))
        .fallible
    );

    assert!(!effects(&operand(1).pg_input_is_valid(PostgresType::Uuid)).fallible);
    assert!(
        effects(&operand(1).pg_input_is_valid(PostgresType::Vector { dimensions: None })).fallible
    );
    assert!(
        effects(&operand(1).pg_input_is_valid(PostgresType::Array(Box::new(
            PostgresType::Vector {
                dimensions: Some(3)
            }
        ))))
        .fallible
    );
}

#[test]
fn subquery_effects() {
    let integer_parameter = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    let select_one =
        || SimpleSelect::builder().selects(vec![SelectExpression::new(Constant::U32(1))]);
    let exists = |select: SimpleSelect| Expression::exists(SelectStatement::from(select));

    // a scalar subquery is fallible and volatile, whatever its statement is.
    let scalar = Expression::new(ExpressionKind::Select(Box::new(SelectStatement::from(
        select_one().build(),
    ))));
    assert!(scalar.info.effects.fallible && scalar.info.effects.volatile);

    // so is a quantified subquery.
    let membership = integer_parameter
        .clone()
        .r#in(SelectStatement::from(select_one().build()));
    assert!(membership.info.effects.fallible && membership.info.effects.volatile);

    // `EXISTS` is fallible where a clause of its statement is.
    let total = exists(
        select_one()
            .from(FromItem::table(Table::OntologyIds).build())
            .where_clause(column().is_null())
            .build(),
    );
    assert!(total.info.effects.is_removable() && !total.info.effects.volatile);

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
    assert!(partial_where.info.effects.fallible);

    assert!(
        effects(&exists(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(
                    integer_parameter.clone().divide(Constant::U32(2))
                )])
                .build()
        ))
        .fallible
    );
    assert!(
        effects(&Expression::exists(
            SelectStatement::builder()
                .select_clause(select_one().build())
                .order_by(
                    OrderByClause::builder().sort_by(
                        SortBy::builder()
                            .expression(integer_parameter.negate())
                            .direction(SortDirection::Ascending)
                    ),
                )
                .build()
        ))
        .fallible
    );

    // a set-returning function in the `FROM` of a subquery decides the rows of the subquery.
    assert!(
        effects(&exists(
            select_one()
                .from(FromItem::function(Function::Unnest(vec![operand(1)])).build())
                .build()
        ))
        .is_removable()
    );
    assert!(
        effects(&exists(
            select_one()
                .from(FromItem::function(Function::JsonEach(Box::new(operand(1)))).build())
                .build()
        ))
        .fallible
    );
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
    assert!(effects(&aggregate(Function::Count(None))).is_removable());
    let column_aggregate = aggregate(Function::Count(Some(Box::new(column()))));
    assert!(
        !column_aggregate.info.effects.fallible && !column_aggregate.info.effects.is_removable()
    );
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
    assert!(effects(&sample(None)).is_removable() && effects(&sample(None)).volatile);
    assert!(effects(&sample(Some(7))).is_removable() && !effects(&sample(Some(7))).volatile);
}

#[test]
fn fallible_set_operation() {
    let select_one = || {
        SimpleSelect::builder()
            .selects(vec![SelectExpression::new(Constant::U32(1))])
            .build()
    };

    // a set operation converts the columns of both sides to a common type.
    assert!(
        effects(&Expression::exists(
            SelectStatement::builder()
                .select_clause(SelectClause::from(select_one()).set_operation(
                    SetOperator::Union,
                    None,
                    select_one(),
                ))
                .build()
        ))
        .fallible
    );
}

#[test]
fn fallible_bitwise_operations() {
    let integer_left = typed_parameter(1, PostgresType::Int4, ExpressionNullability::NonNull);
    let integer_right = typed_parameter(2, PostgresType::Int8, ExpressionNullability::NonNull);
    let bit = PostgresType::Bit {
        width: NonZero::new(3).expect("should be non-zero"),
    };
    let bit_left = typed_parameter(1, bit.clone(), ExpressionNullability::NonNull);
    let bit_right = typed_parameter(2, bit, ExpressionNullability::NonNull);

    assert!(!effects(&integer_left.clone().bitwise_and(integer_right.clone())).fallible);
    assert!(!effects(&integer_left.bitwise_or(integer_right)).fallible);
    assert!(effects(&bit_left.clone().bitwise_and(bit_right.clone())).fallible);
    assert!(effects(&bit_left.bitwise_or(bit_right)).fallible);
    assert!(effects(&operand(1).bitwise_and(operand(2))).fallible);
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

    assert!(
        effects(&Expression::from(Function::ArrayPositions(
            Box::new(array_parameter.clone()),
            Box::new(Constant::U32(1).into()),
        )))
        .fallible
    );

    assert!(!effects(&Expression::array_literal([], PostgresType::Int4)).fallible);
    assert!(
        !effects(&Expression::array_literal(
            [text_parameter(1)],
            PostgresType::Text
        ))
        .fallible
    );
    // an array element adds a dimension, and Postgres allows six.
    assert!(
        effects(&Expression::array_literal(
            [array_parameter.clone()],
            PostgresType::Array(Box::new(PostgresType::Int4))
        ))
        .fallible
    );
    assert!(effects(&Expression::array_literal([operand(1)], PostgresType::Text)).fallible);
    assert!(
        !effects(&Expression::array_literal(
            [integer_left.clone(), integer_left.clone()],
            PostgresType::Int4
        ))
        .fallible
    );
    // the trailing `::<type>[]` casts every element.
    assert!(
        !effects(&Expression::array_literal(
            [integer_left.clone(), integer_right.clone()],
            PostgresType::Int8
        ))
        .fallible
    );
    assert!(
        effects(&Expression::array_literal(
            [text_parameter(1)],
            PostgresType::Int4
        ))
        .fallible
    );
    assert!(
        effects(&Expression::array_literal(
            [integer_left, integer_right],
            PostgresType::Int4
        ))
        .fallible
    );
    assert!(
        effects(&Expression::array_literal(
            [array_parameter.clone(), array_parameter],
            PostgresType::Int4
        ))
        .fallible
    );
    assert!(
        effects(&Expression::array_literal(
            [operand(1), operand(2)],
            PostgresType::Int4
        ))
        .fallible
    );
    assert!(
        effects(&Expression::array_literal(
            [Constant::U32(1).into(), Constant::U32(2).into()],
            PostgresType::Array(Box::new(PostgresType::Int4))
        ))
        .fallible
    );
}

#[test]
fn fallible_concatenation() {
    let text_parameter = typed_parameter(1, PostgresType::Text, ExpressionNullability::NonNull);
    let text_array = typed_parameter(
        2,
        PostgresType::Array(Box::new(PostgresType::Text)),
        ExpressionNullability::NonNull,
    );
    assert!(!effects(&text_parameter.clone().concatenate(text_parameter.clone())).fallible);
    assert!(effects(&text_array.clone().concatenate(text_array)).fallible);
    assert!(effects(&text_parameter.concatenate(operand(2))).fallible);
}
