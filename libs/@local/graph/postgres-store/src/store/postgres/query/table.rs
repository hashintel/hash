use core::{
    fmt::{self, Debug},
    hash::Hash,
    iter::{Chain, Once, once},
    num::NonZero,
};

use hash_graph_store::{
    filter::{JsonPath, ParameterType},
    subgraph::edges::EdgeDirection,
};
use hash_graph_temporal_versioning::TimeAxis;
use postgres_types::ToSql;

use super::{
    ParameterIndex,
    ast::{ColumnName, ColumnReference, TableName, TableReference},
    nullability::Nullability,
    postgres_type::{BitWidth, PostgresType},
};
use crate::store::postgres::query::{
    Constant, Expression, ExpressionCollation, ExpressionType, JoinType,
};

/// The name of a [`Table`] in the Postgres database.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum Table {
    OntologyIds,
    OntologyTemporalMetadata,
    OntologyOwnedMetadata,
    OntologyExternalMetadata,
    OntologyAdditionalMetadata,
    DataTypes,
    DataTypeEmbeddings,
    DataTypeConversions,
    DataTypeConversionAggregation,
    PropertyTypes,
    PropertyTypeEmbeddings,
    EntityTypes,
    EntityTypeEmbeddings,
    EntityIds,
    EntityDrafts,
    EntityTemporalMetadata,
    EntityEditions,
    EntityEditionCache,
    EntityEmbeddings,
    EntityIsOfType,
    EntityHasLeftEntity,
    EntityHasRightEntity,
    EntityEdge,
    Action,
    ActionHierarchy,
    Policy,
    PolicyEdition,
    PolicyAction,
    UserActor,
    MachineActor,
    AiActor,
    Web,
    Team,
    Role,
    ActorRole,
    Reference(ReferenceTable),
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum ReferenceTable {
    DataTypeInheritsFrom { inheritance_depth: Option<u32> },
    PropertyTypeConstrainsValuesOn,
    PropertyTypeConstrainsPropertiesOn,
    EntityTypeConstrainsPropertiesOn { inheritance_depth: Option<u32> },
    EntityTypeInheritsFrom { inheritance_depth: Option<u32> },
    EntityTypeConstrainsLinksOn { inheritance_depth: Option<u32> },
    EntityTypeConstrainsLinkDestinationsOn { inheritance_depth: Option<u32> },
    EntityIsOfType { inheritance_depth: Option<u32> },
    EntityHasLeftEntity,
    EntityHasRightEntity,
}

impl ReferenceTable {
    #[must_use]
    pub const fn inheritance_depth_column(self) -> Option<Column> {
        match self {
            Self::DataTypeInheritsFrom { inheritance_depth } => Some(Column::DataTypeInheritsFrom(
                DataTypeInheritsFrom::Depth,
                inheritance_depth,
            )),
            Self::EntityTypeConstrainsPropertiesOn { inheritance_depth } => {
                Some(Column::EntityTypeConstrainsPropertiesOn(
                    EntityTypeConstrainsPropertiesOn::InheritanceDepth,
                    inheritance_depth,
                ))
            }
            Self::EntityTypeInheritsFrom { inheritance_depth } => Some(
                Column::EntityTypeInheritsFrom(EntityTypeInheritsFrom::Depth, inheritance_depth),
            ),
            Self::EntityTypeConstrainsLinksOn { inheritance_depth } => {
                Some(Column::EntityTypeConstrainsLinksOn(
                    EntityTypeConstrainsLinksOn::InheritanceDepth,
                    inheritance_depth,
                ))
            }
            Self::EntityTypeConstrainsLinkDestinationsOn { inheritance_depth } => {
                Some(Column::EntityTypeConstrainsLinkDestinationsOn(
                    EntityTypeConstrainsLinkDestinationsOn::InheritanceDepth,
                    inheritance_depth,
                ))
            }
            Self::EntityIsOfType { inheritance_depth } => Some(Column::EntityIsOfType(
                EntityIsOfType::InheritanceDepth,
                inheritance_depth,
            )),
            Self::PropertyTypeConstrainsValuesOn
            | Self::PropertyTypeConstrainsPropertiesOn
            | Self::EntityHasLeftEntity
            | Self::EntityHasRightEntity => None,
        }
    }

    #[must_use]
    pub const fn source_relation(self) -> ForeignKeyReference {
        match self {
            Self::DataTypeInheritsFrom { inheritance_depth } => ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::DataTypeInheritsFrom(
                    DataTypeInheritsFrom::SourceDataTypeOntologyId,
                    inheritance_depth,
                ),
                join_type: JoinType::LeftOuter,
            },
            Self::PropertyTypeConstrainsValuesOn => ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::PropertyTypeConstrainsValuesOn(
                    PropertyTypeConstrainsValuesOn::SourcePropertyTypeOntologyId,
                ),
                join_type: JoinType::LeftOuter,
            },
            Self::PropertyTypeConstrainsPropertiesOn => ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::PropertyTypeConstrainsPropertiesOn(
                    PropertyTypeConstrainsPropertiesOn::SourcePropertyTypeOntologyId,
                ),
                join_type: JoinType::LeftOuter,
            },
            Self::EntityTypeConstrainsPropertiesOn { inheritance_depth } => {
                ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::EntityTypeConstrainsPropertiesOn(
                        EntityTypeConstrainsPropertiesOn::SourceEntityTypeOntologyId,
                        inheritance_depth,
                    ),
                    join_type: JoinType::LeftOuter,
                }
            }
            Self::EntityTypeInheritsFrom { inheritance_depth } => ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::EntityTypeInheritsFrom(
                    EntityTypeInheritsFrom::SourceEntityTypeOntologyId,
                    inheritance_depth,
                ),
                join_type: JoinType::LeftOuter,
            },
            Self::EntityTypeConstrainsLinksOn { inheritance_depth } => {
                ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::EntityTypeConstrainsLinksOn(
                        EntityTypeConstrainsLinksOn::SourceEntityTypeOntologyId,
                        inheritance_depth,
                    ),
                    join_type: JoinType::LeftOuter,
                }
            }
            Self::EntityTypeConstrainsLinkDestinationsOn { inheritance_depth } => {
                ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::EntityTypeConstrainsLinkDestinationsOn(
                        EntityTypeConstrainsLinkDestinationsOn::SourceEntityTypeOntologyId,
                        inheritance_depth,
                    ),
                    join_type: JoinType::LeftOuter,
                }
            }
            Self::EntityIsOfType { inheritance_depth } => ForeignKeyReference::Single {
                on: Column::EntityTemporalMetadata(EntityTemporalMetadata::EditionId),
                join: Column::EntityIsOfType(EntityIsOfType::EntityEditionId, inheritance_depth),
                join_type: JoinType::Inner,
            },
            Self::EntityHasLeftEntity => ForeignKeyReference::Double {
                on: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join: [
                    Column::EntityHasLeftEntity(EntityHasLeftEntity::WebId),
                    Column::EntityHasLeftEntity(EntityHasLeftEntity::EntityUuid),
                ],
                join_type: JoinType::LeftOuter,
            },
            Self::EntityHasRightEntity => ForeignKeyReference::Double {
                on: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join: [
                    Column::EntityHasRightEntity(EntityHasRightEntity::WebId),
                    Column::EntityHasRightEntity(EntityHasRightEntity::EntityUuid),
                ],
                join_type: JoinType::LeftOuter,
            },
        }
    }

    #[must_use]
    pub const fn target_relation(self) -> ForeignKeyReference {
        match self {
            Self::DataTypeInheritsFrom { inheritance_depth } => ForeignKeyReference::Single {
                on: Column::DataTypeInheritsFrom(
                    DataTypeInheritsFrom::TargetDataTypeOntologyId,
                    inheritance_depth,
                ),
                join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join_type: JoinType::RightOuter,
            },
            Self::PropertyTypeConstrainsValuesOn => ForeignKeyReference::Single {
                on: Column::PropertyTypeConstrainsValuesOn(
                    PropertyTypeConstrainsValuesOn::TargetDataTypeOntologyId,
                ),
                join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join_type: JoinType::RightOuter,
            },
            Self::PropertyTypeConstrainsPropertiesOn => ForeignKeyReference::Single {
                on: Column::PropertyTypeConstrainsPropertiesOn(
                    PropertyTypeConstrainsPropertiesOn::TargetPropertyTypeOntologyId,
                ),
                join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join_type: JoinType::RightOuter,
            },
            Self::EntityTypeConstrainsPropertiesOn { inheritance_depth } => {
                ForeignKeyReference::Single {
                    on: Column::EntityTypeConstrainsPropertiesOn(
                        EntityTypeConstrainsPropertiesOn::TargetPropertyTypeOntologyId,
                        inheritance_depth,
                    ),
                    join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join_type: JoinType::RightOuter,
                }
            }
            Self::EntityTypeInheritsFrom { inheritance_depth } => ForeignKeyReference::Single {
                on: Column::EntityTypeInheritsFrom(
                    EntityTypeInheritsFrom::TargetEntityTypeOntologyId,
                    inheritance_depth,
                ),
                join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join_type: JoinType::RightOuter,
            },
            Self::EntityTypeConstrainsLinksOn { inheritance_depth } => {
                ForeignKeyReference::Single {
                    on: Column::EntityTypeConstrainsLinksOn(
                        EntityTypeConstrainsLinksOn::TargetEntityTypeOntologyId,
                        inheritance_depth,
                    ),
                    join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join_type: JoinType::RightOuter,
                }
            }
            Self::EntityTypeConstrainsLinkDestinationsOn { inheritance_depth } => {
                ForeignKeyReference::Single {
                    on: Column::EntityTypeConstrainsLinkDestinationsOn(
                        EntityTypeConstrainsLinkDestinationsOn::TargetEntityTypeOntologyId,
                        inheritance_depth,
                    ),
                    join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join_type: JoinType::RightOuter,
                }
            }
            Self::EntityIsOfType { inheritance_depth } => ForeignKeyReference::Single {
                on: Column::EntityIsOfType(EntityIsOfType::EntityTypeOntologyId, inheritance_depth),
                join: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join_type: JoinType::Inner,
            },
            Self::EntityHasLeftEntity => ForeignKeyReference::Double {
                on: [
                    Column::EntityHasLeftEntity(EntityHasLeftEntity::LeftEntityWebId),
                    Column::EntityHasLeftEntity(EntityHasLeftEntity::LeftEntityUuid),
                ],
                join: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join_type: JoinType::RightOuter,
            },
            Self::EntityHasRightEntity => ForeignKeyReference::Double {
                on: [
                    Column::EntityHasRightEntity(EntityHasRightEntity::RightEntityWebId),
                    Column::EntityHasRightEntity(EntityHasRightEntity::RightEntityUuid),
                ],
                join: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join_type: JoinType::RightOuter,
            },
        }
    }
}

impl ReferenceTable {
    const fn as_str(self) -> &'static str {
        match self {
            Self::DataTypeInheritsFrom {
                inheritance_depth: _,
            } => "data_type_inherits_from",
            Self::PropertyTypeConstrainsValuesOn => "property_type_constrains_values_on",
            Self::PropertyTypeConstrainsPropertiesOn => "property_type_constrains_properties_on",
            Self::EntityTypeConstrainsPropertiesOn {
                inheritance_depth: _,
            } => "entity_type_constrains_properties_on",
            Self::EntityTypeInheritsFrom {
                inheritance_depth: _,
            } => "entity_type_inherits_from",
            Self::EntityTypeConstrainsLinksOn {
                inheritance_depth: _,
            } => "entity_type_constrains_links_on",
            Self::EntityTypeConstrainsLinkDestinationsOn {
                inheritance_depth: _,
            } => "entity_type_constrains_link_destinations_on",
            Self::EntityIsOfType {
                inheritance_depth: _,
            } => "entity_is_of_type",
            Self::EntityHasLeftEntity => "entity_has_left_entity",
            Self::EntityHasRightEntity => "entity_has_right_entity",
        }
    }
}

impl Table {
    /// Renders the alias-qualified table name under the compiler's `{name}_{c}_{d}_{n}` scheme.
    #[must_use]
    pub fn aliased_name(self, alias: Alias) -> TableName<'static> {
        alias.qualify(self.as_str())
    }

    #[must_use]
    pub fn aliased(self, alias: Alias) -> TableReference<'static> {
        TableReference {
            schema: None,
            name: self.aliased_name(alias),
        }
    }

    #[must_use]
    pub fn name(self) -> TableName<'static> {
        TableName::from(self)
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::OntologyIds => "ontology_ids",
            Self::OntologyTemporalMetadata => "ontology_temporal_metadata",
            Self::OntologyOwnedMetadata => "ontology_owned_metadata",
            Self::OntologyExternalMetadata => "ontology_external_metadata",
            Self::OntologyAdditionalMetadata => "ontology_additional_metadata",
            Self::DataTypes => "data_types",
            Self::DataTypeEmbeddings => "data_type_embeddings",
            Self::DataTypeConversions => "data_type_conversions",
            Self::DataTypeConversionAggregation => "data_type_conversion_aggregation",
            Self::PropertyTypes => "property_types",
            Self::PropertyTypeEmbeddings => "property_type_embeddings",
            Self::EntityTypes => "entity_types",
            Self::EntityTypeEmbeddings => "entity_type_embeddings",
            Self::EntityIds => "entity_ids",
            Self::EntityDrafts => "entity_drafts",
            Self::EntityTemporalMetadata => "entity_temporal_metadata",
            Self::EntityEditions => "entity_editions",
            Self::EntityEditionCache => "entity_edition_cache",
            Self::EntityEmbeddings => "entity_embeddings",
            Self::EntityIsOfType => "entity_is_of_type",
            Self::EntityHasLeftEntity => "entity_has_left_entity",
            Self::EntityHasRightEntity => "entity_has_right_entity",
            Self::EntityEdge => "entity_edge",
            Self::Action => "action",
            Self::ActionHierarchy => "action_hierarchy",
            Self::Policy => "policy",
            Self::PolicyEdition => "policy_edition",
            Self::PolicyAction => "policy_action",
            Self::UserActor => "user_actor",
            Self::MachineActor => "machine_actor",
            Self::AiActor => "ai_actor",
            Self::Web => "web",
            Self::Team => "team",
            Self::Role => "role",
            Self::ActorRole => "actor_role",
            Self::Reference(table) => table.as_str(),
        }
    }
}

/// The `jsonb_typeof` names of the values a [`JsonField::ScalarEntries`] read delivers inline.
const JSON_SCALAR_TYPES: &[&str] = &["string", "number", "boolean", "null"];

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum JsonField<'p> {
    JsonPath(&'p JsonPath<'p>),
    JsonPathParameter(ParameterIndex),
    StaticText(&'static str),
    /// 1-based Postgres array subscript, e.g. `("table"."column")[1]`.
    ///
    /// Filter parameters against subscripted columns are typed as [`ParameterType::Text`],
    /// so this is only valid for text arrays.
    ArrayElement(NonZero<usize>),
    /// The object's scalar entries, aggregated into one `jsonb` map.
    ///
    /// Compiles to a scalar subquery over `jsonb_each` that keeps every entry whose value is a
    /// string, a number, a boolean, or an explicit null, and reads SQL `NULL` when no entry
    /// qualifies. The qualifying type names travel as a bound parameter, so
    /// [`into_owned`](Self::into_owned) converts this to
    /// [`ScalarEntriesParameter`](Self::ScalarEntriesParameter).
    ScalarEntries,
    /// [`ScalarEntries`](Self::ScalarEntries) with its type names bound at the parameter index.
    ScalarEntriesParameter(ParameterIndex),
    /// The object's whole entry count, as `int4`.
    ///
    /// Compiles to a scalar subquery over `jsonb_each`, so it also counts the entries a
    /// [`ScalarEntries`](Self::ScalarEntries) read of the same column excludes.
    EntryCount,
    Label {
        inheritance_depth: Option<u32>,
    },
}

impl<'p> JsonField<'p> {
    #[must_use]
    pub const fn into_owned(
        self,
        current_parameter_index: ParameterIndex,
    ) -> (JsonField<'static>, Option<&'p (dyn ToSql + Sync)>) {
        match self {
            Self::JsonPath(path) => (
                JsonField::JsonPathParameter(current_parameter_index),
                Some(path),
            ),
            Self::JsonPathParameter(index) => (JsonField::JsonPathParameter(index), None),
            Self::StaticText(text) => (JsonField::StaticText(text), None),
            Self::ArrayElement(index) => (JsonField::ArrayElement(index), None),
            Self::ScalarEntries => (
                JsonField::ScalarEntriesParameter(current_parameter_index),
                Some(&JSON_SCALAR_TYPES),
            ),
            Self::ScalarEntriesParameter(index) => (JsonField::ScalarEntriesParameter(index), None),
            Self::EntryCount => (JsonField::EntryCount, None),
            Self::Label { inheritance_depth } => (JsonField::Label { inheritance_depth }, None),
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum StaticJsonField {
    JsonPathParameter(usize),
    StaticText(&'static str),
    StaticJson(&'static str),
}

/// A relation column addressable by SQL name with a known [`PostgresType`] and [`Nullability`].
pub trait DatabaseColumn<'name> {
    /// Returns the column name inside its owning relation.
    fn name(&self) -> ColumnName<'name>;

    /// The Postgres type of the column as stored in the database.
    fn postgres_type(&self) -> PostgresType;

    /// Returns whether the column carries a `NOT NULL` constraint on a matched row of its
    /// relation.
    ///
    /// Defaults to [`Nullability::Nullable`] so synthetic subquery and CTE columns remain sound
    /// without an explicit proof of non-nullness.
    fn nullability(&self) -> Nullability {
        Nullability::Nullable
    }

    /// Collation the definition of the column gives it.
    ///
    /// Defaults to [`ExpressionCollation::Unknown`] for a collatable type so synthetic subquery
    /// and CTE columns remain sound without a stated collation, and to
    /// [`ExpressionCollation::None`] for every other type.
    fn collation(&self) -> ExpressionCollation {
        if ExpressionType::from(&self.postgres_type()).is_collatable() {
            ExpressionCollation::Unknown
        } else {
            ExpressionCollation::None
        }
    }
}

/// A column the query compiler accepts filter parameters for.
pub trait FilterColumn<'name>: DatabaseColumn<'name> {
    /// The logical type filter values compared against this column must have.
    fn parameter_type(&self) -> ParameterType;

    /// Whether the column holds an array of textual values ([`BaseUrl`] and
    /// [`VersionedUrl`] columns transpile to `text[]`).
    ///
    /// [`BaseUrl`]: ParameterType::BaseUrl
    /// [`VersionedUrl`]: ParameterType::VersionedUrl
    fn is_text_array(&self) -> bool {
        matches!(
            self.parameter_type(),
            ParameterType::Vector(inner) if matches!(
                *inner,
                ParameterType::Text | ParameterType::BaseUrl | ParameterType::VersionedUrl
            )
        )
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum OntologyIds {
    OntologyId,
    BaseUrl,
    Version,
    LatestVersion,
}

impl DatabaseColumn<'_> for OntologyIds {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::BaseUrl => "base_url".into(),
            Self::Version => "version".into(),
            Self::LatestVersion => "latest_version".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::BaseUrl => PostgresType::Text,
            Self::Version | Self::LatestVersion => PostgresType::Int8,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::BaseUrl | Self::Version => Nullability::NonNull,
            Self::LatestVersion => Nullability::Nullable,
        }
    }

    fn collation(&self) -> ExpressionCollation {
        match self {
            Self::BaseUrl => ExpressionCollation::Default,
            Self::OntologyId | Self::Version | Self::LatestVersion => ExpressionCollation::None,
        }
    }
}

impl FilterColumn<'_> for OntologyIds {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::BaseUrl => ParameterType::Text,
            Self::Version | Self::LatestVersion => ParameterType::OntologyTypeVersion,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum OntologyOwnedMetadata {
    OntologyId,
    WebId,
}

impl DatabaseColumn<'_> for OntologyOwnedMetadata {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::WebId => "web_id".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId | Self::WebId => PostgresType::Uuid,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::WebId => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for OntologyOwnedMetadata {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId | Self::WebId => ParameterType::Uuid,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum OntologyExternalMetadata {
    OntologyId,
    FetchedAt,
}

impl DatabaseColumn<'_> for OntologyExternalMetadata {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::FetchedAt => "fetched_at".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::FetchedAt => PostgresType::TimestampTz,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::FetchedAt => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for OntologyExternalMetadata {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::FetchedAt => ParameterType::Timestamp,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum OntologyAdditionalMetadata {
    OntologyId,
    AdditionalMetadata,
}

impl DatabaseColumn<'_> for OntologyAdditionalMetadata {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::AdditionalMetadata => "additional_metadata".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::AdditionalMetadata => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::AdditionalMetadata => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for OntologyAdditionalMetadata {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::AdditionalMetadata => ParameterType::Object,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum OntologyTemporalMetadata {
    OntologyId,
    TransactionTime,
    Provenance,
}

impl DatabaseColumn<'_> for OntologyTemporalMetadata {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::TransactionTime => "transaction_time".into(),
            Self::Provenance => "provenance".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::TransactionTime => PostgresType::TstzRange,
            Self::Provenance => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::TransactionTime | Self::Provenance => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for OntologyTemporalMetadata {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::TransactionTime => ParameterType::TimeInterval,
            Self::Provenance => ParameterType::Any,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum OwnedOntologyMetadata {
    OntologyId,
    WebId,
}

impl DatabaseColumn<'_> for OwnedOntologyMetadata {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::WebId => "web_id".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId | Self::WebId => PostgresType::Uuid,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::WebId => Nullability::NonNull,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum DataTypes {
    OntologyId,
    Schema,
    ClosedSchema,
}

impl DatabaseColumn<'_> for DataTypes {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::Schema => "schema".into(),
            Self::ClosedSchema => "closed_schema".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::Schema | Self::ClosedSchema => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::Schema | Self::ClosedSchema => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for DataTypes {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::Schema | Self::ClosedSchema => ParameterType::Any,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum DataTypeConversions {
    SourceDataTypeOntologyId,
    TargetDataTypeBaseUrl,
    Into,
    From,
}

impl DatabaseColumn<'_> for DataTypeConversions {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceDataTypeOntologyId => "source_data_type_ontology_id".into(),
            Self::TargetDataTypeBaseUrl => "target_data_type_base_url".into(),
            Self::Into => "into".into(),
            Self::From => "from".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceDataTypeOntologyId => PostgresType::Uuid,
            Self::TargetDataTypeBaseUrl => PostgresType::Text,
            Self::Into | Self::From => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceDataTypeOntologyId
            | Self::TargetDataTypeBaseUrl
            | Self::Into
            | Self::From => Nullability::NonNull,
        }
    }

    fn collation(&self) -> ExpressionCollation {
        match self {
            Self::TargetDataTypeBaseUrl => ExpressionCollation::Default,
            Self::SourceDataTypeOntologyId | Self::Into | Self::From => ExpressionCollation::None,
        }
    }
}

impl FilterColumn<'_> for DataTypeConversions {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceDataTypeOntologyId => ParameterType::Uuid,
            Self::TargetDataTypeBaseUrl => ParameterType::BaseUrl,
            Self::Into | Self::From => ParameterType::Object,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum DataTypeConversionAggregation {
    SourceDataTypeOntologyId,
    TargetDataTypeBaseUrls,
    Intos,
    Froms,
}

impl DatabaseColumn<'_> for DataTypeConversionAggregation {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceDataTypeOntologyId => "source_data_type_ontology_id".into(),
            Self::TargetDataTypeBaseUrls => "target_data_type_base_urls".into(),
            Self::Intos => "intos".into(),
            Self::Froms => "froms".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceDataTypeOntologyId => PostgresType::Uuid,
            Self::TargetDataTypeBaseUrls => PostgresType::Array(Box::new(PostgresType::Text)),
            Self::Intos | Self::Froms => PostgresType::Array(Box::new(PostgresType::JsonB)),
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceDataTypeOntologyId
            | Self::TargetDataTypeBaseUrls
            | Self::Intos
            | Self::Froms => Nullability::NonNull,
        }
    }

    fn collation(&self) -> ExpressionCollation {
        match self {
            Self::TargetDataTypeBaseUrls => ExpressionCollation::Default,
            Self::SourceDataTypeOntologyId | Self::Intos | Self::Froms => ExpressionCollation::None,
        }
    }
}

impl FilterColumn<'_> for DataTypeConversionAggregation {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceDataTypeOntologyId => ParameterType::Uuid,
            Self::TargetDataTypeBaseUrls => ParameterType::Vector(Box::new(ParameterType::BaseUrl)),
            Self::Intos | Self::Froms => ParameterType::Vector(Box::new(ParameterType::Object)),
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum PropertyTypes {
    OntologyId,
    Schema,
}

impl DatabaseColumn<'_> for PropertyTypes {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::Schema => "schema".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::Schema => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::Schema => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for PropertyTypes {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::Schema => ParameterType::Any,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTypes {
    OntologyId,
    Schema,
    ClosedSchema,
}

impl DatabaseColumn<'_> for EntityTypes {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::Schema => "schema".into(),
            Self::ClosedSchema => "closed_schema".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::Schema | Self::ClosedSchema => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::Schema | Self::ClosedSchema => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for EntityTypes {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::Schema | Self::ClosedSchema => ParameterType::Any,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityEditionCache {
    EntityEditionId,
    DirectTypes,
    Labels,
    LabelProperties,
    TypeTitles,
    BaseUrls,
    Versions,
    VersionedUrls,
}

impl DatabaseColumn<'_> for EntityEditionCache {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::EntityEditionId => "entity_edition_id".into(),
            Self::DirectTypes => "direct_types".into(),
            Self::Labels => "labels".into(),
            Self::LabelProperties => "label_properties".into(),
            Self::TypeTitles => "type_titles".into(),
            Self::BaseUrls => "base_urls".into(),
            Self::Versions => "versions".into(),
            Self::VersionedUrls => "versioned_urls".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::EntityEditionId => PostgresType::Uuid,
            Self::DirectTypes => PostgresType::Int4,
            Self::Labels
            | Self::LabelProperties
            | Self::TypeTitles
            | Self::BaseUrls
            | Self::VersionedUrls => PostgresType::Array(Box::new(PostgresType::Text)),
            Self::Versions => PostgresType::Array(Box::new(PostgresType::Int8)),
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::EntityEditionId
            | Self::DirectTypes
            | Self::TypeTitles
            | Self::BaseUrls
            | Self::Versions
            | Self::VersionedUrls => Nullability::NonNull,
            Self::Labels | Self::LabelProperties => Nullability::Nullable,
        }
    }

    fn collation(&self) -> ExpressionCollation {
        match self {
            Self::Labels
            | Self::LabelProperties
            | Self::TypeTitles
            | Self::BaseUrls
            | Self::VersionedUrls => ExpressionCollation::Default,
            Self::EntityEditionId | Self::DirectTypes | Self::Versions => ExpressionCollation::None,
        }
    }
}

impl FilterColumn<'_> for EntityEditionCache {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::EntityEditionId => ParameterType::Uuid,
            Self::DirectTypes => ParameterType::Integer,
            Self::Labels | Self::TypeTitles => ParameterType::Vector(Box::new(ParameterType::Text)),
            Self::LabelProperties | Self::BaseUrls => {
                ParameterType::Vector(Box::new(ParameterType::BaseUrl))
            }
            Self::Versions => ParameterType::Vector(Box::new(ParameterType::OntologyTypeVersion)),
            Self::VersionedUrls => ParameterType::Vector(Box::new(ParameterType::VersionedUrl)),
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityIds {
    WebId,
    EntityUuid,
    Provenance,
    ReadOnly,
    CreatedById,
    CreatedAtTransactionTime,
    CreatedAtDecisionTime,
    DeletedById,
    DeletedAtTransactionTime,
    DeletedAtDecisionTime,
}

impl DatabaseColumn<'_> for EntityIds {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::WebId => "web_id".into(),
            Self::EntityUuid => "entity_uuid".into(),
            Self::Provenance => "provenance".into(),
            Self::ReadOnly => "read_only".into(),
            Self::CreatedById => "created_by_id".into(),
            Self::CreatedAtTransactionTime => "created_at_transaction_time".into(),
            Self::CreatedAtDecisionTime => "created_at_decision_time".into(),
            Self::DeletedById => "deleted_by_id".into(),
            Self::DeletedAtTransactionTime => "deleted_at_transaction_time".into(),
            Self::DeletedAtDecisionTime => "deleted_at_decision_time".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::WebId | Self::EntityUuid | Self::CreatedById | Self::DeletedById => {
                PostgresType::Uuid
            }
            Self::Provenance => PostgresType::JsonB,
            Self::ReadOnly => PostgresType::Bool,
            Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime
            | Self::DeletedAtTransactionTime
            | Self::DeletedAtDecisionTime => PostgresType::TimestampTz,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::WebId
            | Self::EntityUuid
            | Self::Provenance
            | Self::ReadOnly
            | Self::CreatedById
            | Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime => Nullability::NonNull,
            Self::DeletedById | Self::DeletedAtTransactionTime | Self::DeletedAtDecisionTime => {
                Nullability::Nullable
            }
        }
    }
}

impl FilterColumn<'_> for EntityIds {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::WebId | Self::EntityUuid | Self::CreatedById | Self::DeletedById => {
                ParameterType::Uuid
            }
            Self::Provenance => ParameterType::Any,
            Self::ReadOnly => ParameterType::Boolean,
            Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime
            | Self::DeletedAtTransactionTime
            | Self::DeletedAtDecisionTime => ParameterType::Timestamp,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityDrafts {
    WebId,
    EntityUuid,
    DraftId,
}

impl DatabaseColumn<'_> for EntityDrafts {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::WebId => "web_id".into(),
            Self::EntityUuid => "entity_uuid".into(),
            Self::DraftId => "draft_id".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId => PostgresType::Uuid,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId => Nullability::NonNull,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityEdge {
    SourceWebId,
    SourceEntityUuid,
    TargetWebId,
    TargetEntityUuid,
    Kind,
    Direction,
    Provenance,
    Confidence,
}

impl DatabaseColumn<'_> for EntityEdge {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceWebId => "source_web_id".into(),
            Self::SourceEntityUuid => "source_entity_uuid".into(),
            Self::TargetWebId => "target_web_id".into(),
            Self::TargetEntityUuid => "target_entity_uuid".into(),
            Self::Kind => "kind".into(),
            Self::Direction => "direction".into(),
            Self::Provenance => "provenance".into(),
            Self::Confidence => "confidence".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceWebId
            | Self::SourceEntityUuid
            | Self::TargetWebId
            | Self::TargetEntityUuid => PostgresType::Uuid,
            Self::Kind => PostgresType::EntityEdgeKind,
            Self::Direction => PostgresType::EdgeDirection,
            Self::Provenance => PostgresType::JsonB,
            Self::Confidence => PostgresType::Float8,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceWebId
            | Self::SourceEntityUuid
            | Self::TargetWebId
            | Self::TargetEntityUuid
            | Self::Kind
            | Self::Direction => Nullability::NonNull,
            Self::Provenance | Self::Confidence => Nullability::Nullable,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTemporalMetadata {
    WebId,
    EntityUuid,
    DraftId,
    EditionId,
    DecisionTime,
    TransactionTime,
}

impl EntityTemporalMetadata {
    #[must_use]
    pub const fn from_time_axis(time_axis: TimeAxis) -> Self {
        match time_axis {
            TimeAxis::DecisionTime => Self::DecisionTime,
            TimeAxis::TransactionTime => Self::TransactionTime,
        }
    }
}

impl DatabaseColumn<'_> for EntityTemporalMetadata {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::WebId => "web_id".into(),
            Self::EntityUuid => "entity_uuid".into(),
            Self::DraftId => "draft_id".into(),
            Self::EditionId => "entity_edition_id".into(),
            Self::DecisionTime => "decision_time".into(),
            Self::TransactionTime => "transaction_time".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId | Self::EditionId => PostgresType::Uuid,
            Self::DecisionTime | Self::TransactionTime => PostgresType::TstzRange,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::WebId
            | Self::EntityUuid
            | Self::EditionId
            | Self::DecisionTime
            | Self::TransactionTime => Nullability::NonNull,
            Self::DraftId => Nullability::Nullable,
        }
    }
}

impl FilterColumn<'_> for EntityTemporalMetadata {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId | Self::EditionId => ParameterType::Uuid,
            Self::DecisionTime | Self::TransactionTime => ParameterType::TimeInterval,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum DataTypeEmbeddings {
    OntologyId,
    Embedding,
    UpdatedAtTransactionTime,
}

impl DatabaseColumn<'_> for DataTypeEmbeddings {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::Embedding => "embedding".into(),
            Self::UpdatedAtTransactionTime => "updated_at_transaction_time".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::Embedding => PostgresType::Vector { dimensions: None },
            Self::UpdatedAtTransactionTime => PostgresType::TimestampTz,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::Embedding | Self::UpdatedAtTransactionTime => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for DataTypeEmbeddings {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::Embedding => ParameterType::Vector(Box::new(ParameterType::Decimal)),
            Self::UpdatedAtTransactionTime => ParameterType::Timestamp,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum DataTypeInheritsFrom {
    SourceDataTypeOntologyId,
    TargetDataTypeOntologyId,
    Depth,
}

impl DatabaseColumn<'_> for DataTypeInheritsFrom {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceDataTypeOntologyId => "source_data_type_ontology_id".into(),
            Self::TargetDataTypeOntologyId => "target_data_type_ontology_id".into(),
            Self::Depth => "depth".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceDataTypeOntologyId | Self::TargetDataTypeOntologyId => PostgresType::Uuid,
            Self::Depth => PostgresType::Int4,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceDataTypeOntologyId | Self::TargetDataTypeOntologyId | Self::Depth => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for DataTypeInheritsFrom {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceDataTypeOntologyId | Self::TargetDataTypeOntologyId => ParameterType::Uuid,
            Self::Depth => ParameterType::Integer,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum PropertyTypeEmbeddings {
    OntologyId,
    Embedding,
    UpdatedAtTransactionTime,
}

impl DatabaseColumn<'_> for PropertyTypeEmbeddings {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::Embedding => "embedding".into(),
            Self::UpdatedAtTransactionTime => "updated_at_transaction_time".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::Embedding => PostgresType::Vector { dimensions: None },
            Self::UpdatedAtTransactionTime => PostgresType::TimestampTz,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId | Self::Embedding | Self::UpdatedAtTransactionTime => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for PropertyTypeEmbeddings {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::Embedding => ParameterType::Vector(Box::new(ParameterType::Decimal)),
            Self::UpdatedAtTransactionTime => ParameterType::Timestamp,
        }
    }
}

// `embedding_bits` columns hold one bit per component of a 3072-dimensional embedding.
const EMBEDDING_BITS: BitWidth = BitWidth::new(3072).expect("should be a width `bit` accepts");

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTypeEmbeddings {
    OntologyId,
    Embedding,
    /// The binary-quantized [`Embedding`], one bit per dimension.
    ///
    /// [`Embedding`]: Self::Embedding
    EmbeddingBits,
    UpdatedAtTransactionTime,
}

impl DatabaseColumn<'_> for EntityTypeEmbeddings {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyId => "ontology_id".into(),
            Self::Embedding => "embedding".into(),
            Self::EmbeddingBits => "embedding_bits".into(),
            Self::UpdatedAtTransactionTime => "updated_at_transaction_time".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyId => PostgresType::Uuid,
            Self::Embedding => PostgresType::Vector { dimensions: None },
            Self::EmbeddingBits => PostgresType::Bit {
                width: EMBEDDING_BITS,
            },
            Self::UpdatedAtTransactionTime => PostgresType::TimestampTz,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyId
            | Self::Embedding
            | Self::EmbeddingBits
            | Self::UpdatedAtTransactionTime => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for EntityTypeEmbeddings {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyId => ParameterType::Uuid,
            Self::Embedding => ParameterType::Vector(Box::new(ParameterType::Decimal)),
            Self::EmbeddingBits => ParameterType::Vector(Box::new(ParameterType::Boolean)),
            Self::UpdatedAtTransactionTime => ParameterType::Timestamp,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityEmbeddings {
    WebId,
    EntityUuid,
    DraftId,
    Embedding,
    /// The binary-quantized [`Embedding`], one bit per dimension.
    ///
    /// Stored generated column. At 392 bytes it stays in the heap tuple, whereas the 12 kB
    /// [`Embedding`] is always out-of-line, so ranking candidates on this column avoids a TOAST
    /// read per row.
    ///
    /// [`Embedding`]: Self::Embedding
    EmbeddingBits,
    Property,
    UpdatedAtTransactionTime,
    UpdatedAtDecisionTime,
}

impl DatabaseColumn<'_> for EntityEmbeddings {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::WebId => "web_id".into(),
            Self::EntityUuid => "entity_uuid".into(),
            Self::DraftId => "draft_id".into(),
            Self::Embedding => "embedding".into(),
            Self::EmbeddingBits => "embedding_bits".into(),
            Self::Property => "property".into(),
            Self::UpdatedAtDecisionTime => "updated_at_decision_time".into(),
            Self::UpdatedAtTransactionTime => "updated_at_transaction_time".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId => PostgresType::Uuid,
            Self::Embedding => PostgresType::Vector { dimensions: None },
            Self::EmbeddingBits => PostgresType::Bit {
                width: EMBEDDING_BITS,
            },
            Self::Property => PostgresType::Text,
            Self::UpdatedAtTransactionTime | Self::UpdatedAtDecisionTime => {
                PostgresType::TimestampTz
            }
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::WebId
            | Self::EntityUuid
            | Self::Embedding
            | Self::EmbeddingBits
            | Self::UpdatedAtTransactionTime
            | Self::UpdatedAtDecisionTime => Nullability::NonNull,
            Self::DraftId | Self::Property => Nullability::Nullable,
        }
    }

    fn collation(&self) -> ExpressionCollation {
        match self {
            Self::Property => ExpressionCollation::Default,
            Self::WebId
            | Self::EntityUuid
            | Self::DraftId
            | Self::Embedding
            | Self::EmbeddingBits
            | Self::UpdatedAtTransactionTime
            | Self::UpdatedAtDecisionTime => ExpressionCollation::None,
        }
    }
}

impl FilterColumn<'_> for EntityEmbeddings {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId => ParameterType::Uuid,
            Self::Embedding => ParameterType::Vector(Box::new(ParameterType::Decimal)),
            Self::EmbeddingBits => ParameterType::Vector(Box::new(ParameterType::Boolean)),
            Self::Property => ParameterType::BaseUrl,
            Self::UpdatedAtTransactionTime | Self::UpdatedAtDecisionTime => {
                ParameterType::Timestamp
            }
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum EntityEditions {
    EditionId,
    Properties,
    Archived,
    Confidence,
    Provenance,
    PropertyMetadata,
    CreatedById,
}

impl EntityEditions {
    #[expect(unsafe_code, clippy::cast_possible_truncation)]
    // SAFETY: `Self` is `repr(u8)` with contiguous discriminants starting at 0 (no explicit
    // discriminant values). `index` ranges over `0..variant_count`, so every value is a
    // valid discriminant. Additionally: this will panic under CTFE.
    pub const ALL: [Self; core::mem::variant_count::<Self>()] =
        core::array::from_fn(const |index| unsafe {
            core::mem::transmute::<u8, Self>(index as u8)
        });
}

impl DatabaseColumn<'_> for EntityEditions {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::EditionId => "entity_edition_id".into(),
            Self::Properties => "properties".into(),
            Self::Provenance => "provenance".into(),
            Self::Archived => "archived".into(),
            Self::Confidence => "confidence".into(),
            Self::PropertyMetadata => "property_metadata".into(),
            Self::CreatedById => "created_by_id".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::EditionId | Self::CreatedById => PostgresType::Uuid,
            Self::Properties | Self::Provenance | Self::PropertyMetadata => PostgresType::JsonB,
            Self::Archived => PostgresType::Bool,
            Self::Confidence => PostgresType::Float8,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::EditionId
            | Self::Properties
            | Self::Archived
            | Self::Provenance
            | Self::CreatedById => Nullability::NonNull,
            Self::Confidence | Self::PropertyMetadata => Nullability::Nullable,
        }
    }
}

impl FilterColumn<'_> for EntityEditions {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::EditionId | Self::CreatedById => ParameterType::Uuid,
            Self::Properties | Self::Provenance | Self::PropertyMetadata => ParameterType::Any,
            Self::Archived => ParameterType::Boolean,
            Self::Confidence => ParameterType::Decimal,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityIsOfType {
    EntityEditionId,
    EntityTypeOntologyId,
    InheritanceDepth,
}

impl DatabaseColumn<'_> for EntityIsOfType {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::EntityEditionId => "entity_edition_id".into(),
            Self::EntityTypeOntologyId => "entity_type_ontology_id".into(),
            Self::InheritanceDepth => "inheritance_depth".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::EntityEditionId | Self::EntityTypeOntologyId => PostgresType::Uuid,
            Self::InheritanceDepth => PostgresType::Int4,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::EntityEditionId | Self::EntityTypeOntologyId | Self::InheritanceDepth => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for EntityIsOfType {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::EntityEditionId | Self::EntityTypeOntologyId => ParameterType::Uuid,
            Self::InheritanceDepth => ParameterType::Integer,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityHasLeftEntity {
    WebId,
    EntityUuid,
    LeftEntityWebId,
    LeftEntityUuid,
    Confidence,
    Provenance,
}

impl DatabaseColumn<'_> for EntityHasLeftEntity {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::WebId => "web_id".into(),
            Self::EntityUuid => "entity_uuid".into(),
            Self::LeftEntityWebId => "left_web_id".into(),
            Self::LeftEntityUuid => "left_entity_uuid".into(),
            Self::Confidence => "confidence".into(),
            Self::Provenance => "provenance".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::WebId | Self::EntityUuid | Self::LeftEntityWebId | Self::LeftEntityUuid => {
                PostgresType::Uuid
            }
            Self::Confidence => PostgresType::Float8,
            Self::Provenance => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::WebId | Self::EntityUuid | Self::LeftEntityWebId | Self::LeftEntityUuid => {
                Nullability::NonNull
            }
            Self::Confidence | Self::Provenance => Nullability::Nullable,
        }
    }
}

impl FilterColumn<'_> for EntityHasLeftEntity {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::WebId | Self::EntityUuid | Self::LeftEntityWebId | Self::LeftEntityUuid => {
                ParameterType::Uuid
            }
            Self::Provenance => ParameterType::Any,
            Self::Confidence => ParameterType::Decimal,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityHasRightEntity {
    WebId,
    EntityUuid,
    RightEntityWebId,
    RightEntityUuid,
    Confidence,
    Provenance,
}

impl DatabaseColumn<'_> for EntityHasRightEntity {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::WebId => "web_id".into(),
            Self::EntityUuid => "entity_uuid".into(),
            Self::RightEntityWebId => "right_web_id".into(),
            Self::RightEntityUuid => "right_entity_uuid".into(),
            Self::Confidence => "confidence".into(),
            Self::Provenance => "provenance".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::WebId | Self::EntityUuid | Self::RightEntityWebId | Self::RightEntityUuid => {
                PostgresType::Uuid
            }
            Self::Confidence => PostgresType::Float8,
            Self::Provenance => PostgresType::JsonB,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::WebId | Self::EntityUuid | Self::RightEntityWebId | Self::RightEntityUuid => {
                Nullability::NonNull
            }
            Self::Confidence | Self::Provenance => Nullability::Nullable,
        }
    }
}

impl FilterColumn<'_> for EntityHasRightEntity {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::WebId | Self::EntityUuid | Self::RightEntityWebId | Self::RightEntityUuid => {
                ParameterType::Uuid
            }
            Self::Provenance => ParameterType::Any,
            Self::Confidence => ParameterType::Decimal,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum PropertyTypeConstrainsValuesOn {
    SourcePropertyTypeOntologyId,
    TargetDataTypeOntologyId,
}

impl DatabaseColumn<'_> for PropertyTypeConstrainsValuesOn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourcePropertyTypeOntologyId => "source_property_type_ontology_id".into(),
            Self::TargetDataTypeOntologyId => "target_data_type_ontology_id".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourcePropertyTypeOntologyId | Self::TargetDataTypeOntologyId => {
                PostgresType::Uuid
            }
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourcePropertyTypeOntologyId | Self::TargetDataTypeOntologyId => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for PropertyTypeConstrainsValuesOn {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourcePropertyTypeOntologyId | Self::TargetDataTypeOntologyId => {
                ParameterType::Uuid
            }
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum PropertyTypeConstrainsPropertiesOn {
    SourcePropertyTypeOntologyId,
    TargetPropertyTypeOntologyId,
}

impl DatabaseColumn<'_> for PropertyTypeConstrainsPropertiesOn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourcePropertyTypeOntologyId => "source_property_type_ontology_id".into(),
            Self::TargetPropertyTypeOntologyId => "target_property_type_ontology_id".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourcePropertyTypeOntologyId | Self::TargetPropertyTypeOntologyId => {
                PostgresType::Uuid
            }
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourcePropertyTypeOntologyId | Self::TargetPropertyTypeOntologyId => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for PropertyTypeConstrainsPropertiesOn {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourcePropertyTypeOntologyId | Self::TargetPropertyTypeOntologyId => {
                ParameterType::Uuid
            }
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTypeConstrainsPropertiesOn {
    SourceEntityTypeOntologyId,
    TargetPropertyTypeOntologyId,
    InheritanceDepth,
}

impl DatabaseColumn<'_> for EntityTypeConstrainsPropertiesOn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceEntityTypeOntologyId => "source_entity_type_ontology_id".into(),
            Self::TargetPropertyTypeOntologyId => "target_property_type_ontology_id".into(),
            Self::InheritanceDepth => "inheritance_depth".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetPropertyTypeOntologyId => {
                PostgresType::Uuid
            }
            Self::InheritanceDepth => PostgresType::Int4,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceEntityTypeOntologyId
            | Self::TargetPropertyTypeOntologyId
            | Self::InheritanceDepth => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for EntityTypeConstrainsPropertiesOn {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetPropertyTypeOntologyId => {
                ParameterType::Uuid
            }
            Self::InheritanceDepth => ParameterType::Integer,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTypeInheritsFrom {
    SourceEntityTypeOntologyId,
    TargetEntityTypeOntologyId,
    Depth,
}

impl DatabaseColumn<'_> for EntityTypeInheritsFrom {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceEntityTypeOntologyId => "source_entity_type_ontology_id".into(),
            Self::TargetEntityTypeOntologyId => "target_entity_type_ontology_id".into(),
            Self::Depth => "depth".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId => {
                PostgresType::Uuid
            }
            Self::Depth => PostgresType::Int4,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId | Self::Depth => {
                Nullability::NonNull
            }
        }
    }
}

impl FilterColumn<'_> for EntityTypeInheritsFrom {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId => {
                ParameterType::Uuid
            }
            Self::Depth => ParameterType::Integer,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTypeConstrainsLinksOn {
    SourceEntityTypeOntologyId,
    TargetEntityTypeOntologyId,
    InheritanceDepth,
}

impl DatabaseColumn<'_> for EntityTypeConstrainsLinksOn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceEntityTypeOntologyId => "source_entity_type_ontology_id".into(),
            Self::TargetEntityTypeOntologyId => "target_entity_type_ontology_id".into(),
            Self::InheritanceDepth => "inheritance_depth".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId => {
                PostgresType::Uuid
            }
            Self::InheritanceDepth => PostgresType::Int4,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceEntityTypeOntologyId
            | Self::TargetEntityTypeOntologyId
            | Self::InheritanceDepth => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for EntityTypeConstrainsLinksOn {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId => {
                ParameterType::Uuid
            }
            Self::InheritanceDepth => ParameterType::Integer,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum EntityTypeConstrainsLinkDestinationsOn {
    SourceEntityTypeOntologyId,
    TargetEntityTypeOntologyId,
    InheritanceDepth,
}

impl DatabaseColumn<'_> for EntityTypeConstrainsLinkDestinationsOn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::SourceEntityTypeOntologyId => "source_entity_type_ontology_id".into(),
            Self::TargetEntityTypeOntologyId => "target_entity_type_ontology_id".into(),
            Self::InheritanceDepth => "inheritance_depth".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId => {
                PostgresType::Uuid
            }
            Self::InheritanceDepth => PostgresType::Int4,
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::SourceEntityTypeOntologyId
            | Self::TargetEntityTypeOntologyId
            | Self::InheritanceDepth => Nullability::NonNull,
        }
    }
}

impl FilterColumn<'_> for EntityTypeConstrainsLinkDestinationsOn {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::SourceEntityTypeOntologyId | Self::TargetEntityTypeOntologyId => {
                ParameterType::Uuid
            }
            Self::InheritanceDepth => ParameterType::Integer,
        }
    }
}

/// A column in the database.
///
/// If a second parameter is present, it represents the inheritance depths parameter for that view.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum Column {
    OntologyIds(OntologyIds),
    OntologyTemporalMetadata(OntologyTemporalMetadata),
    OntologyOwnedMetadata(OntologyOwnedMetadata),
    OntologyExternalMetadata(OntologyExternalMetadata),
    OntologyAdditionalMetadata(OntologyAdditionalMetadata),
    DataTypes(DataTypes),
    DataTypeEmbeddings(DataTypeEmbeddings),
    DataTypeInheritsFrom(DataTypeInheritsFrom, Option<u32>),
    DataTypeConversions(DataTypeConversions),
    DataTypeConversionAggregation(DataTypeConversionAggregation),
    PropertyTypes(PropertyTypes),
    PropertyTypeEmbeddings(PropertyTypeEmbeddings),
    EntityTypes(EntityTypes),
    EntityTypeEmbeddings(EntityTypeEmbeddings),
    EntityIds(EntityIds),
    EntityTemporalMetadata(EntityTemporalMetadata),
    EntityEditions(EntityEditions),
    EntityEditionCache(EntityEditionCache),
    EntityEmbeddings(EntityEmbeddings),
    PropertyTypeConstrainsValuesOn(PropertyTypeConstrainsValuesOn),
    PropertyTypeConstrainsPropertiesOn(PropertyTypeConstrainsPropertiesOn),
    EntityTypeConstrainsPropertiesOn(EntityTypeConstrainsPropertiesOn, Option<u32>),
    EntityTypeInheritsFrom(EntityTypeInheritsFrom, Option<u32>),
    EntityTypeConstrainsLinksOn(EntityTypeConstrainsLinksOn, Option<u32>),
    EntityTypeConstrainsLinkDestinationsOn(EntityTypeConstrainsLinkDestinationsOn, Option<u32>),
    EntityIsOfType(EntityIsOfType, Option<u32>),
    EntityHasLeftEntity(EntityHasLeftEntity),
    EntityHasRightEntity(EntityHasRightEntity),
}

impl Column {
    #[must_use]
    pub fn aliased(self, alias: Alias) -> ColumnReference<'static> {
        ColumnReference {
            correlation: Some(self.table().aliased(alias)),
            name: ColumnName::from(self),
        }
    }

    /// Reports whether the column is `NOT NULL` on a matched row of its relation.
    #[must_use]
    pub fn is_non_null(self) -> bool {
        self.nullability().is_non_null()
    }
}

impl From<OntologyIds> for Column {
    fn from(column: OntologyIds) -> Self {
        Self::OntologyIds(column)
    }
}

impl From<OntologyTemporalMetadata> for Column {
    fn from(column: OntologyTemporalMetadata) -> Self {
        Self::OntologyTemporalMetadata(column)
    }
}

impl From<OntologyOwnedMetadata> for Column {
    fn from(column: OntologyOwnedMetadata) -> Self {
        Self::OntologyOwnedMetadata(column)
    }
}

impl From<OntologyExternalMetadata> for Column {
    fn from(column: OntologyExternalMetadata) -> Self {
        Self::OntologyExternalMetadata(column)
    }
}

impl From<OntologyAdditionalMetadata> for Column {
    fn from(column: OntologyAdditionalMetadata) -> Self {
        Self::OntologyAdditionalMetadata(column)
    }
}

impl From<DataTypes> for Column {
    fn from(column: DataTypes) -> Self {
        Self::DataTypes(column)
    }
}

impl From<DataTypeEmbeddings> for Column {
    fn from(column: DataTypeEmbeddings) -> Self {
        Self::DataTypeEmbeddings(column)
    }
}

impl From<PropertyTypes> for Column {
    fn from(column: PropertyTypes) -> Self {
        Self::PropertyTypes(column)
    }
}

impl From<PropertyTypeEmbeddings> for Column {
    fn from(column: PropertyTypeEmbeddings) -> Self {
        Self::PropertyTypeEmbeddings(column)
    }
}

impl From<EntityTypes> for Column {
    fn from(column: EntityTypes) -> Self {
        Self::EntityTypes(column)
    }
}

impl From<EntityTypeEmbeddings> for Column {
    fn from(column: EntityTypeEmbeddings) -> Self {
        Self::EntityTypeEmbeddings(column)
    }
}

impl From<EntityIds> for Column {
    fn from(column: EntityIds) -> Self {
        Self::EntityIds(column)
    }
}

impl From<EntityTemporalMetadata> for Column {
    fn from(column: EntityTemporalMetadata) -> Self {
        Self::EntityTemporalMetadata(column)
    }
}

impl From<EntityEditions> for Column {
    fn from(column: EntityEditions) -> Self {
        Self::EntityEditions(column)
    }
}

impl From<EntityEmbeddings> for Column {
    fn from(column: EntityEmbeddings) -> Self {
        Self::EntityEmbeddings(column)
    }
}

impl From<PropertyTypeConstrainsValuesOn> for Column {
    fn from(column: PropertyTypeConstrainsValuesOn) -> Self {
        Self::PropertyTypeConstrainsValuesOn(column)
    }
}

impl From<PropertyTypeConstrainsPropertiesOn> for Column {
    fn from(column: PropertyTypeConstrainsPropertiesOn) -> Self {
        Self::PropertyTypeConstrainsPropertiesOn(column)
    }
}

impl From<EntityTypeConstrainsPropertiesOn> for Column {
    fn from(column: EntityTypeConstrainsPropertiesOn) -> Self {
        Self::EntityTypeConstrainsPropertiesOn(column, None)
    }
}

impl From<EntityTypeInheritsFrom> for Column {
    fn from(column: EntityTypeInheritsFrom) -> Self {
        Self::EntityTypeInheritsFrom(column, None)
    }
}

impl From<EntityTypeConstrainsLinksOn> for Column {
    fn from(column: EntityTypeConstrainsLinksOn) -> Self {
        Self::EntityTypeConstrainsLinksOn(column, None)
    }
}

impl From<EntityTypeConstrainsLinkDestinationsOn> for Column {
    fn from(column: EntityTypeConstrainsLinkDestinationsOn) -> Self {
        Self::EntityTypeConstrainsLinkDestinationsOn(column, None)
    }
}

impl From<EntityIsOfType> for Column {
    fn from(column: EntityIsOfType) -> Self {
        Self::EntityIsOfType(column, None)
    }
}

impl From<EntityEditionCache> for Column {
    fn from(column: EntityEditionCache) -> Self {
        Self::EntityEditionCache(column)
    }
}

impl From<EntityHasLeftEntity> for Column {
    fn from(column: EntityHasLeftEntity) -> Self {
        Self::EntityHasLeftEntity(column)
    }
}

impl From<EntityHasRightEntity> for Column {
    fn from(column: EntityHasRightEntity) -> Self {
        Self::EntityHasRightEntity(column)
    }
}

impl Column {
    #[must_use]
    pub const fn table(self) -> Table {
        match self {
            Self::OntologyIds(_) => Table::OntologyIds,
            Self::OntologyTemporalMetadata(_) => Table::OntologyTemporalMetadata,
            Self::OntologyOwnedMetadata(_) => Table::OntologyOwnedMetadata,
            Self::OntologyExternalMetadata(_) => Table::OntologyExternalMetadata,
            Self::OntologyAdditionalMetadata(_) => Table::OntologyAdditionalMetadata,
            Self::DataTypes(_) => Table::DataTypes,
            Self::DataTypeEmbeddings(_) => Table::DataTypeEmbeddings,
            Self::DataTypeConversions(_) => Table::DataTypeConversions,
            Self::DataTypeConversionAggregation(_) => Table::DataTypeConversionAggregation,
            Self::PropertyTypes(_) => Table::PropertyTypes,
            Self::PropertyTypeEmbeddings(_) => Table::PropertyTypeEmbeddings,
            Self::EntityTypes(_) => Table::EntityTypes,
            Self::EntityTypeEmbeddings(_) => Table::EntityTypeEmbeddings,
            Self::EntityIds(_) => Table::EntityIds,
            Self::EntityTemporalMetadata(_) => Table::EntityTemporalMetadata,
            Self::EntityEditions(_) => Table::EntityEditions,
            Self::EntityEditionCache(_) => Table::EntityEditionCache,
            Self::EntityEmbeddings(_) => Table::EntityEmbeddings,
            Self::DataTypeInheritsFrom(_, inheritance_depth) => {
                Table::Reference(ReferenceTable::DataTypeInheritsFrom { inheritance_depth })
            }
            Self::PropertyTypeConstrainsValuesOn(_) => {
                Table::Reference(ReferenceTable::PropertyTypeConstrainsValuesOn)
            }
            Self::PropertyTypeConstrainsPropertiesOn(_) => {
                Table::Reference(ReferenceTable::PropertyTypeConstrainsPropertiesOn)
            }
            Self::EntityTypeConstrainsPropertiesOn(_, inheritance_depth) => {
                Table::Reference(ReferenceTable::EntityTypeConstrainsPropertiesOn {
                    inheritance_depth,
                })
            }
            Self::EntityTypeInheritsFrom(_, inheritance_depth) => {
                Table::Reference(ReferenceTable::EntityTypeInheritsFrom { inheritance_depth })
            }
            Self::EntityTypeConstrainsLinksOn(_, inheritance_depth) => {
                Table::Reference(ReferenceTable::EntityTypeConstrainsLinksOn { inheritance_depth })
            }
            Self::EntityTypeConstrainsLinkDestinationsOn(_, inheritance_depth) => {
                Table::Reference(ReferenceTable::EntityTypeConstrainsLinkDestinationsOn {
                    inheritance_depth,
                })
            }
            Self::EntityIsOfType(_, inheritance_depth) => {
                Table::Reference(ReferenceTable::EntityIsOfType { inheritance_depth })
            }
            Self::EntityHasLeftEntity(_) => Table::Reference(ReferenceTable::EntityHasLeftEntity),
            Self::EntityHasRightEntity(_) => Table::Reference(ReferenceTable::EntityHasRightEntity),
        }
    }

    #[must_use]
    pub const fn inheritance_depth(self) -> Option<u32> {
        match self {
            Self::DataTypeInheritsFrom(_, inheritance_depth)
            | Self::EntityTypeInheritsFrom(_, inheritance_depth)
            | Self::EntityTypeConstrainsPropertiesOn(_, inheritance_depth)
            | Self::EntityTypeConstrainsLinksOn(_, inheritance_depth)
            | Self::EntityTypeConstrainsLinkDestinationsOn(_, inheritance_depth)
            | Self::EntityIsOfType(_, inheritance_depth) => inheritance_depth,
            Self::OntologyIds(_)
            | Self::OntologyTemporalMetadata(_)
            | Self::OntologyOwnedMetadata(_)
            | Self::OntologyExternalMetadata(_)
            | Self::OntologyAdditionalMetadata(_)
            | Self::DataTypes(_)
            | Self::DataTypeEmbeddings(_)
            | Self::DataTypeConversions(_)
            | Self::DataTypeConversionAggregation(_)
            | Self::PropertyTypes(_)
            | Self::PropertyTypeEmbeddings(_)
            | Self::EntityTypes(_)
            | Self::EntityTypeEmbeddings(_)
            | Self::EntityIds(_)
            | Self::EntityTemporalMetadata(_)
            | Self::EntityEditions(_)
            | Self::EntityEditionCache(_)
            | Self::EntityEmbeddings(_)
            | Self::PropertyTypeConstrainsValuesOn(_)
            | Self::PropertyTypeConstrainsPropertiesOn(_)
            | Self::EntityHasLeftEntity(_)
            | Self::EntityHasRightEntity(_) => None,
        }
    }
}

impl DatabaseColumn<'_> for Column {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::OntologyIds(column) => column.name(),
            Self::OntologyTemporalMetadata(column) => column.name(),
            Self::OntologyOwnedMetadata(column) => column.name(),
            Self::OntologyExternalMetadata(column) => column.name(),
            Self::OntologyAdditionalMetadata(column) => column.name(),
            Self::DataTypes(column) => column.name(),
            Self::DataTypeEmbeddings(column) => column.name(),
            Self::DataTypeInheritsFrom(column, _) => column.name(),
            Self::DataTypeConversions(column) => column.name(),
            Self::DataTypeConversionAggregation(column) => column.name(),
            Self::PropertyTypes(column) => column.name(),
            Self::PropertyTypeEmbeddings(column) => column.name(),
            Self::EntityTypes(column) => column.name(),
            Self::EntityTypeEmbeddings(column) => column.name(),
            Self::EntityIds(column) => column.name(),
            Self::EntityTemporalMetadata(column) => column.name(),
            Self::EntityEditions(column) => column.name(),
            Self::EntityEditionCache(column) => column.name(),
            Self::EntityEmbeddings(column) => column.name(),
            Self::PropertyTypeConstrainsValuesOn(column) => column.name(),
            Self::PropertyTypeConstrainsPropertiesOn(column) => column.name(),
            Self::EntityTypeConstrainsPropertiesOn(column, _) => column.name(),
            Self::EntityTypeInheritsFrom(column, _) => column.name(),
            Self::EntityTypeConstrainsLinksOn(column, _) => column.name(),
            Self::EntityTypeConstrainsLinkDestinationsOn(column, _) => column.name(),
            Self::EntityIsOfType(column, _) => column.name(),
            Self::EntityHasLeftEntity(column) => column.name(),
            Self::EntityHasRightEntity(column) => column.name(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::OntologyIds(column) => column.postgres_type(),
            Self::OntologyTemporalMetadata(column) => column.postgres_type(),
            Self::OntologyOwnedMetadata(column) => column.postgres_type(),
            Self::OntologyExternalMetadata(column) => column.postgres_type(),
            Self::OntologyAdditionalMetadata(column) => column.postgres_type(),
            Self::DataTypes(column) => column.postgres_type(),
            Self::DataTypeEmbeddings(column) => column.postgres_type(),
            Self::DataTypeInheritsFrom(column, _) => column.postgres_type(),
            Self::DataTypeConversions(column) => column.postgres_type(),
            Self::DataTypeConversionAggregation(column) => column.postgres_type(),
            Self::PropertyTypes(column) => column.postgres_type(),
            Self::PropertyTypeEmbeddings(column) => column.postgres_type(),
            Self::EntityTypes(column) => column.postgres_type(),
            Self::EntityTypeEmbeddings(column) => column.postgres_type(),
            Self::EntityIds(column) => column.postgres_type(),
            Self::EntityTemporalMetadata(column) => column.postgres_type(),
            Self::EntityEditions(column) => column.postgres_type(),
            Self::EntityEditionCache(column) => column.postgres_type(),
            Self::EntityEmbeddings(column) => column.postgres_type(),
            Self::PropertyTypeConstrainsValuesOn(column) => column.postgres_type(),
            Self::PropertyTypeConstrainsPropertiesOn(column) => column.postgres_type(),
            Self::EntityTypeConstrainsPropertiesOn(column, _) => column.postgres_type(),
            Self::EntityTypeInheritsFrom(column, _) => column.postgres_type(),
            Self::EntityTypeConstrainsLinksOn(column, _) => column.postgres_type(),
            Self::EntityTypeConstrainsLinkDestinationsOn(column, _) => column.postgres_type(),
            Self::EntityIsOfType(column, _) => column.postgres_type(),
            Self::EntityHasLeftEntity(column) => column.postgres_type(),
            Self::EntityHasRightEntity(column) => column.postgres_type(),
        }
    }

    fn nullability(&self) -> Nullability {
        match self {
            Self::OntologyIds(column) => column.nullability(),
            Self::OntologyTemporalMetadata(column) => column.nullability(),
            Self::OntologyOwnedMetadata(column) => column.nullability(),
            Self::OntologyExternalMetadata(column) => column.nullability(),
            Self::OntologyAdditionalMetadata(column) => column.nullability(),
            Self::DataTypes(column) => column.nullability(),
            Self::DataTypeEmbeddings(column) => column.nullability(),
            Self::DataTypeInheritsFrom(column, _) => column.nullability(),
            Self::DataTypeConversions(column) => column.nullability(),
            Self::DataTypeConversionAggregation(column) => column.nullability(),
            Self::PropertyTypes(column) => column.nullability(),
            Self::PropertyTypeEmbeddings(column) => column.nullability(),
            Self::EntityTypes(column) => column.nullability(),
            Self::EntityTypeEmbeddings(column) => column.nullability(),
            Self::EntityIds(column) => column.nullability(),
            Self::EntityTemporalMetadata(column) => column.nullability(),
            Self::EntityEditions(column) => column.nullability(),
            Self::EntityEditionCache(column) => column.nullability(),
            Self::EntityEmbeddings(column) => column.nullability(),
            Self::PropertyTypeConstrainsValuesOn(column) => column.nullability(),
            Self::PropertyTypeConstrainsPropertiesOn(column) => column.nullability(),
            Self::EntityTypeConstrainsPropertiesOn(column, _) => column.nullability(),
            Self::EntityTypeInheritsFrom(column, _) => column.nullability(),
            Self::EntityTypeConstrainsLinksOn(column, _) => column.nullability(),
            Self::EntityTypeConstrainsLinkDestinationsOn(column, _) => column.nullability(),
            Self::EntityIsOfType(column, _) => column.nullability(),
            Self::EntityHasLeftEntity(column) => column.nullability(),
            Self::EntityHasRightEntity(column) => column.nullability(),
        }
    }

    fn collation(&self) -> ExpressionCollation {
        match self {
            Self::OntologyIds(column) => column.collation(),
            Self::OntologyTemporalMetadata(column) => column.collation(),
            Self::OntologyOwnedMetadata(column) => column.collation(),
            Self::OntologyExternalMetadata(column) => column.collation(),
            Self::OntologyAdditionalMetadata(column) => column.collation(),
            Self::DataTypes(column) => column.collation(),
            Self::DataTypeEmbeddings(column) => column.collation(),
            Self::DataTypeInheritsFrom(column, _) => column.collation(),
            Self::DataTypeConversions(column) => column.collation(),
            Self::DataTypeConversionAggregation(column) => column.collation(),
            Self::PropertyTypes(column) => column.collation(),
            Self::PropertyTypeEmbeddings(column) => column.collation(),
            Self::EntityTypes(column) => column.collation(),
            Self::EntityTypeEmbeddings(column) => column.collation(),
            Self::EntityIds(column) => column.collation(),
            Self::EntityTemporalMetadata(column) => column.collation(),
            Self::EntityEditions(column) => column.collation(),
            Self::EntityEditionCache(column) => column.collation(),
            Self::EntityEmbeddings(column) => column.collation(),
            Self::PropertyTypeConstrainsValuesOn(column) => column.collation(),
            Self::PropertyTypeConstrainsPropertiesOn(column) => column.collation(),
            Self::EntityTypeConstrainsPropertiesOn(column, _) => column.collation(),
            Self::EntityTypeInheritsFrom(column, _) => column.collation(),
            Self::EntityTypeConstrainsLinksOn(column, _) => column.collation(),
            Self::EntityTypeConstrainsLinkDestinationsOn(column, _) => column.collation(),
            Self::EntityIsOfType(column, _) => column.collation(),
            Self::EntityHasLeftEntity(column) => column.collation(),
            Self::EntityHasRightEntity(column) => column.collation(),
        }
    }
}

impl FilterColumn<'_> for Column {
    fn parameter_type(&self) -> ParameterType {
        match self {
            Self::OntologyIds(column) => column.parameter_type(),
            Self::OntologyTemporalMetadata(column) => column.parameter_type(),
            Self::OntologyOwnedMetadata(column) => column.parameter_type(),
            Self::OntologyExternalMetadata(column) => column.parameter_type(),
            Self::OntologyAdditionalMetadata(column) => column.parameter_type(),
            Self::DataTypes(column) => column.parameter_type(),
            Self::DataTypeEmbeddings(column) => column.parameter_type(),
            Self::DataTypeInheritsFrom(column, _) => column.parameter_type(),
            Self::DataTypeConversions(column) => column.parameter_type(),
            Self::DataTypeConversionAggregation(column) => column.parameter_type(),
            Self::PropertyTypes(column) => column.parameter_type(),
            Self::PropertyTypeEmbeddings(column) => column.parameter_type(),
            Self::EntityTypes(column) => column.parameter_type(),
            Self::EntityTypeEmbeddings(column) => column.parameter_type(),
            Self::EntityIds(column) => column.parameter_type(),
            Self::EntityTemporalMetadata(column) => column.parameter_type(),
            Self::EntityEditions(column) => column.parameter_type(),
            Self::EntityEditionCache(column) => column.parameter_type(),
            Self::EntityEmbeddings(column) => column.parameter_type(),
            Self::PropertyTypeConstrainsValuesOn(column) => column.parameter_type(),
            Self::PropertyTypeConstrainsPropertiesOn(column) => column.parameter_type(),
            Self::EntityTypeConstrainsPropertiesOn(column, _) => column.parameter_type(),
            Self::EntityTypeInheritsFrom(column, _) => column.parameter_type(),
            Self::EntityTypeConstrainsLinksOn(column, _) => column.parameter_type(),
            Self::EntityTypeConstrainsLinkDestinationsOn(column, _) => column.parameter_type(),
            Self::EntityIsOfType(column, _) => column.parameter_type(),
            Self::EntityHasLeftEntity(column) => column.parameter_type(),
            Self::EntityHasRightEntity(column) => column.parameter_type(),
        }
    }
}

/// Alias parameters used to uniquely identify a [`Table`].
///
/// When joining tables in a query, it's necessary that the names used to reference them are unique.
/// Achieving this can require aliasing the names if the various parts of the query rely on the same
/// [`Table`] but under different conditions. To appropriately identify a [`Table`] when aliased,
/// some additional information associated with it may be needed.
///
/// # Examples
///
/// When specifying multiple conditions or deeply nested queries containing the same [`Table`],
/// `TableAlias` uniquely identifies the condition and the depth of the query.
///
/// ## Multiple Conditions
///
/// When searching for a [`PropertyType`], which should contain two different [`DataType`]s,
/// the same [`Table`] has to be joined twice, but with different conditions. `condition_index` is
/// used here to distinguish between these.
///
/// ## Deeply nested query chains
///
/// It's possible to have queries which require the same [`Table`] multiple times in a chain. For
/// example, when searching for a [`PropertyType`] which references a [`PropertyType`] which in turn
/// references another [`PropertyType`], the `Table::PropertyTypePropertyTypeReferences` has to be
/// joined twice within the same condition. The `chain_depth` will be used to uniquely identify
/// the different tables.
///
/// [`DataType`]: type_system::ontology::data_type::DataType
/// [`PropertyType`]: type_system::ontology::property_type::PropertyType
#[derive(Debug, Default, Copy, Clone, PartialEq, Eq, Hash)]
pub struct Alias {
    pub condition_index: usize,
    pub chain_depth: usize,
    pub number: usize,
}

impl Alias {
    /// Renders `name` under the compiler's `{name}_{c}_{d}_{n}` alias scheme.
    ///
    /// This is the only place that knows how alias names are derived from an [`Alias`].
    #[must_use]
    pub fn qualify(self, name: impl fmt::Display) -> TableName<'static> {
        TableName::from(format!(
            "{}_{}_{}_{}",
            name, self.condition_index, self.chain_depth, self.number
        ))
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum Relation {
    OntologyIds,
    OntologyOwnedMetadata,
    OntologyExternalMetadata,
    OntologyAdditionalMetadata,
    DataTypeIds,
    DataTypeConversions,
    DataTypeEmbeddings,
    PropertyTypeIds,
    EntityTypeIds,
    EntityIds,
    EntityEditions,
    EntityEditionCache,
    PropertyTypeEmbeddings,
    EntityTypeEmbeddings,
    EntityEmbeddings,
    LeftEntity,
    RightEntity,
    Reference {
        table: ReferenceTable,
        direction: EdgeDirection,
    },
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum ForeignKeyReference {
    Single {
        on: Column,
        join: Column,
        join_type: JoinType,
    },
    Double {
        on: [Column; 2],
        join: [Column; 2],
        join_type: JoinType,
    },
}

impl ForeignKeyReference {
    #[must_use]
    pub const fn join_type(self) -> JoinType {
        match self {
            Self::Single { join_type, .. } | Self::Double { join_type, .. } => join_type,
        }
    }

    #[must_use]
    pub const fn table(self) -> Table {
        match self {
            Self::Single { join, .. } => join.table(),
            Self::Double { join, .. } => join[0].table(),
        }
    }

    #[must_use]
    pub const fn reverse(self) -> Self {
        match self {
            Self::Single {
                on,
                join,
                join_type,
            } => Self::Single {
                on: join,
                join: on,
                join_type: join_type.reverse(),
            },
            Self::Double {
                on,
                join,
                join_type,
            } => Self::Double {
                on: join,
                join: on,
                join_type: join_type.reverse(),
            },
        }
    }

    #[must_use]
    pub fn conditions(self, on_alias: Alias, join_alias: Alias) -> Vec<Expression> {
        match self {
            Self::Single {
                join,
                on,
                join_type: _,
            } => vec![Expression::equal(
                Expression::from(join.aliased(join_alias)),
                Expression::from(on.aliased(on_alias)),
            )],
            Self::Double {
                join: [join1, join2],
                on: [on1, on2],
                join_type: _,
            } => vec![
                Expression::equal(
                    Expression::from(join1.aliased(join_alias)),
                    Expression::from(on1.aliased(on_alias)),
                ),
                Expression::equal(
                    Expression::from(join2.aliased(join_alias)),
                    Expression::from(on2.aliased(on_alias)),
                ),
            ],
        }
    }
}

pub enum ForeignKeyJoin {
    Plain(Once<ForeignKeyReference>),
    Reference(Chain<Once<ForeignKeyReference>, Once<ForeignKeyReference>>),
}

impl ForeignKeyJoin {
    fn from_reference(reference: ForeignKeyReference) -> Self {
        Self::Plain(once(reference))
    }

    fn from_reference_table(table: ReferenceTable, direction: EdgeDirection) -> Self {
        Self::Reference(match direction {
            EdgeDirection::Incoming => once(table.target_relation().reverse())
                .chain(once(table.source_relation().reverse())),
            EdgeDirection::Outgoing => {
                once(table.source_relation()).chain(once(table.target_relation()))
            }
        })
    }
}

impl Iterator for ForeignKeyJoin {
    type Item = ForeignKeyReference;

    fn next(&mut self) -> Option<Self::Item> {
        match self {
            Self::Plain(value) => value.next(),
            Self::Reference(values) => values.next(),
        }
    }
}

impl Relation {
    /// Whether joining this relation can multiply the number of base rows (fan-out).
    ///
    /// Conservative: only relations that join on a unique/primary key — exactly one joined
    /// row per base row — return `false`. Everything else (edge traversals via
    /// [`Self::Reference`], link endpoints, embeddings) returns `true`. Adding a new relation
    /// therefore defaults to `true` (needs dedup), which is the safe direction.
    ///
    /// Used to decide whether a downstream `DISTINCT` is required: a query whose joins are all
    /// to-one cannot emit duplicate base rows, so the dedup can be skipped.
    #[must_use]
    pub const fn is_to_many(self) -> bool {
        !matches!(
            self,
            Self::OntologyIds
                | Self::OntologyOwnedMetadata
                | Self::OntologyExternalMetadata
                | Self::OntologyAdditionalMetadata
                | Self::DataTypeIds
                | Self::PropertyTypeIds
                | Self::EntityTypeIds
                | Self::EntityIds
                | Self::EntityEditions
                | Self::EntityEditionCache
        )
    }

    #[expect(clippy::too_many_lines)]
    #[must_use]
    pub fn joins(self) -> ForeignKeyJoin {
        match self {
            Self::OntologyIds => ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::OntologyIds(OntologyIds::OntologyId),
                join_type: JoinType::Inner,
            }),
            Self::OntologyOwnedMetadata => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::OntologyOwnedMetadata(OntologyOwnedMetadata::OntologyId),
                    join_type: JoinType::Inner,
                })
            }
            Self::OntologyExternalMetadata => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::OntologyExternalMetadata(OntologyExternalMetadata::OntologyId),
                    join_type: JoinType::Inner,
                })
            }
            Self::OntologyAdditionalMetadata => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::OntologyAdditionalMetadata(
                        OntologyAdditionalMetadata::OntologyId,
                    ),
                    join_type: JoinType::Inner,
                })
            }
            Self::DataTypeIds => ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::DataTypes(DataTypes::OntologyId),
                join_type: JoinType::Inner,
            }),
            Self::DataTypeConversions => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::DataTypeConversionAggregation(
                        DataTypeConversionAggregation::SourceDataTypeOntologyId,
                    ),
                    join_type: JoinType::LeftOuter,
                })
            }
            Self::DataTypeEmbeddings => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::DataTypeEmbeddings(DataTypeEmbeddings::OntologyId),
                    join_type: JoinType::LeftOuter,
                })
            }
            Self::PropertyTypeIds => ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::PropertyTypes(PropertyTypes::OntologyId),
                join_type: JoinType::Inner,
            }),
            Self::PropertyTypeEmbeddings => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::PropertyTypeEmbeddings(PropertyTypeEmbeddings::OntologyId),
                    join_type: JoinType::LeftOuter,
                })
            }
            Self::EntityTypeIds => ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                join: Column::EntityTypes(EntityTypes::OntologyId),
                join_type: JoinType::Inner,
            }),
            Self::EntityTypeEmbeddings => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::OntologyTemporalMetadata(OntologyTemporalMetadata::OntologyId),
                    join: Column::EntityTypeEmbeddings(EntityTypeEmbeddings::OntologyId),
                    join_type: JoinType::LeftOuter,
                })
            }
            Self::EntityIds => ForeignKeyJoin::from_reference(ForeignKeyReference::Double {
                on: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join: [
                    Column::EntityIds(EntityIds::WebId),
                    Column::EntityIds(EntityIds::EntityUuid),
                ],
                join_type: JoinType::Inner,
            }),
            Self::EntityEditions => ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                on: Column::EntityTemporalMetadata(EntityTemporalMetadata::EditionId),
                join: Column::EntityEditions(EntityEditions::EditionId),
                join_type: JoinType::Inner,
            }),
            Self::EntityEditionCache => {
                ForeignKeyJoin::from_reference(ForeignKeyReference::Single {
                    on: Column::EntityTemporalMetadata(EntityTemporalMetadata::EditionId),
                    join: Column::EntityEditionCache(EntityEditionCache::EntityEditionId),
                    join_type: JoinType::Inner,
                })
            }
            Self::EntityEmbeddings => ForeignKeyJoin::from_reference(ForeignKeyReference::Double {
                on: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join: [
                    Column::EntityEmbeddings(EntityEmbeddings::WebId),
                    Column::EntityEmbeddings(EntityEmbeddings::EntityUuid),
                ],
                join_type: JoinType::LeftOuter,
            }),
            Self::LeftEntity => ForeignKeyJoin::from_reference(ForeignKeyReference::Double {
                on: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join: [
                    Column::EntityHasLeftEntity(EntityHasLeftEntity::WebId),
                    Column::EntityHasLeftEntity(EntityHasLeftEntity::EntityUuid),
                ],
                join_type: JoinType::LeftOuter,
            }),
            Self::RightEntity => ForeignKeyJoin::from_reference(ForeignKeyReference::Double {
                on: [
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::WebId),
                    Column::EntityTemporalMetadata(EntityTemporalMetadata::EntityUuid),
                ],
                join: [
                    Column::EntityHasRightEntity(EntityHasRightEntity::WebId),
                    Column::EntityHasRightEntity(EntityHasRightEntity::EntityUuid),
                ],
                join_type: JoinType::LeftOuter,
            }),
            Self::Reference { table, direction } => {
                ForeignKeyJoin::from_reference_table(table, direction)
            }
        }
    }

    #[must_use]
    pub fn additional_conditions(self, table: Table, alias: Alias) -> Vec<Expression> {
        match self {
            Self::Reference {
                table: reference_table,
                ..
            } if table == Table::Reference(reference_table) => reference_table
                .inheritance_depth_column()
                .map_or_default(|column| {
                    column
                        .inheritance_depth()
                        .map_or_else(Vec::new, |inheritance_depth| {
                            vec![Expression::less_or_equal(
                                Expression::from(column.aliased(alias)),
                                Expression::from(Constant::U32(inheritance_depth)),
                            )]
                        })
                }),
            Self::OntologyIds
            | Self::OntologyOwnedMetadata
            | Self::OntologyExternalMetadata
            | Self::OntologyAdditionalMetadata
            | Self::DataTypeIds
            | Self::DataTypeConversions
            | Self::DataTypeEmbeddings
            | Self::PropertyTypeIds
            | Self::EntityTypeIds
            | Self::EntityIds
            | Self::EntityEditions
            | Self::EntityEditionCache
            | Self::PropertyTypeEmbeddings
            | Self::EntityTypeEmbeddings
            | Self::EntityEmbeddings
            | Self::LeftEntity
            | Self::RightEntity
            | Self::Reference { .. } => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use hash_graph_store::data_type::DataTypeQueryPath;

    use super::*;
    use crate::store::postgres::query::{PostgresQueryPath as _, Transpile as _};

    #[test]
    fn transpile_table() {
        assert_eq!(
            Table::OntologyIds.name().transpile_to_string(),
            r#""ontology_ids""#
        );
        assert_eq!(
            Table::DataTypes.name().transpile_to_string(),
            r#""data_types""#
        );
    }

    #[test]
    fn transpile_aliased_table() {
        assert_eq!(
            Table::OntologyIds
                .aliased(Alias {
                    condition_index: 1,
                    chain_depth: 2,
                    number: 3,
                })
                .transpile_to_string(),
            r#""ontology_ids_1_2_3""#
        );
    }

    #[test]
    fn transpile_column() {
        assert_eq!(
            DataTypeQueryPath::OntologyId
                .terminating_column()
                .0
                .name()
                .transpile_to_string(),
            r#""ontology_id""#
        );
        assert_eq!(
            DataTypeQueryPath::Title
                .terminating_column()
                .0
                .name()
                .transpile_to_string(),
            r#""schema""#
        );
        assert_eq!(
            DataTypeQueryPath::Title.terminating_column().1,
            Some(JsonField::StaticText("title"))
        );
    }
}
