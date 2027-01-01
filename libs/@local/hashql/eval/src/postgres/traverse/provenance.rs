//! Rebuilds stored provenance JSON in the representation of its HashQL types.
//!
//! The store writes provenance under camelCase keys and tags an enum with a `type` string. It
//! leaves out an absent field and an empty list, and it writes entity IDs and timestamps as
//! strings. A HashQL value is read back by its type alone: a struct takes an object with exactly
//! its fields, and an enum is a union that takes the first variant an object fits. The
//! expressions built here produce that form from the stored one.

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, ColumnName, Constant, Expression, ExpressionKind, FromItem, Identifier, OrderByClause,
    PostgresType, SelectExpression, SimpleSelect, SortBy, TableName, TableReference,
};
use hashql_core::{
    symbol::{Symbol, sym},
    value::{Primitive, String},
};

use super::{object, optional};
use crate::postgres::DatabaseContext;

/// Allocates a text parameter for a string the store writes.
fn stored<A: Allocator>(db: &mut DatabaseContext<'_, A>, value: Symbol<'static>) -> Expression {
    db.parameters
        .primitive(Primitive::String(String::new(value)))
        .to_expr()
}

fn empty_list() -> Expression {
    Expression::from(query::Function::JsonBuildArray(Vec::new()))
}

/// Reads a timestamp stored as an RFC 3339 string under `key`, as epoch milliseconds.
///
/// Produces `(extract(epoch from (<object>->>'<key>')::timestamptz) * 1000)::int8`, which is
/// `NULL` when the key is absent. The epoch milliseconds match the HashQL `Timestamp`
/// representation the dedicated timestamp columns are read as.
pub(super) fn eval_jsonb_timestamp_as_epoch_ms(
    object: &Expression,
    key: &'static str,
) -> Expression {
    // Group the extraction so the cast applies to its result rather than to the key literal.
    object
        .clone()
        .json_extract_as_text(key)
        .grouped()
        .cast(PostgresType::TimestampTz)
        .extract_epoch_ms()
}

/// Builds the representation of an enum variant without fields, `{"<key>": null}`.
fn unit_variant<A: Allocator>(db: &mut DatabaseContext<'_, A>, key: Symbol<'static>) -> Expression {
    object(db, [(key, Expression::from(Constant::JsonNull))])
}

/// Selects the representation of an enum by the tag the store wrote.
///
/// Produces `CASE WHEN <tag> = <stored> THEN <variant> ... END`. A tag that names none of
/// `variants` yields `NULL`. No variant decodes from `NULL`, and the read fails instead of
/// reporting another variant.
fn tagged<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    tag: &Expression,
    variants: [(Symbol<'static>, Expression); N],
) -> Expression {
    Expression::case_when(
        variants
            .into_iter()
            .map(|(name, variant)| (tag.clone().equal(stored(db, name)), variant)),
        None,
    )
}

/// Selects the representation of an enum of variants without fields.
///
/// Each variant is the tag the store writes and the key its representation wraps.
fn unit_enum<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    tag: &Expression,
    variants: [(Symbol<'static>, Symbol<'static>); N],
) -> Expression {
    let variants = variants.map(|(name, key)| (name, unit_variant(db, key)));

    tagged(db, tag, variants)
}

/// Rebuilds the `OriginType` flattened into the `origin` of a stored edition provenance.
pub(super) fn eval_origin_type<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    provenance: &Expression,
) -> Expression {
    let origin = provenance.clone().json_extract("origin");

    // The store leaves `stepIds` out when a flow names no step.
    let flow = object(
        db,
        [(
            sym::step_ids,
            origin
                .clone()
                .json_extract("stepIds")
                .coalesce(empty_list()),
        )],
    );
    let variants = [
        (sym::kebab::web_app, unit_variant(db, sym::web_app)),
        (sym::kebab::mobile_app, unit_variant(db, sym::mobile_app)),
        (
            sym::kebab::browser_extension,
            unit_variant(db, sym::browser_extension),
        ),
        (sym::api, unit_variant(db, sym::api)),
        (sym::flow, flow),
        (sym::migration, unit_variant(db, sym::migration)),
        (sym::external, unit_variant(db, sym::external)),
    ];

    tagged(db, &origin.json_extract_as_text("type"), variants)
}

pub(super) fn eval_origin_field(provenance: &Expression, key: &'static str) -> Expression {
    provenance.clone().json_extract("origin").json_extract(key)
}

macro_rules! nz {
    ($value:expr) => {
        const { ::core::num::NonZero::new($value).unwrap() }
    };
}

/// Splits a stored entity ID into the fields of an `EntityId`.
///
/// The store writes `<web>~<uuid>`, followed by `~<draft>` when the ID names a draft. Subscripting
/// an array past its end reads `NULL`, which makes the draft of a two-part ID `None`.
fn eval_entity_id<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    entity_id: Expression,
) -> Expression {
    let parts = Expression::from(query::Function::StringToArray(
        Box::new(entity_id),
        Box::new(stored(db, sym::symbol::tilde)),
    ));

    object(
        db,
        [
            (sym::web_id, parts.clone().array_element(nz!(1))),
            (sym::entity_uuid, parts.clone().array_element(nz!(2))),
            (sym::draft_id, parts.array_element(nz!(3))),
        ],
    )
}

fn eval_location<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    location: &Expression,
) -> Expression {
    object(
        db,
        [
            (sym::name, location.clone().json_extract("name")),
            (sym::uri, location.clone().json_extract("uri")),
            (
                sym::description,
                location.clone().json_extract("description"),
            ),
        ],
    )
}

fn eval_source<A: Allocator>(db: &mut DatabaseContext<'_, A>, source: &Expression) -> Expression {
    let r#type = unit_enum(
        db,
        &source.clone().json_extract_as_text("type"),
        [
            (sym::webpage, sym::webpage),
            (sym::document, sym::document),
            (sym::integration, sym::integration),
        ],
    );

    let entity_id = source.clone().json_extract_as_text("entityId");
    let entity_id = optional(entity_id.clone(), eval_entity_id(db, entity_id));

    let location = source.clone().json_extract("location");
    let location = optional(location.clone(), eval_location(db, &location));

    object(
        db,
        [
            (sym::r#type, r#type),
            (sym::entity_id, entity_id),
            // The store leaves `authors` out when the list is empty.
            (
                sym::authors,
                source
                    .clone()
                    .json_extract("authors")
                    .coalesce(empty_list()),
            ),
            (sym::location, location),
            (
                sym::first_published,
                eval_jsonb_timestamp_as_epoch_ms(source, "firstPublished"),
            ),
            (
                sym::last_updated,
                eval_jsonb_timestamp_as_epoch_ms(source, "lastUpdated"),
            ),
            (
                sym::loaded_at,
                eval_jsonb_timestamp_as_epoch_ms(source, "loadedAt"),
            ),
        ],
    )
}

/// Rebuilds each element of the `sources` of a stored provenance, in the order of the array.
///
/// Produces:
/// ```sql
/// COALESCE(
///     (SELECT to_jsonb(array_agg(<source> ORDER BY "source"."ordinality" ASC))
///      FROM jsonb_array_elements(<provenance>->'sources')
///          WITH ORDINALITY AS "source"("value", "ordinality")),
///     jsonb_build_array()
/// )
/// ```
///
/// The store leaves `sources` out when the list is empty, and the aggregate over no rows is
/// `NULL`. The fallback makes both the empty list.
pub(super) fn eval_sources<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    provenance: &Expression,
) -> Expression {
    let alias = TableName::from(Identifier::from("source"));
    let value = ColumnName::from(Identifier::from("value"));
    let ordinality = ColumnName::from(Identifier::from("ordinality"));

    let column = |name: &ColumnName<'static>| {
        Expression::untyped_column(
            TableReference {
                schema: None,
                name: alias.clone(),
            },
            name.clone(),
        )
    };

    let elements = Expression::from(query::Function::ArrayAgg {
        expression: Box::new(eval_source(db, &column(&value))),
        order_by: Some(OrderByClause::from(SortBy::ascending(column(&ordinality)))),
    });

    let select = SimpleSelect::builder()
        .selects(vec![SelectExpression::new(query::Function::ToJson(
            Box::new(elements),
        ))])
        .from(FromItem::Function {
            lateral: false,
            function: query::Function::JsonArrayElements(Box::new(
                provenance.clone().json_extract("sources"),
            )),
            with_ordinality: true,
            alias: Some(alias.clone()),
            column_aliases: vec![value, ordinality],
        })
        .build();

    Expression::new(ExpressionKind::Select(Box::new(select.into())))
        .grouped()
        .coalesce(empty_list())
}

/// Rebuilds the stored `PropertyProvenance` of a link endpoint.
///
/// `edge` is a column that the join fills for every edge. Where `edge` is `NULL` the entity is no
/// link, and the result is `NULL`. The provenance column of an edge may itself be `NULL`, which the
/// store reads as no sources.
pub(super) fn eval_property_provenance<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    edge: Expression,
    provenance: &Expression,
) -> Expression {
    let sources = eval_sources(db, provenance);

    optional(edge, object(db, [(sym::sources, sources)]))
}

/// Rebuilds the `ActorType` of a stored edition provenance.
pub(super) fn eval_actor_type<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    provenance: &Expression,
) -> Expression {
    unit_enum(
        db,
        &provenance.clone().json_extract_as_text("actorType"),
        [
            (sym::user, sym::user),
            (sym::machine, sym::machine),
            (sym::ai, sym::ai),
        ],
    )
}
