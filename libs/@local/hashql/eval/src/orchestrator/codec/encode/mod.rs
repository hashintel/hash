use core::{alloc::Allocator, error, fmt, ops::Bound};

use bytes::BytesMut;
use hashql_core::symbol::Symbol;
use hashql_mir::{
    body::{local::Local, place::FieldIndex},
    interpret::{
        Inputs, RuntimeError,
        suspension::{TemporalAxesInterval, TemporalInterval, Timestamp},
        value::{Int, Value},
    },
};
use postgres_protocol::types::RangeBound;
use postgres_types::{Json, ToSql, accepts, to_sql_checked};
use serde::{
    Serialize,
    ser::{SerializeMap as _, SerializeSeq as _},
};
use serde_json::value::RawValue;

use super::{Postgres, Serde};
use crate::{
    orchestrator::error::BridgeError,
    postgres::{ParameterValue, TemporalAxis, parameters::ClassifiedParameter},
};

#[cfg(test)]
mod tests;

#[repr(u16)]
#[derive(Debug, Copy, Clone)]
enum NumericSign {
    Positive = 0x0000,
    Negative = 0x4000,
}

impl NumericSign {
    const fn wire_code(self) -> u16 {
        self as u16
    }
}

/// Base-10000 digit radix of PostgreSQL's binary `numeric` wire format (`NBASE` in PostgreSQL).
const NBASE: u16 = 10_000;
const NBASE_U32: u32 = u32::from(NBASE);
const NBASE_U64: u64 = u64::from(NBASE);
const CHUNK_RADIX: u64 = NBASE_U64.pow(2);
const QUAD_RADIX: u64 = NBASE_U64.pow(4);
const HALF_RADIX: u128 = u128::from(NBASE).pow(5);
const DIGIT_BITS_SHIFT: u32 = u16::BITS.ilog2();

/// Two base-10000 digits packed most-significant-first into 16-bit lanes.
#[derive(Copy, Clone)]
struct DigitPair(u32);

impl DigitPair {
    const DIGITS: u32 = 2;
    const ZERO: Self = Self(0);

    #[inline]
    const fn new([first, second]: [u16; 2]) -> Self {
        Self((u32::from(first) << u16::BITS) | u32::from(second))
    }

    /// Splits `chunk < 10_000²` into two base-10000 digits.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "`chunk < 10_000²` bounds both quotient and remainder to `0..10_000`"
    )]
    #[expect(
        clippy::integer_division,
        clippy::integer_division_remainder_used,
        reason = "PostgreSQL binary numeric decomposes values into base-10000 digits"
    )]
    #[inline]
    const fn split_chunk(chunk: u32) -> [u16; 2] {
        [(chunk / NBASE_U32) as u16, (chunk % NBASE_U32) as u16]
    }

    #[inline]
    const fn is_zero(self) -> bool {
        self.0 == 0
    }

    #[inline]
    const fn trailing_zero_digits(self) -> u32 {
        self.0.trailing_zeros() >> DIGIT_BITS_SHIFT
    }

    #[expect(
        clippy::big_endian_bytes,
        reason = "PostgreSQL binary numeric wire format is big-endian"
    )]
    #[inline]
    const fn to_be_bytes(self) -> [u8; 4] {
        self.0.to_be_bytes()
    }
}

/// Four base-10000 digits packed most-significant-first into 16-bit lanes.
#[derive(Copy, Clone)]
struct DigitQuad(u64);

impl DigitQuad {
    #[inline]
    const fn new([digit0, digit1, digit2, digit3]: [u16; 4]) -> Self {
        let high = DigitPair::new([digit0, digit1]).0;
        let low = DigitPair::new([digit2, digit3]).0;
        Self((u64::from(high) << u32::BITS) | u64::from(low))
    }

    #[inline]
    const fn leading_zero_digits(self) -> u32 {
        self.0.leading_zeros() >> DIGIT_BITS_SHIFT
    }

    #[inline]
    const fn trailing_zero_digits(self) -> u32 {
        self.0.trailing_zeros() >> DIGIT_BITS_SHIFT
    }

    #[inline]
    const fn shift_left_digits(self, count: u32) -> Self {
        Self(self.0 << (count * u16::BITS))
    }

    #[expect(
        clippy::big_endian_bytes,
        reason = "PostgreSQL binary numeric wire format is big-endian"
    )]
    #[inline]
    const fn to_be_bytes(self) -> [u8; 8] {
        self.0.to_be_bytes()
    }
}

/// Eight base-10000 digits packed most-significant-first into 16-bit lanes.
#[derive(Copy, Clone)]
struct DigitOctet(u128);

impl DigitOctet {
    const ZERO: Self = Self(0);

    #[inline]
    const fn new(high: DigitQuad, low: DigitQuad) -> Self {
        Self((u128::from(high.0) << u64::BITS) | u128::from(low.0))
    }

    #[inline]
    const fn leading_zero_digits(self) -> u32 {
        self.0.leading_zeros() >> DIGIT_BITS_SHIFT
    }

    #[inline]
    const fn trailing_zero_digits(self) -> u32 {
        self.0.trailing_zeros() >> DIGIT_BITS_SHIFT
    }

    /// Left-shifts a 10-digit `(self, tail)` window by `count` digits (`0..=5`).
    #[expect(
        clippy::cast_possible_truncation,
        reason = "truncation intentionally retains the lower two 16-bit digit lanes"
    )]
    #[inline]
    const fn align_with_tail(self, tail: DigitPair, count: u32) -> (Self, DigitPair) {
        let bit_shift = count * u16::BITS;
        let tail_shifted = u128::from(tail.0) << bit_shift;

        let top = Self((self.0 << bit_shift) | (tail_shifted >> u32::BITS));
        let bottom = DigitPair(tail_shifted as u32);
        (top, bottom)
    }

    #[expect(
        clippy::big_endian_bytes,
        reason = "PostgreSQL binary numeric wire format is big-endian"
    )]
    #[inline]
    const fn to_be_bytes(self) -> [u8; 16] {
        self.0.to_be_bytes()
    }
}

/// Decomposes `value < 10_000⁵` into five most-significant-first base-10000 digits.
#[expect(
    clippy::cast_possible_truncation,
    reason = "`value < 10_000⁵` bounds `digit0` to `< 10_000` and each chunk to `< 10_000²`"
)]
#[expect(
    clippy::integer_division,
    clippy::integer_division_remainder_used,
    reason = "PostgreSQL binary numeric decomposes values into base-10000 digits"
)]
#[inline]
const fn split_five_digits(value: u64) -> (u16, [u16; 4]) {
    let upper = value / CHUNK_RADIX;
    let digit0 = (value / QUAD_RADIX) as u16;

    let [digit1, digit2] = DigitPair::split_chunk((upper - u64::from(digit0) * CHUNK_RADIX) as u32);
    let [digit3, digit4] = DigitPair::split_chunk((value - upper * CHUNK_RADIX) as u32);

    (digit0, [digit1, digit2, digit3, digit4])
}

/// Pops the least-significant base-10000 digit from `value < 10_000⁵` using 64-bit division
/// (`10_000 = 16 * 625`, and `value >> 4 < 2^63` fits in `u64`).
#[expect(
    clippy::cast_possible_truncation,
    reason = "`value < 10_000⁵` guarantees `(value >> 4) < 2^63` and remainder `< 10_000`"
)]
#[expect(
    clippy::integer_division,
    clippy::integer_division_remainder_used,
    reason = "PostgreSQL binary numeric decomposes values into base-10000 digits"
)]
#[inline]
const fn pop_last_digit(value: u128) -> (u64, u16) {
    const SHIFT: u32 = NBASE.trailing_zeros();
    const ODD_FACTOR: u64 = NBASE_U64 >> SHIFT;

    let quotient = ((value >> SHIFT) as u64) / ODD_FACTOR;
    let digit = (value as u64).wrapping_sub(quotient.wrapping_mul(NBASE_U64)) as u16;

    (quotient, digit)
}

/// Four-word PostgreSQL binary `numeric` wire header `(ndigits, weight, sign, dscale = 0)`.
#[derive(Copy, Clone)]
struct WireHeader {
    ndigits: u16,
    weight: u16,
    sign: NumericSign,
}

impl WireHeader {
    const BYTES: usize = 8;
    const ZERO: Self = Self {
        ndigits: 0,
        weight: 0,
        sign: NumericSign::Positive,
    };

    #[expect(
        clippy::cast_possible_truncation,
        reason = "`u128::MAX < 10_000¹⁰` bounds `ndigits` to `0..=10` and `weight` to `0..=9`"
    )]
    #[inline]
    const fn new(ndigits: u32, weight: u32, sign: NumericSign) -> Self {
        Self {
            ndigits: ndigits as u16,
            weight: weight as u16,
            sign,
        }
    }

    #[inline]
    const fn to_be_bytes(self) -> [u8; Self::BYTES] {
        DigitQuad::new([self.ndigits, self.weight, self.sign.wire_code(), 0]).to_be_bytes()
    }
}

/// Signed 128-bit integer encoded in PostgreSQL's binary `numeric` wire format.
///
/// Stores the big-endian wire payload inline (`ndigits`, `weight`, `sign`, `dscale`, followed by
/// up to 10 base-10000 digits) so [`ToSql::to_sql`] copies a fixed 28-byte window directly.
#[repr(C, align(8))]
pub(crate) struct PostgresNumeric {
    // Invariant: `WireHeader::BYTES <= usize::from(self.byte_len) <= Self::MAX_WIRE_BYTES`.
    wire: [u8; Self::MAX_WIRE_BYTES],
    byte_len: u8,
}

impl PostgresNumeric {
    const MAX_DIGITS: usize = 10;
    const MAX_WIRE_BYTES: usize = WireHeader::BYTES + Self::MAX_DIGITS * size_of::<u16>();

    #[expect(
        clippy::cast_possible_truncation,
        reason = "`MAX_WIRE_BYTES` is 28, which fits in `u8`"
    )]
    #[inline]
    const fn from_parts(
        header: WireHeader,
        top_digits: DigitOctet,
        tail_digits: DigitPair,
    ) -> Self {
        let mut wire = [0_u8; Self::MAX_WIRE_BYTES];

        let (header_slot, rest) = wire.split_at_mut(WireHeader::BYTES);
        let (top_slot, tail_slot) = rest.split_at_mut(size_of::<u128>());

        header_slot.copy_from_slice(&header.to_be_bytes());
        top_slot.copy_from_slice(&top_digits.to_be_bytes());
        tail_slot.copy_from_slice(&tail_digits.to_be_bytes());

        let byte_len = WireHeader::BYTES + usize::from(header.ndigits) * size_of::<u16>();
        Self {
            wire,
            byte_len: byte_len as u8,
        }
    }

    #[inline]
    fn as_wire_bytes(&self) -> &[u8] {
        &self.wire[..usize::from(self.byte_len)]
    }

    #[inline]
    #[must_use]
    pub(crate) const fn from_i128(value: i128) -> Self {
        if value == 0 {
            return Self::from_parts(WireHeader::ZERO, DigitOctet::ZERO, DigitPair::ZERO);
        }

        let sign = if value < 0 {
            NumericSign::Negative
        } else {
            NumericSign::Positive
        };

        let magnitude = value.unsigned_abs();

        if let Ok(magnitude) = u64::try_from(magnitude) {
            Self::from_nonzero_u64(magnitude, sign)
        } else {
            Self::from_wide_u128(magnitude, sign)
        }
    }

    #[inline]
    const fn from_nonzero_u64(value: u64, sign: NumericSign) -> Self {
        const TOTAL_DIGITS: u32 = 5;

        let (digit0, [digit1, digit2, digit3, digit4]) = split_five_digits(value);
        let low_quad = DigitQuad::new([digit1, digit2, digit3, digit4]);

        let (leading_zeros, first_quad, fifth_digit) = if digit0 == 0 {
            let leading = low_quad.leading_zero_digits();
            (1 + leading, low_quad.shift_left_digits(leading), 0)
        } else {
            (0, DigitQuad::new([digit0, digit1, digit2, digit3]), digit4)
        };

        // When `low_quad == 0` (exact multiple of `10_000⁴`), `0_u64.trailing_zeros() == 64`, so
        // `trailing_zeros == 4` and `TOTAL_DIGITS - 4 == 1` without a special-case branch.
        let trailing_zeros = low_quad.trailing_zero_digits();

        let ndigits = TOTAL_DIGITS - leading_zeros - trailing_zeros;
        let weight = (TOTAL_DIGITS - 1) - leading_zeros;

        let top_digits = DigitOctet::new(first_quad, DigitQuad::new([fifth_digit, 0, 0, 0]));
        Self::from_parts(
            WireHeader::new(ndigits, weight, sign),
            top_digits,
            DigitPair::ZERO,
        )
    }

    #[expect(
        clippy::integer_division,
        clippy::integer_division_remainder_used,
        reason = "PostgreSQL binary numeric decomposes values into base-10000 digits"
    )]
    #[inline]
    const fn from_wide_u128(magnitude: u128, sign: NumericSign) -> Self {
        const TOTAL_DIGITS: u32 = 10;

        let high_half = (magnitude / HALF_RADIX) as u64;
        let low_half = magnitude % HALF_RADIX;

        let (digit0, [digit1, digit2, digit3, digit4]) = split_five_digits(high_half);
        let (low_four, digit9) = pop_last_digit(low_half);
        let (_, [digit5, digit6, digit7, digit8]) = split_five_digits(low_four);

        // `magnitude >= 2^64 > 10_000⁴` guarantees at least one of `digit0..=digit5` is non-zero.
        let top_octet = DigitOctet::new(
            DigitQuad::new([digit0, digit1, digit2, digit3]),
            DigitQuad::new([digit4, digit5, digit6, digit7]),
        );
        let tail_pair = DigitPair::new([digit8, digit9]);

        let leading_zeros = top_octet.leading_zero_digits();
        let trailing_zeros = if tail_pair.is_zero() {
            DigitPair::DIGITS + top_octet.trailing_zero_digits()
        } else {
            tail_pair.trailing_zero_digits()
        };

        let ndigits = TOTAL_DIGITS - leading_zeros - trailing_zeros;
        let weight = (TOTAL_DIGITS - 1) - leading_zeros;

        let (aligned_top, aligned_tail) = top_octet.align_with_tail(tail_pair, leading_zeros);
        Self::from_parts(
            WireHeader::new(ndigits, weight, sign),
            aligned_top,
            aligned_tail,
        )
    }
}

impl fmt::Debug for PostgresNumeric {
    #[expect(
        clippy::big_endian_bytes,
        reason = "PostgreSQL binary numeric wire format is big-endian"
    )]
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (words, _) = self.as_wire_bytes().as_chunks::<2>();
        let [_, weight_bytes, sign_bytes, _, digit_words @ ..] = words else {
            unreachable!("PostgresNumeric wire payload always contains a 4-word header");
        };

        let weight = i16::from_be_bytes(*weight_bytes);
        let sign = if u16::from_be_bytes(*sign_bytes) == NumericSign::Negative.wire_code() {
            NumericSign::Negative
        } else {
            NumericSign::Positive
        };

        let mut digits = [0_u16; 10];
        let mut index = 0_usize;
        for &pair in digit_words {
            digits[index] = u16::from_be_bytes(pair);
            index += 1;
        }

        formatter
            .debug_struct("PostgresNumeric")
            .field("weight", &weight)
            .field("sign", &sign)
            .field("digits", &&digits[..index])
            .finish()
    }
}

impl ToSql for PostgresNumeric {
    accepts!(NUMERIC);

    to_sql_checked!();

    fn to_sql(
        &self,
        _: &postgres_types::Type,
        out: &mut BytesMut,
    ) -> Result<postgres_types::IsNull, Box<dyn error::Error + Sync + Send>>
    where
        Self: Sized,
    {
        out.reserve(Self::MAX_WIRE_BYTES);
        let spare = out.spare_capacity_mut();

        // SAFETY: `out.reserve(Self::MAX_WIRE_BYTES)` guarantees at least `Self::MAX_WIRE_BYTES`
        // bytes of trailing spare capacity in `out`.
        let destination = unsafe { spare.get_unchecked_mut(..Self::MAX_WIRE_BYTES) };
        destination.write_copy_of_slice(&self.wire);

        let new_len = out.len() + usize::from(self.byte_len);

        // SAFETY: `from_parts` is the sole constructor and bounds `self.byte_len` to
        // `WireHeader::BYTES..=Self::MAX_WIRE_BYTES`. `write_copy_of_slice` initialized all
        // `Self::MAX_WIRE_BYTES` bytes of `destination`, and `out.reserve(Self::MAX_WIRE_BYTES)`
        // guarantees `new_len <= out.capacity()`.
        unsafe {
            out.set_len(new_len);
        }

        Ok(postgres_types::IsNull::No)
    }
}

// timestamp is in milliseconds
impl ToSql for Postgres<Timestamp> {
    accepts!(TIMESTAMPTZ);

    to_sql_checked!();

    fn to_sql(
        &self,
        _: &postgres_types::Type,
        out: &mut BytesMut,
    ) -> Result<postgres_types::IsNull, Box<dyn error::Error + Sync + Send>>
    where
        Self: Sized,
    {
        // milliseconds between the Unix epoch (1970-01-01) and the PostgreSQL epoch (2000-01-01).
        const BASE: i128 = 946_684_800_000;

        // HashQL timestamps are milliseconds since 1970-01-01; PostgreSQL stores microseconds since
        // 2000-01-01.
        let microseconds = Int::from(self.0)
            .as_int()
            .checked_sub(BASE)
            .and_then(|milliseconds| milliseconds.checked_mul(1000))
            .and_then(|microseconds| i64::try_from(microseconds).ok())
            .ok_or("timestamp exceeds PostgreSQL timestamptz range")?;

        postgres_protocol::types::timestamp_to_sql(microseconds, out);
        Ok(postgres_types::IsNull::No)
    }
}

impl ToSql for Postgres<TemporalInterval> {
    accepts!(TSTZ_RANGE);

    to_sql_checked!();

    fn to_sql(
        &self,
        _: &postgres_types::Type,
        out: &mut BytesMut,
    ) -> Result<postgres_types::IsNull, Box<dyn error::Error + Sync + Send>>
    where
        Self: Sized,
    {
        fn bound_to_sql(
            bound: Bound<Timestamp>,
            buf: &mut BytesMut,
        ) -> Result<RangeBound<postgres_protocol::IsNull>, Box<dyn error::Error + Sync + Send>>
        {
            Ok(match bound {
                Bound::Unbounded => RangeBound::Unbounded,
                Bound::Included(timestamp) => {
                    Postgres(timestamp).to_sql(&postgres_types::Type::TIMESTAMPTZ, buf)?;
                    RangeBound::Inclusive(postgres_protocol::IsNull::No)
                }
                Bound::Excluded(timestamp) => {
                    Postgres(timestamp).to_sql(&postgres_types::Type::TIMESTAMPTZ, buf)?;
                    RangeBound::Exclusive(postgres_protocol::IsNull::No)
                }
            })
        }

        postgres_protocol::types::range_to_sql(
            |buf| bound_to_sql(self.0.start, buf),
            |buf| bound_to_sql(self.0.end, buf),
            out,
        )?;

        Ok(postgres_types::IsNull::No)
    }
}

impl ToSql for Postgres<Symbol<'_>> {
    to_sql_checked!();

    fn to_sql(
        &self,
        ty: &postgres_types::Type,
        out: &mut BytesMut,
    ) -> Result<postgres_types::IsNull, Box<dyn error::Error + Sync + Send>>
    where
        Self: Sized,
    {
        self.0.as_str().to_sql(ty, out)
    }

    fn accepts(ty: &postgres_types::Type) -> bool
    where
        Self: Sized,
    {
        <&str>::accepts(ty)
    }
}

impl<A: Allocator> Serialize for Serde<&Value<'_, A>> {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        match &self.0 {
            Value::Unit => serializer.serialize_unit(),
            Value::Integer(int) => {
                if let Some(bool) = int.as_bool() {
                    serializer.serialize_bool(bool)
                } else {
                    serializer.serialize_i128(int.as_int())
                }
            }
            Value::Number(num) => {
                let float = num.as_f64();
                if !float.is_finite() {
                    return Err(serde::ser::Error::custom(
                        "non-finite floating-point value cannot be serialized to JSON",
                    ));
                }

                serializer.serialize_f64(float)
            }
            Value::String(str) => serializer.serialize_str(str.as_str()),
            Value::Pointer(_) => Err(serde::ser::Error::custom("pointer value not supported")),
            Value::Opaque(opaque) => Self(opaque.value()).serialize(serializer),
            Value::Struct(r#struct) => {
                let mut inner = serializer.serialize_map(Some(r#struct.len()))?;

                for (field, value) in r#struct.fields().iter().zip(r#struct.values()) {
                    inner.serialize_entry(&field.as_str(), &Self(value))?;
                }

                inner.end()
            }
            Value::Tuple(tuple) => {
                let mut inner = serializer.serialize_seq(Some(tuple.len().get()))?;

                for value in tuple.values() {
                    inner.serialize_element(&Self(value))?;
                }

                inner.end()
            }
            Value::List(list) => {
                let mut inner = serializer.serialize_seq(Some(list.len()))?;

                for value in list.iter() {
                    inner.serialize_element(&Self(value))?;
                }

                inner.end()
            }
            Value::Dict(dict) => {
                let mut inner = serializer.serialize_map(Some(dict.len()))?;

                for (key, value) in dict.iter() {
                    inner.serialize_entry(&Self(key), &Self(value))?;
                }

                inner.end()
            }
        }
    }
}

/// Serializes a runtime [`Value`] as a PostgreSQL `jsonb` parameter.
///
/// # Errors
///
/// Returns [`BridgeError::ValueSerialization`] if the value contains an unsupported shape (such as
/// a pointer value) or a non-finite floating-point number.
///
/// [`Value`]: hashql_mir::interpret::value::Value
pub(crate) fn serialize_value<'heap, V: Allocator>(
    value: &Value<'heap, V>,
) -> Result<Json<Box<RawValue>>, BridgeError<'heap>> {
    let string = serde_json::to_string(&Serde(value))
        .map_err(|source| BridgeError::ValueSerialization { source })?;

    RawValue::from_string(string)
        .map_err(|source| BridgeError::ValueSerialization { source })
        .map(Json)
}

/// Encodes a [`ParameterValue`] into a boxed [`ToSql`] wire parameter.
///
/// Maps each classified parameter variant to a PostgreSQL wire value matching its SQL type.
///
/// # Errors
///
/// Returns a [`RuntimeError`] if environment lookup fails or value serialization fails.
///
/// [`ToSql`]: postgres_types::ToSql
pub(crate) fn encode_parameter_in<'ctx, 'heap, V, A: Allocator>(
    parameter: &ParameterValue<'heap>,
    inputs: &'ctx Inputs<'heap, impl Allocator>,
    temporal_axes: &TemporalAxesInterval,
    env: impl FnOnce(
        Local,
        FieldIndex,
    ) -> Result<&'ctx Value<'heap, V>, RuntimeError<'heap, BridgeError<'heap>, V>>,
    alloc: A,
) -> Result<Box<dyn ToSql + Sync + 'heap, A>, RuntimeError<'heap, BridgeError<'heap>, V>>
where
    V: Allocator + 'ctx,
{
    match parameter.classify() {
        ClassifiedParameter::Input(symbol) => {
            let value = inputs
                .get(symbol)
                .map(|value| serialize_value(value).map_err(RuntimeError::Suspension))
                .transpose()?;

            Ok(Box::new_in(value, alloc))
        }
        // `Primitive::Null` is the JSON `null` value (`'null'::jsonb`), whereas a missing input
        // encodes above as SQL `null`.
        ClassifiedParameter::JsonNull => Ok(Box::new_in(Json(()), alloc)),
        ClassifiedParameter::Env(local, field_index) => {
            let value = env(local, field_index)?;
            let serialized = serialize_value(value).map_err(RuntimeError::Suspension)?;

            Ok(Box::new_in(serialized, alloc))
        }
        ClassifiedParameter::String(symbol) => Ok(Box::new_in(Postgres(symbol), alloc)),
        ClassifiedParameter::Integer(integer) => Ok(Box::new_in(integer, alloc)),
        ClassifiedParameter::Boolean(boolean) => Ok(Box::new_in(boolean, alloc)),
        ClassifiedParameter::Number(integer) => {
            Ok(Box::new_in(PostgresNumeric::from_i128(integer), alloc))
        }
        ClassifiedParameter::Float(float) => Ok(Box::new_in(float, alloc)),
        ClassifiedParameter::TemporalAxis(TemporalAxis::Decision) => Ok(Box::new_in(
            Postgres(temporal_axes.decision_time.clone()),
            alloc,
        )),
        ClassifiedParameter::TemporalAxis(TemporalAxis::Transaction) => Ok(Box::new_in(
            Postgres(temporal_axes.transaction_time.clone()),
            alloc,
        )),
    }
}
