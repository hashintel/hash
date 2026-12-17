//! Deduplicated SQL parameter management.
//!
//! The compiler allocates parameters through typed constructors on [`Parameters`]. Each distinct
//! logical value (input binding, constant, temporal axis, or captured environment field) receives a
//! 0-based [`ParameterId`], and identical requests share that ID. An ID converts to the 1-based SQL
//! [`ParameterIndex`] it renders as (`$N`, with `N` one above the ID). The interpreter uses the
//! reverse mapping to bind runtime values in `$N` order.

use alloc::alloc::Global;
use core::{
    alloc::Allocator,
    fmt::{self, Display},
};

use hash_graph_postgres_store::store::postgres::query::{
    Expression, ExpressionNullability, ExpressionType, ParameterIndex, PostgresType,
    RetainedParameters, TextFormat,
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

impl From<ParameterId> for ParameterIndex {
    #[inline]
    fn from(value: ParameterId) -> Self {
        Self::new(value.as_usize() + 1).unwrap_or_else(|| unreachable!("provably non-zero"))
    }
}

impl Display for ParameterId {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        Display::fmt(&ParameterIndex::from(*self), fmt)
    }
}

/// SQL parameter type category for compiled HashQL queries.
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

/// Compiled SQL parameter paired with its [`ParameterKind`] and [`ExpressionNullability`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct Parameter {
    pub index: ParameterId,
    pub kind: ParameterKind,
    pub nullability: ExpressionNullability,
    text_format: Option<TextFormat>,
}

impl Parameter {
    /// Builds `($N::<type>)` for this parameter, preserving its nullability and text format.
    #[must_use]
    pub fn to_expr(self) -> Expression {
        let mut expression = Expression::parameter(
            self.index.into(),
            PostgresType::from(self.kind),
            self.nullability,
        );

        if self.kind == ParameterKind::String && self.text_format.is_some() {
            expression.info.r#type = ExpressionType::Text {
                format: self.text_format,
            };
        }

        expression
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

    const fn nullability(&self) -> ExpressionNullability {
        match self {
            Self::Input(_) => ExpressionNullability::Nullable,
            Self::JsonNull
            | Self::Env(_, _)
            | Self::String(_)
            | Self::Integer(_)
            | Self::Boolean(_)
            | Self::Number(_)
            | Self::Float(_)
            | Self::TemporalAxis(_) => ExpressionNullability::NonNull,
        }
    }

    fn text_format(&self) -> Option<TextFormat> {
        match self {
            Self::String(symbol) => TextFormat::classify(symbol.as_str()),
            Self::Input(_)
            | Self::JsonNull
            | Self::Env(_, _)
            | Self::Integer(_)
            | Self::Boolean(_)
            | Self::Number(_)
            | Self::Float(_)
            | Self::TemporalAxis(_) => None,
        }
    }
}

/// Interned identity for a SQL parameter.
///
/// [`Parameters`] deduplicates entries by this key so multiple occurrences of the same logical
/// value share one `$N` placeholder.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum ParameterValue<'heap> {
    /// A user-provided input binding.
    Input(Symbol<'heap>),
    /// An integer constant that does not fit in a `u32`.
    Int(Int),
    /// A primitive constant value.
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

    /// [`ParameterKind`] for this parameter's SQL cast and binary encoding.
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
/// Each request returns a [`Parameter`] carrying a [`ParameterId`], and identical requests share
/// that ID.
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

    fn get_or_insert(&mut self, parameter: ParameterValue<'heap>) -> Parameter {
        let classified = parameter.classify();
        let index = *self
            .lookup
            .entry(parameter)
            .or_insert_with(|| self.reverse.push(parameter));

        Parameter {
            index,
            kind: classified.kind(),
            nullability: classified.nullability(),
            text_format: classified.text_format(),
        }
    }

    pub(crate) fn input(&mut self, name: Symbol<'heap>) -> Parameter {
        self.get_or_insert(ParameterValue::Input(name))
    }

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

    pub(crate) fn retain(&mut self, retained: &RetainedParameters) {
        self.lookup.clear();

        let raw = self.reverse.as_raw_mut();
        let len = raw.len();

        let mut write = 0_usize;
        for read in retained.retain(0..len) {
            let parameter = raw[read];
            raw[write] = parameter;

            self.lookup
                .insert(parameter, ParameterId::from_usize(write));
            write += 1;
        }

        if write < len {
            self.reverse.truncate(ParameterId::from_usize(write));
        }
    }

    /// Number of distinct parameters allocated so far.
    pub const fn len(&self) -> usize {
        self.reverse.len()
    }

    /// Whether the catalog holds no parameters.
    pub const fn is_empty(&self) -> bool {
        self.reverse.is_empty()
    }

    /// Iterates over allocated parameters in placeholder order.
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
        for (index, parameter) in self.reverse.iter_enumerated() {
            if index.as_usize() > 0 {
                fmt.write_str("\n")?;
            }
            write!(fmt, "{index}: {parameter}")?;
        }

        Ok(())
    }
}

pub(crate) struct Checkpoint(usize);

/// Runtime parameter values for authorization conditions.
///
/// Placeholders follow compiled parameters (`$K+1..`).
#[derive(Debug)]
pub(crate) struct AuxiliaryParameters<A: Allocator> {
    initial_offset: usize,
    parameters: Vec<Box<dyn ToSql + Sync, A>, A>,
}

impl<A: Allocator> AuxiliaryParameters<A> {
    pub(crate) fn new(parameters: &Parameters<'_, A>, alloc: A) -> Self {
        Self {
            initial_offset: parameters.len(),
            parameters: Vec::new_in(alloc),
        }
    }

    pub(crate) const fn len(&self) -> usize {
        self.parameters.len()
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

        let index = ParameterIndex::new(self.len() + self.initial_offset + 1)
            .unwrap_or_else(|| unreachable!("provably non-zero"));

        self.parameters.push(Box::new_in(value, alloc));

        Expression::parameter(index, r#type, ExpressionNullability::Nullable)
    }

    pub(crate) fn iter(&self) -> impl ExactSizeIterator<Item = &(dyn ToSql + Sync)> {
        self.parameters.iter().map(|parameter| &**parameter)
    }

    pub(crate) const fn checkpoint(&self) -> Checkpoint {
        Checkpoint(self.len())
    }

    #[expect(clippy::needless_pass_by_value, reason = "API contract")]
    pub(crate) fn rollback(&mut self, checkpoint: Checkpoint) {
        self.parameters.truncate(checkpoint.0);
    }
}

#[cfg(test)]
mod tests {
    use alloc::alloc::Global;

    use hash_graph_postgres_store::store::postgres::query::{
        Constant, Expression, ExpressionNullability, ExpressionType, ParameterCompactor,
        TextFormat, Transpile as _,
    };
    use hashql_core::{
        heap::{Heap, SymbolAllocator as _},
        id::Id as _,
        value::{Float, Integer, Primitive, String},
    };
    use hashql_mir::{
        body::{local::Local, place::FieldIndex},
        interpret::value::Int,
    };

    use super::{ParameterId, ParameterKind, ParameterValue, Parameters, TemporalAxis};
    use crate::postgres::SIMPLIFIER;

    #[test]
    fn input_dedup() {
        let heap = Heap::new();
        let symbol = heap.alloc_symbol("x");

        let mut parameters = Parameters::new_in(Global);
        let first = parameters.input(symbol);
        let second = parameters.input(symbol);

        assert_eq!(first, second);
        assert_eq!(parameters.len(), 1);
    }

    #[test]
    fn category_isolation() {
        let heap = Heap::new();
        let symbol = heap.alloc_symbol("x");

        let mut parameters = Parameters::new_in(Global);
        let input_parameter = parameters.input(symbol);
        let symbol_parameter = parameters.symbol(symbol);

        assert_ne!(input_parameter, symbol_parameter);
        assert_eq!(parameters.len(), 2);
    }

    #[test]
    fn temporal_axis_stable() {
        let mut parameters = Parameters::new_in(Global);
        let first = parameters.temporal_axis(TemporalAxis::Transaction);
        let second = parameters.temporal_axis(TemporalAxis::Transaction);

        assert_eq!(first, second);
        assert_eq!(parameters.len(), 1);
    }

    #[test]
    fn int_dedup() {
        let mut parameters = Parameters::new_in(Global);
        let first = parameters.int(Int::from(42_i128));
        let second = parameters.int(Int::from(42_i128));

        assert_eq!(first, second);
        assert_eq!(parameters.len(), 1);
    }

    #[test]
    fn primitive_dedup() {
        let heap = Heap::new();
        let string = String::new(heap.alloc_symbol("hello"));

        let mut parameters = Parameters::new_in(Global);
        let first = parameters.primitive(Primitive::String(string));
        let second = parameters.primitive(Primitive::String(string));

        assert_eq!(first, second);
        assert_eq!(parameters.len(), 1);
    }

    #[test]
    fn env_dedup() {
        let mut parameters = Parameters::new_in(Global);
        let first = parameters.env(Local::MIN, FieldIndex::new(0));
        let second = parameters.env(Local::MIN, FieldIndex::new(0));

        assert_eq!(first, second);
        assert_eq!(parameters.len(), 1);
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

    #[test]
    fn to_expr_info() {
        let heap = Heap::new();
        let mut parameters = Parameters::new_in(Global);

        let input = parameters.input(heap.alloc_symbol("filter_input"));
        let env_slot = parameters.env(Local::MIN, FieldIndex::new(0));
        let json_null = parameters.primitive(Primitive::Null);
        let plain_string = parameters.symbol(heap.alloc_symbol("name"));
        let canonical_uuid = parameters.primitive(Primitive::String(String::new(
            heap.alloc_symbol("550e8400-e29b-41d4-a716-446655440000"),
        )));
        let uppercase_uuid = parameters.primitive(Primitive::String(String::new(
            heap.alloc_symbol("550E8400-E29B-41D4-A716-446655440000"),
        )));
        let wide_int = parameters.int(Int::from(i128::from(i64::MAX) + 1));
        let temporal = parameters.temporal_axis(TemporalAxis::Transaction);

        let info =
            |expression: &Expression| (expression.info.r#type.clone(), expression.info.nullability);

        assert_eq!(
            info(&input.to_expr()),
            (ExpressionType::JsonB, ExpressionNullability::Nullable)
        );
        assert_eq!(
            info(&env_slot.to_expr()),
            (ExpressionType::JsonB, ExpressionNullability::NonNull)
        );
        assert_eq!(
            info(&json_null.to_expr()),
            (ExpressionType::JsonB, ExpressionNullability::NonNull)
        );
        assert_eq!(
            info(&plain_string.to_expr()),
            (ExpressionType::TEXT, ExpressionNullability::NonNull)
        );

        let raw_uuid = canonical_uuid.to_expr();
        assert_eq!(raw_uuid.transpile_to_string(), "($5::text)");
        let uuid_expression = SIMPLIFIER.simplify_expression(raw_uuid);
        assert_eq!(
            info(&uuid_expression),
            (
                ExpressionType::Text {
                    format: Some(TextFormat::Uuid),
                },
                ExpressionNullability::NonNull,
            )
        );
        assert_eq!(uuid_expression.transpile_to_string(), "($5::text)");

        assert_eq!(
            info(&uppercase_uuid.to_expr()),
            (ExpressionType::TEXT, ExpressionNullability::NonNull)
        );
        assert_eq!(
            info(&wide_int.to_expr()),
            (ExpressionType::Numeric, ExpressionNullability::NonNull)
        );
        assert_eq!(
            info(&temporal.to_expr()),
            (ExpressionType::TstzRange, ExpressionNullability::NonNull)
        );
    }

    #[test]
    fn retain_compacted() {
        let heap = Heap::new();
        let first_symbol = heap.alloc_symbol("first");
        let second_symbol = heap.alloc_symbol("second");
        let third_symbol = heap.alloc_symbol("third");

        let mut parameters = Parameters::new_in(Global);
        let first = parameters.symbol(first_symbol);
        let second = parameters.symbol(second_symbol);
        let third = parameters.symbol(third_symbol);

        let expression = Expression::all(vec![
            Expression::any(vec![
                Constant::Boolean(true).into(),
                second.to_expr().equal(first.to_expr()),
            ]),
            third.to_expr().is_not_null(),
            first.to_expr().equal(third.to_expr()),
        ]);

        let mut simplified = SIMPLIFIER.simplify_expression(expression);
        let retained = ParameterCompactor::compact_expression(&mut simplified);
        parameters.retain(&retained);

        assert_eq!(parameters.len(), 2);
        assert_eq!(
            parameters.iter().copied().collect::<Vec<_>>(),
            vec![
                ParameterValue::Symbol(first_symbol),
                ParameterValue::Symbol(third_symbol),
            ]
        );
        assert_eq!(simplified.transpile_to_string(), "($1::text) = ($2::text)");

        assert_eq!(parameters.symbol(first_symbol).index, ParameterId::new(0));
        assert_eq!(parameters.symbol(third_symbol).index, ParameterId::new(1));
        assert_eq!(parameters.symbol(second_symbol).index, ParameterId::new(2));
        assert_eq!(parameters.len(), 3);
    }
}
