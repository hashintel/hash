use core::fmt::{self, Display, Formatter};

use hashql_core::r#type::TypeId;
use hashql_mir::{
    def::DefId,
    pass::execution::{IslandId, traversal::TraversalPath},
};

use super::{ContinuationField, continuation::ContinuationColumn};

/// Describes one column in the `SELECT` list of a compiled query.
///
/// Decoders use this manifest to hydrate result rows by position rather than by column name.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ColumnDescriptor {
    /// An entity field selected for the query's required outputs.
    Path { path: TraversalPath, r#type: TypeId },
    /// A decomposed continuation field from an island's `CROSS JOIN LATERAL`.
    Continuation {
        body: DefId,
        island: IslandId,
        field: ContinuationField,
    },
}

impl Display for ColumnDescriptor {
    fn fmt(&self, fmt: &mut Formatter<'_>) -> fmt::Result {
        match self {
            Self::Path { path, .. } => write!(fmt, "entity path `{}`", path.as_symbol()),
            Self::Continuation {
                body,
                island,
                field,
            } => {
                write!(
                    fmt,
                    "continuation {} (body {body}, island {island})",
                    ContinuationColumn::from(*field).as_str()
                )
            }
        }
    }
}
