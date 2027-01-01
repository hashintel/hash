#![expect(clippy::empty_enums, reason = "zerocopy uses them in the derive")]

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
use zerocopy::{BE, I16, IntoBytes as _, U16, U32, U64, U128};

use super::{Postgres, Serde};
use crate::{
    orchestrator::error::BridgeError,
    postgres::{ParameterValue, TemporalAxis, parameters::ClassifiedParameter},
};

#[cfg(test)]
mod tests;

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

/// Two base-10000 digits packed most-significant-first into big-endian 16-bit lanes.
#[derive(
    Copy, Clone, zerocopy::FromBytes, zerocopy::IntoBytes, zerocopy::Immutable, zerocopy::Unaligned,
)]
#[repr(transparent)]
struct DigitPair([U16<BE>; 2]);

impl DigitPair {
    const DIGITS: u32 = 2;
    const ZERO: Self = Self([U16::ZERO; 2]);

    #[inline]
    const fn new([first, second]: [u16; 2]) -> Self {
        let packed = (u32::from(first) << u16::BITS) | u32::from(second);
        Self(zerocopy::transmute!(U32::<BE>::new(packed)))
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
    const fn as_u32(&self) -> &U32<BE> {
        zerocopy::transmute_ref!(&self.0)
    }

    #[inline]
    const fn is_zero(self) -> bool {
        self.as_u32().get() == 0
    }

    #[inline]
    const fn trailing_zero_digits(self) -> u32 {
        self.as_u32().get().trailing_zeros() >> DIGIT_BITS_SHIFT
    }
}

/// Four base-10000 digits packed most-significant-first into big-endian 16-bit lanes.
#[derive(
    Copy, Clone, zerocopy::FromBytes, zerocopy::IntoBytes, zerocopy::Immutable, zerocopy::Unaligned,
)]
#[repr(transparent)]
struct DigitQuad([U16<BE>; 4]);

impl DigitQuad {
    #[inline]
    const fn new([digit0, digit1, digit2, digit3]: [u16; 4]) -> Self {
        let high = (u32::from(digit0) << u16::BITS) | u32::from(digit1);
        let low = (u32::from(digit2) << u16::BITS) | u32::from(digit3);

        let packed = (u64::from(high) << u32::BITS) | u64::from(low);
        Self(zerocopy::transmute!(U64::<BE>::new(packed)))
    }

    #[inline]
    const fn as_u64(&self) -> &U64<BE> {
        zerocopy::transmute_ref!(&self.0)
    }

    #[inline]
    const fn leading_zero_digits(self) -> u32 {
        self.as_u64().get().leading_zeros() >> DIGIT_BITS_SHIFT
    }

    #[inline]
    const fn trailing_zero_digits(self) -> u32 {
        self.as_u64().get().trailing_zeros() >> DIGIT_BITS_SHIFT
    }

    #[inline]
    const fn shift_left_digits(self, count: u32) -> Self {
        let shifted = self.as_u64().get() << (count * u16::BITS);
        Self(zerocopy::transmute!(U64::<BE>::new(shifted)))
    }
}

/// Eight base-10000 digits packed most-significant-first into big-endian 16-bit lanes.
#[derive(
    Copy, Clone, zerocopy::FromBytes, zerocopy::IntoBytes, zerocopy::Immutable, zerocopy::Unaligned,
)]
#[repr(transparent)]
struct DigitOctet([U16<BE>; 8]);

impl DigitOctet {
    const ZERO: Self = Self([U16::ZERO; 8]);

    #[inline]
    const fn new(high: DigitQuad, low: DigitQuad) -> Self {
        let packed =
            (u128::from(high.as_u64().get()) << u64::BITS) | u128::from(low.as_u64().get());

        Self(zerocopy::transmute!(U128::<BE>::new(packed)))
    }

    #[inline]
    const fn as_u128(&self) -> &U128<BE> {
        zerocopy::transmute_ref!(&self.0)
    }

    #[inline]
    const fn leading_zero_digits(self) -> u32 {
        self.as_u128().get().leading_zeros() >> DIGIT_BITS_SHIFT
    }

    #[inline]
    const fn trailing_zero_digits(self) -> u32 {
        self.as_u128().get().trailing_zeros() >> DIGIT_BITS_SHIFT
    }

    /// Left-shifts a 10-digit `(self, tail)` window by `count` digits (`0..=5`).
    #[expect(
        clippy::cast_possible_truncation,
        reason = "truncation intentionally retains the lower two 16-bit digit lanes"
    )]
    #[inline]
    const fn align_with_tail(self, tail: DigitPair, count: u32) -> (Self, DigitPair) {
        let bit_shift = count * u16::BITS;
        let tail_shifted = u128::from(tail.as_u32().get()) << bit_shift;

        let top = (self.as_u128().get() << bit_shift) | (tail_shifted >> u32::BITS);
        let bottom = tail_shifted as u32;

        (
            Self(zerocopy::transmute!(U128::<BE>::new(top))),
            DigitPair(zerocopy::transmute!(U32::<BE>::new(bottom))),
        )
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
#[derive(
    Copy, Clone, zerocopy::FromBytes, zerocopy::IntoBytes, zerocopy::Immutable, zerocopy::Unaligned,
)]
#[repr(C)]
struct WireHeader {
    ndigits: U16<BE>,
    weight: I16<BE>,
    sign: U16<BE>,
    dscale: U16<BE>,
}

impl WireHeader {
    const BYTES: usize = size_of::<Self>();
    const ZERO: Self = Self {
        ndigits: U16::ZERO,
        weight: I16::ZERO,
        sign: U16::ZERO,
        dscale: U16::ZERO,
    };

    #[expect(
        clippy::cast_possible_truncation,
        reason = "`u128::MAX < 10_000¹⁰` bounds `ndigits` to `0..=10` and `weight` to `0..=9`"
    )]
    #[inline]
    const fn new(ndigits: u32, weight: u32, sign: NumericSign) -> Self {
        Self {
            ndigits: U16::new(ndigits as u16),
            weight: I16::new(weight as i16),
            sign: U16::new(sign.wire_code()),
            dscale: U16::ZERO,
        }
    }
}

/// Ten big-endian base-10000 digit slots (`8 + 2`) in wire order.
#[derive(
    Copy, Clone, zerocopy::FromBytes, zerocopy::IntoBytes, zerocopy::Immutable, zerocopy::Unaligned,
)]
#[repr(C)]
struct WireDigits {
    top: DigitOctet,
    tail: DigitPair,
}

impl WireDigits {
    const ZERO: Self = Self {
        top: DigitOctet::ZERO,
        tail: DigitPair::ZERO,
    };

    #[inline]
    const fn as_words(&self) -> &[U16<BE>; PostgresNumeric::MAX_DIGITS] {
        zerocopy::transmute_ref!(self)
    }
}

/// Complete 28-byte PostgreSQL binary `numeric` wire buffer for 128-bit integers.
#[derive(
    Copy, Clone, zerocopy::FromBytes, zerocopy::IntoBytes, zerocopy::Immutable, zerocopy::Unaligned,
)]
#[repr(C)]
struct WirePayload {
    header: WireHeader,
    digits: WireDigits,
}

/// Signed 128-bit integer encoded in PostgreSQL's binary `numeric` wire format.
///
/// Stores the big-endian wire payload inline (`ndigits`, `weight`, `sign`, `dscale`, followed by
/// up to 10 base-10000 digits) so [`ToSql::to_sql`] copies the used prefix of its 28-byte buffer
/// directly.
#[repr(C, align(8))]
pub(crate) struct PostgresNumeric {
    // Invariant: `WireHeader::BYTES <= usize::from(self.byte_len) <= size_of::<WirePayload>()`.
    payload: WirePayload,
    byte_len: u8,
}

impl PostgresNumeric {
    const MAX_DIGITS: usize = 10;

    #[expect(
        clippy::cast_possible_truncation,
        reason = "`byte_len` is at most `size_of::<WirePayload>()` (28), which fits in `u8`"
    )]
    #[inline]
    const fn from_parts(ndigits: u32, header: WireHeader, digits: WireDigits) -> Self {
        let byte_len = WireHeader::BYTES + (ndigits as usize) * size_of::<U16<BE>>();

        Self {
            payload: WirePayload { header, digits },
            byte_len: byte_len as u8,
        }
    }

    #[inline]
    #[must_use]
    pub(crate) const fn from_i128(value: i128) -> Self {
        if value == 0 {
            return Self::from_parts(0, WireHeader::ZERO, WireDigits::ZERO);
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

        let wire_digits = WireDigits {
            top: DigitOctet::new(first_quad, DigitQuad::new([fifth_digit, 0, 0, 0])),
            tail: DigitPair::ZERO,
        };
        Self::from_parts(ndigits, WireHeader::new(ndigits, weight, sign), wire_digits)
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

        let (top, tail) = top_octet.align_with_tail(tail_pair, leading_zeros);
        Self::from_parts(
            ndigits,
            WireHeader::new(ndigits, weight, sign),
            WireDigits { top, tail },
        )
    }
}

#[expect(
    clippy::missing_fields_in_debug,
    reason = "`byte_len` is redundant with `digits.len()` in decoded Debug output"
)]
impl fmt::Debug for PostgresNumeric {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let header = self.payload.header;
        let ndigits = usize::from(header.ndigits.get());
        let weight = header.weight.get();

        let sign = if header.sign.get() == NumericSign::Negative.wire_code() {
            NumericSign::Negative
        } else {
            NumericSign::Positive
        };

        let mut digits = [0_u16; Self::MAX_DIGITS];
        for (slot, encoded) in digits
            .iter_mut()
            .zip(&self.payload.digits.as_words()[..ndigits])
        {
            *slot = encoded.get();
        }

        formatter
            .debug_struct("PostgresNumeric")
            .field("weight", &weight)
            .field("sign", &sign)
            .field("digits", &&digits[..ndigits])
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
        out.extend_from_slice(&self.payload.as_bytes()[..usize::from(self.byte_len)]);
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
        // range of a finite `timestamptz`, in microseconds since the PostgreSQL epoch.
        // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/datatype/timestamp.h
        const MIN_TIMESTAMP: i64 = -211_813_488_000_000_000;
        const END_TIMESTAMP: i64 = 9_223_371_331_200_000_000;

        // HashQL timestamps are milliseconds since 1970-01-01; PostgreSQL stores microseconds since
        // 2000-01-01.
        let microseconds = Int::from(self.0)
            .as_int()
            .checked_sub(BASE)
            .and_then(|milliseconds| milliseconds.checked_mul(1000))
            .and_then(|microseconds| i64::try_from(microseconds).ok())
            .filter(|microseconds| (MIN_TIMESTAMP..END_TIMESTAMP).contains(microseconds))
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

/// Pre-serialized JSON text encoded directly for PostgreSQL `json` and `jsonb` parameters.
#[derive(Debug)]
pub(crate) struct RawJson(String);

impl RawJson {
    /// Borrows the serialized JSON payload.
    #[cfg(test)]
    #[must_use]
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

impl ToSql for RawJson {
    accepts!(JSON, JSONB);

    to_sql_checked!();

    fn to_sql(
        &self,
        ty: &postgres_types::Type,
        out: &mut BytesMut,
    ) -> Result<postgres_types::IsNull, Box<dyn error::Error + Sync + Send>>
    where
        Self: Sized,
    {
        if *ty == postgres_types::Type::JSONB {
            out.reserve(1 + self.0.len());
            out.extend_from_slice(&[1]);
        }

        out.extend_from_slice(self.0.as_bytes());
        Ok(postgres_types::IsNull::No)
    }
}

/// Serializes a runtime [`Value`] as a PostgreSQL `jsonb` parameter.
///
/// # Errors
///
/// Fails with [`BridgeError::ValueSerialization`] if the value contains an unsupported shape (such
/// as a pointer value) or a non-finite floating-point number.
///
/// [`Value`]: hashql_mir::interpret::value::Value
pub(crate) fn serialize_value<'heap, V: Allocator>(
    value: &Value<'heap, V>,
) -> Result<RawJson, BridgeError<'heap>> {
    serde_json::to_string(&Serde(value))
        .map(RawJson)
        .map_err(|source| BridgeError::ValueSerialization { source })
}

/// Wire-ready PostgreSQL parameter value stored inline without per-parameter boxing.
#[derive(Debug)]
pub(crate) enum EncodedParameter<'heap> {
    OptionalJson(Option<RawJson>),
    JsonNull,
    Json(RawJson),
    String(Postgres<Symbol<'heap>>),
    Integer(i64),
    Boolean(bool),
    Number(PostgresNumeric),
    Float(f64),
    TemporalInterval(Postgres<TemporalInterval>),
}

impl EncodedParameter<'_> {
    /// Borrows this parameter as a [`ToSql`] trait object for query execution.
    ///
    /// [`ToSql`]: postgres_types::ToSql
    #[must_use]
    pub(crate) const fn as_to_sql(&self) -> &(dyn ToSql + Sync) {
        const JSON_NULL: Json<()> = Json(());

        match self {
            Self::OptionalJson(value) => value,
            Self::JsonNull => &JSON_NULL,
            Self::Json(value) => value,
            Self::String(value) => value,
            Self::Integer(value) => value,
            Self::Boolean(value) => value,
            Self::Number(value) => value,
            Self::Float(value) => value,
            Self::TemporalInterval(value) => value,
        }
    }
}

/// Encodes a [`ParameterValue`] into an inline [`EncodedParameter`] for PostgreSQL.
///
/// Maps each classified parameter variant to a wire value matching its SQL type.
///
/// # Errors
///
/// Fails with a [`RuntimeError`] if environment lookup or value serialization fails.
pub(crate) fn encode_parameter<'ctx, 'heap, V>(
    parameter: &ParameterValue<'heap>,
    inputs: &'ctx Inputs<'heap, impl Allocator>,
    temporal_axes: &TemporalAxesInterval,
    env: impl FnOnce(
        Local,
        FieldIndex,
    ) -> Result<&'ctx Value<'heap, V>, RuntimeError<'heap, BridgeError<'heap>, V>>,
) -> Result<EncodedParameter<'heap>, RuntimeError<'heap, BridgeError<'heap>, V>>
where
    V: Allocator + 'ctx,
{
    match parameter.classify() {
        ClassifiedParameter::Input(symbol) => {
            let value = inputs
                .get(symbol)
                .map(|value| serialize_value(value).map_err(RuntimeError::Suspension))
                .transpose()?;

            Ok(EncodedParameter::OptionalJson(value))
        }
        // `Primitive::Null` is the JSON `null` value (`'null'::jsonb`), whereas a missing input
        // encodes above as SQL `null`.
        ClassifiedParameter::JsonNull => Ok(EncodedParameter::JsonNull),
        ClassifiedParameter::Env(local, field_index) => {
            let value = env(local, field_index)?;
            let serialized = serialize_value(value).map_err(RuntimeError::Suspension)?;

            Ok(EncodedParameter::Json(serialized))
        }
        ClassifiedParameter::String(symbol) => Ok(EncodedParameter::String(Postgres(symbol))),
        ClassifiedParameter::Integer(integer) => Ok(EncodedParameter::Integer(integer)),
        ClassifiedParameter::Boolean(boolean) => Ok(EncodedParameter::Boolean(boolean)),
        ClassifiedParameter::Number(integer) => Ok(EncodedParameter::Number(
            PostgresNumeric::from_i128(integer),
        )),
        ClassifiedParameter::Float(float) => Ok(EncodedParameter::Float(float)),
        ClassifiedParameter::TemporalAxis(TemporalAxis::Decision) => Ok(
            EncodedParameter::TemporalInterval(Postgres(temporal_axes.decision_time.clone())),
        ),
        ClassifiedParameter::TemporalAxis(TemporalAxis::Transaction) => Ok(
            EncodedParameter::TemporalInterval(Postgres(temporal_axes.transaction_time.clone())),
        ),
    }
}
