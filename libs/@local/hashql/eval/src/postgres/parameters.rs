//! Deduplicated SQL parameter management.
//!
//! The compiler allocates parameters through typed constructors on [`Parameters`]. Each distinct
//! logical value (input binding, constant, temporal axis, etc.) is assigned a stable 0-based
//! [`ParameterId`], and identical requests yield the same ID. An ID converts to the 1-based SQL
//! position [`ParameterIndex`] it renders as (`$N`, with `N` one above the ID). The interpreter
//! later uses the reverse mapping to bind runtime values in the correct `$N` order.

use alloc::alloc::Global;
use core::{
    alloc::Allocator,
    fmt::{self, Display},
};

use hash_graph_postgres_store::store::postgres::query::{
    Expression, ExpressionNullability, ParameterIndex, PostgresType,
};
use hashql_core::{
    collections::{FastHashMap, fast_hash_map_in},
    id::{self, Id as _, IdVec},
    symbol::Symbol,
    value::Primitive,
};
use hashql_mir::{
    body::{local::Local, place::FieldIndex},
    interpret::value::Int,
};
use postgres_types::ToSql;

id::newtype!(
    /// Index of a SQL parameter in the compiled query, rendered as `$N` by the SQL formatter.
    #[id(display = !, const)]
    pub struct ParameterId(u32 is 0..=u32::MAX)
);

impl Display for ParameterId {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        Display::fmt(&ParameterIndex::from(*self), fmt)
    }
}

impl From<ParameterId> for ParameterIndex {
    #[inline]
    fn from(value: ParameterId) -> Self {
        Self::new(value.as_usize() + 1).unwrap_or_else(|| unreachable!("provably non-zero"))
    }
}

/// SQL parameter type category for compiled HashQL queries.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum ParameterKind {
    Value,
    String,
    Integer,
    Boolean,
    Number,
    TimestampInterval,
}

impl From<ParameterKind> for PostgresType {
    fn from(value: ParameterKind) -> Self {
        match value {
            ParameterKind::Value => Self::JsonB,
            ParameterKind::String => Self::Text,
            ParameterKind::Integer => Self::Int8,
            ParameterKind::Boolean => Self::Bool,
            ParameterKind::Number => Self::Numeric,
            ParameterKind::TimestampInterval => Self::TstzRange,
        }
    }
}

/// Interned query parameter pairing a [`ParameterId`] with its `ParameterKind`.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct Parameter {
    pub index: ParameterId,
    pub kind: ParameterKind,
}

impl Parameter {
    #[must_use]
    pub fn to_expr(self) -> Expression {
        Expression::parameter(
            self.index.into(),
            PostgresType::from(self.kind),
            ExpressionNullability::Nullable,
        )
    }
}

/// Interned identity for a SQL parameter.
///
/// Parameters are deduplicated by this key so multiple occurrences of the same logical value
/// (e.g. the same input symbol) share one `$N` placeholder.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum ParameterValue<'heap> {
    /// A user-provided input binding.
    Input(Symbol<'heap>),
    /// An integer constant that does not fit in a `u32`.
    Int(Int),
    /// A primitive constant value (string, bool, etc.).
    Primitive(Primitive<'heap>),
    /// A symbol used as a JSON object key in SQL expressions.
    Symbol(Symbol<'heap>),
    /// A captured-environment field access.
    Env(Local, FieldIndex),
    /// Temporal axis range provided by the interpreter at execution time.
    ///
    /// The interpreter binds these based on the user's temporal axes configuration:
    /// pinned axis gets a degenerate `[ts, ts]` range, variable axis gets the query
    /// interval. Both use `&&` so the `GiST` index is always usable.
    TemporalAxis(TemporalAxis),
}

impl ParameterValue<'_> {
    #[must_use]
    pub const fn kind(&self) -> ParameterKind {
        match self {
            Self::Int(int) if int.is_bool() => ParameterKind::Boolean,
            Self::Int(_) | Self::Primitive(Primitive::Integer(_)) => ParameterKind::Integer,
            Self::Primitive(Primitive::Boolean(_)) => ParameterKind::Boolean,
            Self::Primitive(Primitive::Float(_)) => ParameterKind::Number,
            Self::Primitive(Primitive::String(_)) | Self::Symbol(_) => ParameterKind::String,
            Self::Input(_) | Self::Primitive(Primitive::Null) | Self::Env(_, _) => {
                ParameterKind::Value
            }
            Self::TemporalAxis(_) => ParameterKind::TimestampInterval,
        }
    }
}

impl fmt::Display for ParameterValue<'_> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Input(symbol) => write!(fmt, "Input({symbol})"),
            Self::Int(int) => write!(fmt, "Int({int})"),
            Self::Primitive(primitive) => write!(fmt, "Primitive({primitive})"),
            Self::Symbol(symbol) => write!(fmt, "Symbol({symbol})"),
            Self::Env(local, field) => write!(fmt, "Env({local}, #{})", field.as_u32()),
            Self::TemporalAxis(axis) => write!(fmt, "TemporalAxis({axis})"),
        }
    }
}

/// Selects which temporal axis a parameter range applies to.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum TemporalAxis {
    /// Transaction-time axis.
    Transaction,
    /// Decision-time axis.
    Decision,
}

impl fmt::Display for TemporalAxis {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Transaction => fmt.write_str("Transaction"),
            Self::Decision => fmt.write_str("Decision"),
        }
    }
}

/// Deduplicating parameter catalog for a compiled query.
///
/// The compiler requests parameters through typed constructors. Each request returns a
/// [`Parameter`] carrying a stable [`ParameterId`], and identical requests yield the same ID.
///
/// The interpreter uses the reverse mapping to bind runtime values in the correct order.
pub struct Parameters<'heap, A: Allocator = Global> {
    lookup: FastHashMap<ParameterValue<'heap>, ParameterId, A>,
    reverse: IdVec<ParameterId, ParameterValue<'heap>, A>,
}

impl<'heap, A: Allocator> Parameters<'heap, A> {
    pub(crate) fn new_in(alloc: A) -> Self
    where
        A: Clone,
    {
        Self {
            lookup: fast_hash_map_in(alloc.clone()),
            reverse: IdVec::new_in(alloc),
        }
    }

    fn get_or_insert(&mut self, param: ParameterValue<'heap>) -> Parameter {
        let kind = param.kind();
        let index = *self
            .lookup
            .entry(param)
            .or_insert_with(|| self.reverse.push(param));

        Parameter { index, kind }
    }

    pub(crate) fn input(&mut self, name: Symbol<'heap>) -> Parameter {
        self.get_or_insert(ParameterValue::Input(name))
    }

    /// Allocates a parameter for a symbol used as a JSON object key in SQL expressions.
    pub(crate) fn symbol(&mut self, name: Symbol<'heap>) -> Parameter {
        self.get_or_insert(ParameterValue::Symbol(name))
    }

    pub(crate) fn int(&mut self, value: Int) -> Parameter {
        self.get_or_insert(ParameterValue::Int(value))
    }

    pub(crate) fn primitive(&mut self, primitive: Primitive<'heap>) -> Parameter {
        self.get_or_insert(ParameterValue::Primitive(primitive))
    }

    pub(crate) fn env(&mut self, local: Local, field: FieldIndex) -> Parameter {
        self.get_or_insert(ParameterValue::Env(local, field))
    }

    pub(crate) fn temporal_axis(&mut self, axis: TemporalAxis) -> Parameter {
        self.get_or_insert(ParameterValue::TemporalAxis(axis))
    }

    /// Number of distinct parameters allocated so far.
    pub const fn len(&self) -> usize {
        self.reverse.len()
    }

    /// Whether no parameters have been allocated.
    pub const fn is_empty(&self) -> bool {
        self.reverse.is_empty()
    }

    pub fn iter(
        &self,
    ) -> impl ExactSizeIterator<Item = &ParameterValue<'heap>> + DoubleEndedIterator {
        self.reverse.iter()
    }
}

impl<'this, 'heap> IntoIterator for &'this Parameters<'heap> {
    type Item = &'this ParameterValue<'heap>;

    type IntoIter =
        impl ExactSizeIterator<Item = &'this ParameterValue<'heap>> + DoubleEndedIterator;

    #[inline]
    fn into_iter(self) -> Self::IntoIter {
        self.iter()
    }
}

impl<A: Allocator> fmt::Display for Parameters<'_, A> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (index, param) in self.reverse.iter_enumerated() {
            if index.as_usize() > 0 {
                fmt.write_str("\n")?;
            }
            write!(fmt, "{index}: {param}")?;
        }

        Ok(())
    }
}

pub(crate) struct Checkpoint(usize);

/// Runtime parameters for authorization conditions, indexed after compiled parameters (`$K+1..`).
#[derive(Debug)]
pub(crate) struct AuxiliaryParameters<A: Allocator> {
    initial_offset: usize,
    parameters: Vec<Box<dyn ToSql + Sync, A>, A>,
}

impl<A: Allocator> AuxiliaryParameters<A> {
    pub(crate) fn new(params: &Parameters<'_, A>, alloc: A) -> Self {
        Self {
            initial_offset: params.len(),
            parameters: Vec::new_in(alloc),
        }
    }

    /// Pushes a value and returns its typed parameter expression (`($N::<type>)`).
    pub(crate) fn push(
        &mut self,
        value: impl ToSql + Sync + 'static,
        r#type: PostgresType,
    ) -> Expression
    where
        A: Clone,
    {
        let alloc = self.parameters.allocator().clone();

        let index = ParameterIndex::new(self.parameters.len() + self.initial_offset + 1)
            .unwrap_or_else(|| unreachable!("provably non-zero"));

        self.parameters.push(Box::new_in(value, alloc));

        Expression::parameter(index, r#type, ExpressionNullability::Nullable)
    }

    /// Number of auxiliary parameters allocated.
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.parameters.len()
    }

    pub(crate) fn iter(&self) -> impl ExactSizeIterator<Item = &(dyn ToSql + Sync)> {
        self.parameters.iter().map(|param| &**param)
    }

    pub(crate) fn checkpoint(&self) -> Checkpoint {
        Checkpoint(self.parameters.len())
    }

    #[expect(clippy::needless_pass_by_value, reason = "API contract")]
    pub(crate) fn rollback(&mut self, checkpoint: Checkpoint) {
        self.parameters.truncate(checkpoint.0);
    }
}

#[cfg(test)]
mod tests {
    #![expect(clippy::min_ident_chars)]
    use alloc::alloc::Global;

    use hashql_core::{
        heap::{Heap, SymbolAllocator as _},
        id::Id as _,
        value::{Primitive, String},
    };
    use hashql_mir::{
        body::{local::Local, place::FieldIndex},
        interpret::value::Int,
    };

    use super::{Parameters, TemporalAxis};

    #[test]
    fn input_dedup() {
        let heap = Heap::new();
        let sym = heap.alloc_symbol("x");

        let mut params = Parameters::new_in(Global);
        let a = params.input(sym);
        let b = params.input(sym);

        assert_eq!(a, b);
        assert_eq!(params.len(), 1);
    }

    #[test]
    fn category_isolation() {
        let heap = Heap::new();
        let sym = heap.alloc_symbol("x");

        let mut params = Parameters::new_in(Global);
        let input_idx = params.input(sym);
        let symbol_idx = params.symbol(sym);

        assert_ne!(input_idx, symbol_idx);
        assert_eq!(params.len(), 2);
    }

    #[test]
    fn temporal_axis_stable() {
        let mut params = Parameters::new_in(Global);
        let a = params.temporal_axis(TemporalAxis::Transaction);
        let b = params.temporal_axis(TemporalAxis::Transaction);

        assert_eq!(a, b);
        assert_eq!(params.len(), 1);
    }

    #[test]
    fn int_dedup() {
        let mut params = Parameters::new_in(Global);
        let a = params.int(Int::from(42_i128));
        let b = params.int(Int::from(42_i128));

        assert_eq!(a, b);
        assert_eq!(params.len(), 1);
    }

    #[test]
    fn primitive_dedup() {
        let heap = Heap::new();
        let string = String::new(heap.alloc_symbol("hello"));

        let mut params = Parameters::new_in(Global);
        let a = params.primitive(Primitive::String(string));
        let b = params.primitive(Primitive::String(string));

        assert_eq!(a, b);
        assert_eq!(params.len(), 1);
    }

    #[test]
    fn env_dedup() {
        let mut params = Parameters::new_in(Global);
        let a = params.env(Local::MIN, FieldIndex::new(0));
        let b = params.env(Local::MIN, FieldIndex::new(0));

        assert_eq!(a, b);
        assert_eq!(params.len(), 1);
    }
}
