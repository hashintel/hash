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
    Expression, ExpressionKind, ParameterIndex, PostgresType,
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

impl From<ParameterId> for Expression {
    #[inline]
    fn from(value: ParameterId) -> Self {
        ParameterIndex::from(value).into_expr()
    }
}

/// PostgreSQL type class of a compiled SQL parameter.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum ParameterKind {
    /// Runtime value encoded as `jsonb`.
    Value,
    /// UTF-8 string encoded as `text`.
    String,
    /// Signed 64-bit integer encoded as `int8`.
    Integer,
    /// Boolean encoded as `bool`.
    Boolean,
    /// Signed 128-bit integer outside `i64`, encoded as `numeric`.
    Number,
    /// IEEE 754 double-precision float encoded as `float8`.
    Float,
    /// Temporal range encoded as `tstzrange`.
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
            ParameterKind::Float => Self::Float8,
            ParameterKind::TimestampInterval => Self::TstzRange,
        }
    }
}

/// Compiled SQL parameter paired with its [`ParameterKind`].
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct Parameter {
    pub index: ParameterId,
    pub kind: ParameterKind,
}

impl Parameter {
    /// Builds `$N::<type>` for this parameter.
    #[must_use]
    pub fn to_expr(self) -> Expression {
        Expression::new(ExpressionKind::Cast(
            Box::new(self.index.into()),
            PostgresType::from(self.kind),
        ))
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

pub(crate) enum ClassifiedParameter<'heap> {
    Input(Symbol<'heap>),
    JsonNull,
    Env(Local, FieldIndex),
    String(Symbol<'heap>),
    Integer(i64),
    Boolean(bool),
    Number(i128),
    Float(f64),
    TemporalAxis(TemporalAxis),
}

impl ClassifiedParameter<'_> {
    pub(crate) const fn kind(&self) -> ParameterKind {
        match self {
            Self::Input(_) | Self::JsonNull | Self::Env(_, _) => ParameterKind::Value,
            Self::String(_) => ParameterKind::String,
            Self::Integer(_) => ParameterKind::Integer,
            Self::Boolean(_) => ParameterKind::Boolean,
            Self::Number(_) => ParameterKind::Number,
            Self::Float(_) => ParameterKind::Float,
            Self::TemporalAxis(_) => ParameterKind::TimestampInterval,
        }
    }
}

/// Interned identity for a SQL parameter.
///
/// Parameters are deduplicated by this key so multiple occurrences of the same logical value (such
/// as the same input symbol) share one `$N` placeholder.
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
    /// A pinned axis binds a degenerate `[ts, ts]` range, and a variable axis binds the query
    /// interval. Both use `&&` to keep the `GiST` index usable.
    TemporalAxis(TemporalAxis),
}

impl<'heap> ParameterValue<'heap> {
    pub(crate) fn classify(&self) -> ClassifiedParameter<'heap> {
        match *self {
            Self::Input(symbol) => ClassifiedParameter::Input(symbol),
            Self::Int(int) if let Some(boolean) = int.as_bool() => {
                ClassifiedParameter::Boolean(boolean)
            }
            Self::Int(int) if let Ok(integer) = i64::try_from(int.as_int()) => {
                ClassifiedParameter::Integer(integer)
            }
            Self::Int(int) => ClassifiedParameter::Number(int.as_int()),
            Self::Primitive(Primitive::Null) => ClassifiedParameter::JsonNull,
            Self::Primitive(Primitive::Boolean(boolean)) => ClassifiedParameter::Boolean(boolean),
            Self::Primitive(Primitive::Float(float)) => ClassifiedParameter::Float(float.as_f64()),
            Self::Primitive(Primitive::Integer(integer)) if let Some(value) = integer.as_i64() => {
                ClassifiedParameter::Integer(value)
            }
            Self::Primitive(Primitive::Integer(integer)) if let Some(value) = integer.as_i128() => {
                ClassifiedParameter::Number(value)
            }
            // MIR `Value::from` converts integer literals wider than `i128` to
            // `Value::Number(Num::from(integer.as_f64()))`.
            Self::Primitive(Primitive::Integer(integer)) => {
                ClassifiedParameter::Float(integer.as_f64())
            }
            Self::Primitive(Primitive::String(string)) => {
                ClassifiedParameter::String(string.as_symbol())
            }
            Self::Symbol(symbol) => ClassifiedParameter::String(symbol),
            Self::Env(local, field) => ClassifiedParameter::Env(local, field),
            Self::TemporalAxis(axis) => ClassifiedParameter::TemporalAxis(axis),
        }
    }

    /// Returns the [`ParameterKind`] for this parameter's SQL cast and binary encoding.
    #[must_use]
    pub fn kind(&self) -> ParameterKind {
        self.classify().kind()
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

    /// Returns the number of distinct parameters allocated so far.
    pub const fn len(&self) -> usize {
        self.reverse.len()
    }

    /// Returns `true` if no parameters have been allocated.
    pub const fn is_empty(&self) -> bool {
        self.reverse.is_empty()
    }

    /// Iterates over allocated parameters in insertion order.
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

/// Runtime parameter values for authorization conditions, indexed after
/// the compiled parameters (`$K+1..`).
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

    /// Pushes a value and returns its 1-based parameter index (`$N`).
    pub(crate) fn push(&mut self, value: impl ToSql + Sync + 'static) -> ParameterIndex
    where
        A: Clone,
    {
        let alloc = self.parameters.allocator().clone();

        let index = ParameterIndex::new(self.parameters.len() + self.initial_offset + 1)
            .unwrap_or_else(|| unreachable!("provably non-zero"));

        self.parameters.push(Box::new_in(value, alloc));

        index
    }

    /// Returns the number of auxiliary parameters allocated.
    #[cfg(test)] // authorization tests assert allocated auxiliary parameter counts.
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
        value::{Float, Integer, Primitive, String},
    };
    use hashql_mir::{
        body::{local::Local, place::FieldIndex},
        interpret::value::Int,
    };

    use super::{ParameterKind, Parameters, TemporalAxis};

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

    #[test]
    fn int_kind_width() {
        let mut parameters = Parameters::new_in(Global);

        assert_eq!(parameters.int(Int::TRUE).kind, ParameterKind::Boolean);
        assert_eq!(parameters.int(Int::FALSE).kind, ParameterKind::Boolean);
        assert_eq!(
            parameters.int(Int::from(i64::MAX)).kind,
            ParameterKind::Integer
        );
        assert_eq!(
            parameters.int(Int::from(i64::MIN)).kind,
            ParameterKind::Integer
        );
        assert_eq!(
            parameters.int(Int::from(i128::from(i64::MAX) + 1)).kind,
            ParameterKind::Number
        );
        assert_eq!(
            parameters.int(Int::from(i128::from(i64::MIN) - 1)).kind,
            ParameterKind::Number
        );
        assert_eq!(
            parameters.int(Int::from(u64::MAX)).kind,
            ParameterKind::Number
        );
        assert_eq!(
            parameters.int(Int::from(i128::MAX)).kind,
            ParameterKind::Number
        );
        assert_eq!(
            parameters.int(Int::from(i128::MIN)).kind,
            ParameterKind::Number
        );
    }

    #[test]
    fn primitive_kind() {
        let heap = Heap::new();
        let mut parameters = Parameters::new_in(Global);

        assert_eq!(
            parameters
                .primitive(Primitive::Float(Float::new_unchecked(
                    heap.alloc_symbol("3.14")
                )))
                .kind,
            ParameterKind::Float
        );
        assert_eq!(
            parameters
                .primitive(Primitive::Integer(Integer::new_unchecked(
                    heap.alloc_symbol("42")
                )))
                .kind,
            ParameterKind::Integer
        );
        assert_eq!(
            parameters
                .primitive(Primitive::Integer(Integer::new_unchecked(
                    heap.alloc_symbol("18446744073709551615")
                )))
                .kind,
            ParameterKind::Number
        );
        assert_eq!(
            parameters
                .primitive(Primitive::Integer(Integer::new_unchecked(
                    heap.alloc_symbol("999999999999999999999999999999999999999999")
                )))
                .kind,
            ParameterKind::Float
        );
        assert_eq!(
            parameters.primitive(Primitive::Null).kind,
            ParameterKind::Value
        );
    }
}
