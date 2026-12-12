//! The direct-type lookup over requested identities, under the frozen-snapshot regime.
//!
//! The statement executes on the dataset's one repeatable-read transaction. It resolves each
//! requested identity to its current edition at the dataset's axes and answers the edition's
//! direct types as ordinals into the bound type table - exactly the depth-0 type rows the node
//! stream carries. Result identity keys each answer, and the caller counts the answers against
//! its requests.

use hash_graph_postgres_store::store::postgres::query::{
    Binder, BoundStatement, CommonTableExpression, FromItem, Function, NonEmptyVec, PostgresType,
    SelectList, SelectStatement, SimpleSelect, WithClause,
};
use smallvec::SmallVec;
use tokio_postgres::{Row, types::ToSql};
use uuid::Uuid;

use super::{
    corpus,
    id::ArchivedEntityId,
    requests::requests,
    sql::{Axes, uuid_array},
    vocabulary::{CorpusTable, Requests, TypeRows},
};
use crate::{
    dataset::{TemporalAxes, postgres::PostgresDatasetError},
    identity::OntologyRowId,
};

/// The output columns of the node-type lookup.
pub(crate) struct NodeTypeColumns {
    /// The web the entity belongs to.
    pub web_id: usize,
    /// The entity's identity within its web.
    pub entity_uuid: usize,
    /// The direct-type ordinals, ascending.
    pub ordinals: usize,
}

/// Builds the direct-type lookup over the requested identities.
///
/// The statement resolves each identity to its current edition and answers that edition's
/// direct types as ascending type-table ordinals, the empty array when the edition lists none.
/// The caller counts the answers against its requests. A missing row is an identity that is
/// draft-only, archived, or absent at the axes.
///
/// # SQL
///
/// ```sql
/// WITH requests AS (<requests>), type_rows AS (<type_rows>)
/// SELECT requests.web_id, requests.entity_uuid,
///     COALESCE(type_rows.ordinals, ARRAY[]::int8[])
/// FROM requests
/// LEFT JOIN type_rows ON type_rows.entity_edition_id = requests.entity_edition_id
/// ```
pub(crate) fn node_type_statement<'params>(
    axes: &'params TemporalAxes,
    types: &'params (impl ToSql + Sync),
    web_ids: &'params (impl ToSql + Sync),
    entity_uuids: &'params (impl ToSql + Sync),
) -> BoundStatement<'params, NodeTypeColumns> {
    let mut binder = Binder::default();
    let axes_points = Axes::bind(&mut binder, axes);
    let types_placeholder = binder.bind(types, uuid_array());
    let web_ids = binder.bind(web_ids, uuid_array());
    let entity_uuids = binder.bind(entity_uuids, uuid_array());

    let mut select = SelectList::default();
    let columns = NodeTypeColumns {
        // requests.web_id
        web_id: select.output(CorpusTable::Requests.column(Requests::WebId)),
        // requests.entity_uuid
        entity_uuid: select.output(CorpusTable::Requests.column(Requests::EntityUuid)),
        // An edition holding no direct types has no `type_rows` row, and its answer is the
        // empty ordinal list rather than SQL NULL.
        // COALESCE(type_rows.ordinals, ARRAY[]::int8[])
        ordinals: select.output(CorpusTable::TypeRows.column(TypeRows::Ordinals).coalesce(
            Function::ArrayLiteral {
                elements: Vec::new(),
                element_type: PostgresType::Int8,
            },
        )),
    };

    let statement = SelectStatement::builder()
        .with({
            // WITH requests AS (<requests>), type_rows AS (<type_rows>)
            WithClause::builder().common_table_expressions(NonEmptyVec::from_array([
                CommonTableExpression::builder()
                    .name(CorpusTable::Requests)
                    .statement(requests(&axes_points, web_ids, entity_uuids)),
                CommonTableExpression::builder()
                    .name(CorpusTable::TypeRows)
                    .statement(corpus::type_rows::<Requests>(types_placeholder)),
            ]))
        })
        .select_clause(
            SimpleSelect::builder()
                .selects(select.into_selects())
                .from({
                    // FROM requests
                    // LEFT JOIN type_rows
                    //   ON type_rows.entity_edition_id = requests.entity_edition_id
                    FromItem::table(CorpusTable::Requests).build().left_join_on(
                        FromItem::table(CorpusTable::TypeRows).build(),
                        vec![
                            CorpusTable::TypeRows
                                .column(TypeRows::EntityEditionId)
                                .equal(CorpusTable::Requests.column(Requests::EntityEditionId)),
                        ],
                    )
                }),
        )
        .build();

    BoundStatement::new(&statement, binder, columns)
}

/// Converts a column of SQL ordinals into ontology row references.
///
/// # Errors
///
/// Returns [`PostgresDatasetError::Ordinal`] carrying the first ordinal that is not a `u64`, which
/// is a negative value, since the signed column is the only width mismatch a store can deliver.
pub(crate) fn ontology_rows(
    ordinals: Vec<i64>,
) -> Result<SmallVec<OntologyRowId, 2>, PostgresDatasetError> {
    ordinals
        .into_iter()
        .map(|ordinal| {
            u64::try_from(ordinal)
                .map(OntologyRowId::new)
                .map_err(|_error| PostgresDatasetError::Ordinal { value: ordinal })
        })
        .collect()
}

/// Decodes one direct-type row.
///
/// # Errors
///
/// Returns [`PostgresDatasetError`]: [`Query`] when a selected column does not read back at the
/// type the decode asks for, then [`Ordinal`] when the ordinal column carries a value that is not
/// a row reference. An edition with no direct types does not fail here, because the statement
/// coalesces its absent row to the empty ordinal array.
///
/// [`Query`]: PostgresDatasetError::Query
/// [`Ordinal`]: PostgresDatasetError::Ordinal
pub(crate) fn decode_node_types(
    row: &Row,
    columns: &NodeTypeColumns,
) -> Result<(ArchivedEntityId, SmallVec<OntologyRowId, 2>), PostgresDatasetError> {
    let web_id: Uuid = row.try_get(columns.web_id)?;
    let entity_uuid: Uuid = row.try_get(columns.entity_uuid)?;
    let ordinals: Vec<i64> = row.try_get(columns.ordinals)?;

    Ok((
        ArchivedEntityId {
            web_id: web_id.into(),
            entity_uuid: entity_uuid.into(),
        },
        ontology_rows(ordinals)?,
    ))
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::{super::sql::assert_placeholders_dense, node_type_statement};
    use crate::dataset::TemporalAxes;

    /// The statement cites exactly the parameters it binds.
    #[test]
    fn statement_cites_its_whole_bind_list() {
        let axes = TemporalAxes::now();
        let types = vec![Uuid::nil()];
        let web_ids = vec![Uuid::nil()];
        let entity_uuids = vec![Uuid::nil()];

        let statement = node_type_statement(&axes, &types, &web_ids, &entity_uuids);
        assert_placeholders_dense(&statement.sql, statement.parameters.len());
    }

    #[test]
    fn statement_text() {
        let axes = TemporalAxes::now();
        let types = vec![Uuid::nil()];
        let web_ids = vec![Uuid::nil()];
        let entity_uuids = vec![Uuid::nil()];

        let statement = node_type_statement(&axes, &types, &web_ids, &entity_uuids);
        insta::assert_snapshot!(statement.sql);
    }
}
