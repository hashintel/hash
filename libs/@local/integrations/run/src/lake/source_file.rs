use core::slice;

use error_stack::{Report, ResultExt as _};
use indexmap::IndexMap;
use serde::Deserialize;

/// Reports that a text is not a source file, or has a column of an unknown type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
#[display("the source file is not valid")]
pub struct SourceFileError;

/// The tables that a vendor's source file declares.
#[derive(Debug, Deserialize)]
pub struct SourceFile {
    #[serde(rename = "resources")]
    tables: Vec<Table>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Table {
    pub name: String,
    /// `None` for a list that is fetched and not stored.
    primary_key: Option<Key>,
    /// Empty for a list that is fetched and not stored.
    #[serde(default)]
    pub columns: IndexMap<String, Column>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Key {
    Column(String),
    Columns(Vec<String>),
}

impl Table {
    /// The columns that together tell the rows of the table apart.
    ///
    /// Most tables have one, such as `id`. A table that links two others has both of their keys,
    /// such as `issue_id` and `label_id`.
    pub(super) fn key(&self) -> &[String] {
        match &self.primary_key {
            Some(Key::Column(column)) => slice::from_ref(column),
            Some(Key::Columns(columns)) => columns,
            None => &[],
        }
    }
}

#[derive(Debug, Deserialize)]
pub(super) struct Column {
    pub data_type: DataType,
    /// Whether `true` in this column says that the vendor deleted the row. The word is dlt's.
    #[serde(default)]
    pub hard_delete: bool,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum DataType {
    Bigint,
    Bool,
    Date,
    Double,
    Json,
    Text,
    Timestamp,
}

impl DataType {
    pub(super) const fn sql(self) -> &'static str {
        match self {
            Self::Bigint => "BIGINT",
            Self::Bool => "BOOLEAN",
            Self::Date => "DATE",
            Self::Double => "DOUBLE",
            Self::Json => "JSON",
            Self::Text => "VARCHAR",
            Self::Timestamp => "TIMESTAMPTZ",
        }
    }
}

impl SourceFile {
    /// Reads the text of a `source.v{version}.yaml`.
    ///
    /// # Errors
    ///
    /// Returns [`SourceFileError`] if `yaml` is not a source file.
    pub fn parse(yaml: &str) -> Result<Self, Report<SourceFileError>> {
        serde_saphyr::from_str(yaml).change_context(SourceFileError)
    }

    /// The tables that are stored, without the lists that are only fetched.
    pub(super) fn stored_tables(&self) -> impl Iterator<Item = &Table> {
        self.tables.iter().filter(|table| !table.columns.is_empty())
    }
}
