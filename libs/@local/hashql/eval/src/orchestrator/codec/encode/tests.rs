use alloc::{alloc::Global, rc::Rc};
use core::{assert_matches, ops::Bound};

use bytes::BytesMut;
use hash_graph_postgres_store::store::postgres::query::PostgresType;
use hashql_core::{
    heap::{Heap, SymbolAllocator as _},
    id::Id as _,
    symbol::Symbol,
    value::{Float, Integer, Primitive},
};
use hashql_mir::{
    body::{local::Local, place::FieldIndex},
    intern::Interner,
    interpret::{
        Inputs,
        suspension::{TemporalAxesInterval, TemporalInterval, Timestamp},
        value::{self, Value},
    },
};
use postgres_types::{IsNull, ToSql as _, Type};

use super::{Postgres, PostgresNumeric, Serde, encode_parameter, serialize_value};
use crate::postgres::{ParameterValue, TemporalAxis};

fn to_json_string(value: &Value<'_, Global>) -> String {
    serde_json::to_string(&Serde(value)).expect("should succeed")
}

#[test]
fn serialize_boolean_true() {
    let value = Value::<Global>::Integer(value::Int::from(true));
    assert_eq!(to_json_string(&value), "true");
}

#[test]
fn serialize_boolean_false() {
    let value = Value::<Global>::Integer(value::Int::from(false));
    assert_eq!(to_json_string(&value), "false");
}

#[test]
fn serialize_integer() {
    let value = Value::<Global>::Integer(value::Int::from(42_i128));
    assert_eq!(to_json_string(&value), "42");
}

#[test]
fn serialize_integer_one_not_as_bool() {
    // Int::from(1_i32) has size=128, not size=1.
    // Must serialize as numeric 1, not as boolean true.
    let value = Value::<Global>::Integer(value::Int::from(1_i32));
    assert_eq!(to_json_string(&value), "1");
}

#[test]
fn serialize_integer_zero_not_as_bool() {
    // Int::from(0_i32) has size=128, not size=1.
    // Must serialize as numeric 0, not as boolean false.
    let value = Value::<Global>::Integer(value::Int::from(0_i32));
    assert_eq!(to_json_string(&value), "0");
}

#[test]
fn serialize_number() {
    let value = Value::<Global>::Number(value::Num::from(2.72));
    assert_eq!(to_json_string(&value), "2.72");
}

#[test]
fn serialize_string() {
    let value = Value::<Global>::String(value::Str::from(Rc::<str>::from("hello")));
    assert_eq!(to_json_string(&value), "\"hello\"");
}

#[test]
fn serialize_unit() {
    let value = Value::<Global>::Unit;
    assert_eq!(to_json_string(&value), "null");
}

#[test]
fn serialize_opaque_unwraps() {
    let inner = Value::<Global>::Integer(value::Int::from(42_i128));
    let value = Value::Opaque(value::Opaque::new(
        hashql_core::symbol::sym::path::graph::types::knowledge::entity::Entity,
        Rc::new(inner),
    ));
    assert_eq!(to_json_string(&value), "42");
}

#[test]
fn serialize_tuple_as_array() {
    let tuple = value::Tuple::new(alloc::vec![
        Value::<Global>::Integer(value::Int::from(1_i128)),
        Value::Integer(value::Int::from(2_i128)),
    ])
    .expect("should succeed");

    let value = Value::Tuple(tuple);
    assert_eq!(to_json_string(&value), "[1,2]");
}

#[test]
fn serialize_list() {
    let mut list = value::List::<Global>::new();
    list.push_back(Value::Integer(value::Int::from(1_i128)));
    list.push_back(Value::Integer(value::Int::from(2_i128)));

    let value = Value::List(list);
    assert_eq!(to_json_string(&value), "[1,2]");
}

#[test]
fn serialize_struct_as_map() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);

    let fields = interner
        .symbols
        .intern_slice(&[heap.alloc_symbol("name"), heap.alloc_symbol("value")]);

    let values = alloc::vec![
        Value::<Global>::String(value::Str::from(Rc::<str>::from("Alice"))),
        Value::Integer(value::Int::from(42_i128)),
    ];

    let struct_value = value::Struct::new(fields, values).expect("should succeed");
    let value = Value::Struct(struct_value);
    let json = to_json_string(&value);

    let parsed: serde_json::Value = serde_json::from_str(&json).expect("should succeed");
    let object = parsed.as_object().expect("should be an object");
    assert_eq!(object.len(), 2);
    assert_eq!(parsed["name"], "Alice");
    assert_eq!(parsed["value"], 42);
}

#[test]
fn serialize_pointer_fails() {
    let value = Value::<Global>::Pointer(value::Ptr::new(hashql_mir::def::DefId::new(0)));
    let result = serde_json::to_string(&Serde(&value));
    assert!(result.is_err(), "pointer values should not be serializable");
}

#[test]
fn serialize_value_produces_raw_json() {
    let value = Value::<Global>::Integer(value::Int::from(42_i128));
    let result = serialize_value(&value).expect("should succeed");
    assert_eq!(result.as_str(), "42");

    let mut jsonb = BytesMut::new();
    let is_null = result
        .to_sql_checked(&Type::JSONB, &mut jsonb)
        .expect("should encode as JSONB");
    assert!(matches!(is_null, IsNull::No));
    assert_eq!(jsonb.as_ref(), b"\x0142");

    let mut json = BytesMut::new();
    let is_null = result
        .to_sql_checked(&Type::JSON, &mut json)
        .expect("should encode as JSON");
    assert!(matches!(is_null, IsNull::No));
    assert_eq!(json.as_ref(), b"42");

    let mut rejected = BytesMut::new();
    assert!(result.to_sql_checked(&Type::TEXT, &mut rejected).is_err());
}

#[test]
fn timestamp_to_sql_known_epoch() {
    let mut buffer = BytesMut::new();

    // 2000-01-01T00:00:00Z in milliseconds since Unix epoch = 946684800000
    let timestamp = Timestamp::from(value::Int::from(946_684_800_000_i128));
    Postgres(timestamp)
        .to_sql(&postgres_types::Type::TIMESTAMPTZ, &mut buffer)
        .expect("should succeed");

    // Should encode as 0 microseconds since the postgres epoch (2000-01-01)
    assert_eq!(buffer.len(), 8);
    #[expect(
        clippy::big_endian_bytes,
        reason = "postgres wire format is big-endian"
    )]
    let encoded = i64::from_be_bytes(buffer[..8].try_into().expect("should succeed"));
    assert_eq!(encoded, 0);
}

#[test]
fn timestamp_to_sql_one_second_after_epoch() {
    let mut buffer = BytesMut::new();

    // 2000-01-01T00:00:01Z = 946684801000 ms since Unix epoch
    let timestamp = Timestamp::from(value::Int::from(946_684_801_000_i128));
    Postgres(timestamp)
        .to_sql(&postgres_types::Type::TIMESTAMPTZ, &mut buffer)
        .expect("should succeed");

    #[expect(
        clippy::big_endian_bytes,
        reason = "postgres wire format is big-endian"
    )]
    let encoded = i64::from_be_bytes(buffer[..8].try_into().expect("should succeed"));
    // 1 second = 1_000_000 microseconds
    assert_eq!(encoded, 1_000_000);
}

#[test]
fn temporal_interval_point_encodes() {
    let mut buffer = BytesMut::new();

    let timestamp = Timestamp::from(value::Int::from(946_684_800_000_i128));
    let interval = TemporalInterval {
        start: Bound::Included(timestamp),
        end: Bound::Included(timestamp),
    };

    Postgres(interval)
        .to_sql(&postgres_types::Type::TSTZ_RANGE, &mut buffer)
        .expect("should succeed");

    // Range wire format: 1 byte flags + lower bound (4 byte len + 8 byte data) +
    // upper bound (4 byte len + 8 byte data) = 25 bytes for two inclusive timestamps
    assert_eq!(buffer.len(), 25);

    // Flags byte: bit 1 (has lower) | bit 2 (has upper) | bit 2 (lower inclusive) |
    // bit 3 (upper inclusive) = 0x06 for [inclusive, inclusive]
    // (postgres_protocol range encoding details)
    let flags = buffer[0];
    assert_ne!(flags, 0, "flags should indicate both bounds are present");
}

#[test]
fn temporal_interval_unbounded_encodes() {
    let mut buffer = BytesMut::new();

    let interval = TemporalInterval {
        start: Bound::Unbounded,
        end: Bound::Unbounded,
    };

    Postgres(interval)
        .to_sql(&postgres_types::Type::TSTZ_RANGE, &mut buffer)
        .expect("should succeed");

    // Fully unbounded range: only 1 byte for flags
    assert_eq!(buffer.len(), 1);
}

#[test]
fn timestamp_to_sql_bounds() {
    const BASE: i128 = 946_684_800_000;
    // PostgreSQL's `MIN_TIMESTAMP` and its exclusive `END_TIMESTAMP`, in milliseconds since
    // 2000-01-01.
    const MIN_MS: i128 = -211_813_488_000_000;
    const END_MS: i128 = 9_223_371_331_200_000;

    for (milliseconds, expected_microseconds) in [
        (BASE + MIN_MS, -211_813_488_000_000_000_i64),
        (BASE + END_MS - 1, 9_223_371_331_199_999_000_i64),
    ] {
        let mut buffer = BytesMut::new();
        let timestamp = Timestamp::from(value::Int::from(milliseconds));
        Postgres(timestamp)
            .to_sql(&Type::TIMESTAMPTZ, &mut buffer)
            .expect("accepted endpoint should encode");
        #[expect(
            clippy::big_endian_bytes,
            reason = "PostgreSQL binary timestamptz wire format is big-endian"
        )]
        let encoded = i64::from_be_bytes(buffer[..8].try_into().expect("should write 8 bytes"));
        assert_eq!(encoded, expected_microseconds);
    }

    let out_of_range = [i128::MIN, i128::MAX, BASE + MIN_MS - 1, BASE + END_MS];
    for boundary in out_of_range {
        let mut buffer = BytesMut::new();
        let timestamp = Timestamp::from(value::Int::from(boundary));
        assert_matches!(
            Postgres(timestamp)
                .to_sql(&Type::TIMESTAMPTZ, &mut buffer)
                .err(),
            Some(_)
        );
    }
}

#[test]
fn serialize_non_finite_fails() {
    for float in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        let number = Value::<Global>::Number(value::Num::from(float));
        assert_matches!(serde_json::to_string(&Serde(&number)), Err(_));
    }
}

#[test]
fn postgres_numeric_i128() {
    fn encode_numeric(value: i128) -> Vec<u8> {
        let mut buffer = BytesMut::new();
        let IsNull::No = PostgresNumeric::from_i128(value)
            .to_sql_checked(&Type::NUMERIC, &mut buffer)
            .expect("should encode numeric")
        else {
            panic!("numeric integer should not encode as SQL null");
        };

        buffer.to_vec()
    }

    #[expect(
        clippy::big_endian_bytes,
        reason = "PostgreSQL binary numeric wire format is big-endian"
    )]
    fn words_to_bytes(words: &[u16]) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(words.len() * 2);

        for &word in words {
            bytes.extend_from_slice(&word.to_be_bytes());
        }

        bytes
    }

    assert_eq!(encode_numeric(0), words_to_bytes(&[0, 0, 0x0000, 0]));
    assert_eq!(encode_numeric(1), words_to_bytes(&[1, 0, 0x0000, 0, 1]));
    assert_eq!(encode_numeric(-1), words_to_bytes(&[1, 0, 0x4000, 0, 1]));
    assert_eq!(encode_numeric(42), words_to_bytes(&[1, 0, 0x0000, 0, 42]));
    // strips trailing zero base-10000 group while weight stays 1.
    assert_eq!(
        encode_numeric(10_000),
        words_to_bytes(&[1, 1, 0x0000, 0, 1])
    );
    // strips multiple trailing zero base-10000 groups while keeping the full weight.
    assert_eq!(
        encode_numeric(100_000_000),
        words_to_bytes(&[1, 2, 0x0000, 0, 1])
    );
    assert_eq!(
        encode_numeric(10_i128.pow(36)),
        words_to_bytes(&[1, 9, 0x0000, 0, 1])
    );
    assert_eq!(
        encode_numeric(-10_i128.pow(36)),
        words_to_bytes(&[1, 9, 0x4000, 0, 1])
    );
    // preserves interior zero base-10000 group.
    assert_eq!(
        encode_numeric(100_000_001),
        words_to_bytes(&[3, 2, 0x0000, 0, 1, 0, 1])
    );
    assert_eq!(
        encode_numeric(-123_456_789),
        words_to_bytes(&[3, 2, 0x4000, 0, 1, 2345, 6789])
    );
    // `i64::MAX + 1` = 922_3372_0368_5477_5808.
    assert_eq!(
        encode_numeric(i128::from(i64::MAX) + 1),
        words_to_bytes(&[5, 4, 0x0000, 0, 922, 3372, 368, 5477, 5808])
    );
    // `i64::MIN - 1` = -922_3372_0368_5477_5809.
    assert_eq!(
        encode_numeric(i128::from(i64::MIN) - 1),
        words_to_bytes(&[5, 4, 0x4000, 0, 922, 3372, 368, 5477, 5809])
    );
    // `i128::MAX` = 170_1411_8346_0469_2317_3168_7303_7158_8410_5727.
    assert_eq!(
        encode_numeric(i128::MAX),
        words_to_bytes(&[
            10, 9, 0x0000, 0, 170, 1411, 8346, 469, 2317, 3168, 7303, 7158, 8410, 5727
        ])
    );
    // `i128::MIN` = -170_1411_8346_0469_2317_3168_7303_7158_8410_5728.
    assert_eq!(
        encode_numeric(i128::MIN),
        words_to_bytes(&[
            10, 9, 0x4000, 0, 170, 1411, 8346, 469, 2317, 3168, 7303, 7158, 8410, 5728
        ])
    );

    let mut buffer = BytesMut::new();
    assert_matches!(
        PostgresNumeric::from_i128(1)
            .to_sql_checked(&Type::INT8, &mut buffer)
            .err(),
        Some(_)
    );
}

#[test]
fn postgres_numeric_tier_boundaries() {
    #[expect(
        clippy::big_endian_bytes,
        reason = "PostgreSQL binary numeric wire format is big-endian"
    )]
    #[expect(
        clippy::integer_division_remainder_used,
        reason = "reference encoder decomposes values into base-10000 digits"
    )]
    fn reference_encode(value: i128) -> Vec<u8> {
        if value == 0 {
            return vec![0; 8];
        }
        let sign: u16 = if value < 0 { 0x4000 } else { 0x0000 };
        let mut magnitude = value.unsigned_abs();
        let mut digits = Vec::new();
        while magnitude > 0 {
            digits.push(u16::try_from(magnitude % 10_000).expect("digit should fit in u16"));
            magnitude /= 10_000;
        }
        digits.reverse();
        let weight = u16::try_from(digits.len() - 1).expect("weight should fit in u16");
        while digits.last() == Some(&0) {
            digits.pop();
        }
        let ndigits = u16::try_from(digits.len()).expect("ndigits should fit in u16");
        let mut bytes = Vec::with_capacity(8 + digits.len() * 2);
        for word in [ndigits, weight, sign, 0] {
            bytes.extend_from_slice(&word.to_be_bytes());
        }
        for digit in digits {
            bytes.extend_from_slice(&digit.to_be_bytes());
        }
        bytes
    }

    let ten_pow_16 = 10_000_000_000_000_000_i128;
    let ten_pow_20 = 100_000_000_000_000_000_000_i128;
    let max_u64 = i128::from(u64::MAX);
    let mut cases = vec![
        9_999,
        -9_999,
        99_999_999,
        -99_999_999,
        100_000_000,
        -100_000_000,
        ten_pow_16 - 1,
        -(ten_pow_16 - 1),
        ten_pow_16,
        -ten_pow_16,
        ten_pow_16 + 1,
        -(ten_pow_16 + 1),
        max_u64,
        -max_u64,
        max_u64 + 1,
        -(max_u64 + 1),
        ten_pow_20 - 1,
        -(ten_pow_20 - 1),
        ten_pow_20,
        -ten_pow_20,
        ten_pow_20 + 1,
        -(ten_pow_20 + 1),
        1_701_411_834_604_692_317_i128 * ten_pow_20,
        -(1_701_411_834_604_692_317_i128 * ten_pow_20),
        1_701_411_834_604_692_317_i128 * ten_pow_20 - 1,
        10_i128.pow(36) + 1,
        10_i128.pow(36) + 10_000,
    ];
    for exponent in 0..=9_u32 {
        let power = 10_000_i128.pow(exponent);
        cases.push(power);
        cases.push(-power);
    }

    for value in cases {
        let mut buffer = BytesMut::new();
        let IsNull::No = PostgresNumeric::from_i128(value)
            .to_sql_checked(&Type::NUMERIC, &mut buffer)
            .expect("should encode numeric")
        else {
            panic!("numeric integer should not encode as SQL null");
        };
        assert_eq!(
            buffer.as_ref(),
            reference_encode(value).as_slice(),
            "encoded wire bytes should match reference for {value}"
        );
    }
}

#[test]
fn postgres_numeric_preserves_prefix_and_const_debug() {
    const NEGATIVE: PostgresNumeric = PostgresNumeric::from_i128(-123_456_789);

    let mut buffer = BytesMut::from(&b"prefix"[..]);
    let IsNull::No = NEGATIVE
        .to_sql_checked(&Type::NUMERIC, &mut buffer)
        .expect("should append numeric after prefix")
    else {
        panic!("numeric integer should not encode as SQL null");
    };
    assert_eq!(
        &buffer[..6],
        b"prefix",
        "existing buffer prefix should remain intact"
    );
    assert_eq!(
        buffer.len(),
        6 + 14,
        "buffer length should increase by exact wire byte length"
    );

    let debug_text = format!("{NEGATIVE:?}");
    assert!(
        debug_text.contains("weight: 2")
            && debug_text.contains("Negative")
            && debug_text.contains("[1, 2345, 6789]"),
        "Debug formatting should decode wire fields cleanly: {debug_text}"
    );
}

fn postgres_type_oid(sql_type: &PostgresType) -> Type {
    match sql_type {
        PostgresType::JsonB => Type::JSONB,
        PostgresType::Text => Type::TEXT,
        PostgresType::Int8 => Type::INT8,
        PostgresType::Bool => Type::BOOL,
        PostgresType::Numeric => Type::NUMERIC,
        PostgresType::Float8 => Type::FLOAT8,
        PostgresType::TstzRange => Type::TSTZ_RANGE,
        PostgresType::Array(_)
        | PostgresType::Int4
        | PostgresType::Uuid
        | PostgresType::TimestampTz
        | PostgresType::JsonPath
        | PostgresType::Vector { .. }
        | PostgresType::Bit { .. }
        | PostgresType::EntityEdgeKind
        | PostgresType::EdgeDirection
        | PostgresType::PrincipalType
        | PostgresType::PolicyEffect
        | PostgresType::Continuation => {
            panic!("unexpected parameter PostgresType: {sql_type:?}")
        }
    }
}

#[track_caller]
fn assert_encoded_parameter<'heap>(
    parameter: ParameterValue<'heap>,
    is_null: &IsNull,
    buffer: &[u8],
    present_null: Symbol<'heap>,
    missing: Symbol<'heap>,
) {
    match parameter {
        ParameterValue::Input(symbol) if symbol == missing => {
            let IsNull::Yes = is_null else {
                panic!("missing input should encode as SQL null");
            };
        }
        ParameterValue::Primitive(Primitive::Null) => {
            let IsNull::No = is_null else {
                panic!("Primitive::Null should encode as JSON null");
            };
            assert_eq!(buffer, b"\x01null");
        }
        ParameterValue::Input(symbol) if symbol == present_null => {
            let IsNull::No = is_null else {
                panic!("present Unit input should encode as JSON null");
            };
            assert_eq!(buffer, b"\x01null");
        }
        ParameterValue::Int(int) if let Some(boolean) = int.as_bool() => {
            let IsNull::No = is_null else {
                panic!("boolean Int should not encode as SQL null");
            };
            assert_eq!(buffer, &[u8::from(boolean)]);
        }
        ParameterValue::Input(_)
        | ParameterValue::Int(_)
        | ParameterValue::Primitive(_)
        | ParameterValue::Symbol(_)
        | ParameterValue::Env(_, _)
        | ParameterValue::TemporalAxis(_) => {
            let IsNull::No = is_null else {
                panic!("non-null parameter {parameter} should not encode as SQL null");
            };
        }
    }
}

#[test]
fn encode_parameter_oid_alignment() {
    let heap = Heap::new();
    let present_null = heap.alloc_symbol("present_null");
    let missing = heap.alloc_symbol("missing");
    let mut inputs = Inputs::new_in(Global);
    inputs.insert(present_null, Value::Unit);

    let axes = TemporalAxesInterval {
        transaction_time: TemporalInterval {
            start: Bound::Unbounded,
            end: Bound::Unbounded,
        },
        decision_time: TemporalInterval {
            start: Bound::Unbounded,
            end: Bound::Unbounded,
        },
    };

    let env_value = Value::<Global>::Integer(value::Int::from(7_i128));
    let cases = [
        ParameterValue::Int(value::Int::TRUE),
        ParameterValue::Int(value::Int::FALSE),
        ParameterValue::Int(value::Int::from(42_i128)),
        ParameterValue::Int(value::Int::from(i128::from(i64::MAX) + 1)),
        ParameterValue::Int(value::Int::from(i128::MIN)),
        ParameterValue::Primitive(Primitive::Null),
        ParameterValue::Primitive(Primitive::Boolean(true)),
        ParameterValue::Primitive(Primitive::Float(Float::new_unchecked(
            heap.alloc_symbol("3.14"),
        ))),
        ParameterValue::Primitive(Primitive::Float(Float::new_unchecked(
            heap.alloc_symbol("1e999"),
        ))),
        ParameterValue::Primitive(Primitive::Integer(Integer::new_unchecked(
            heap.alloc_symbol("99"),
        ))),
        ParameterValue::Primitive(Primitive::Integer(Integer::new_unchecked(
            heap.alloc_symbol("18446744073709551615"),
        ))),
        ParameterValue::Primitive(Primitive::Integer(Integer::new_unchecked(
            heap.alloc_symbol("999999999999999999999999999999999999999999"),
        ))),
        ParameterValue::Primitive(Primitive::String(hashql_core::value::String::new(
            heap.alloc_symbol("hello"),
        ))),
        ParameterValue::Symbol(heap.alloc_symbol("key")),
        ParameterValue::Input(present_null),
        ParameterValue::Input(missing),
        ParameterValue::Env(Local::MIN, FieldIndex::new(0)),
        ParameterValue::TemporalAxis(TemporalAxis::Transaction),
        ParameterValue::TemporalAxis(TemporalAxis::Decision),
    ];

    for parameter in cases {
        let expected_type = postgres_type_oid(&PostgresType::from(parameter.kind()));
        let encoded = encode_parameter(&parameter, &inputs, &axes, |_local, _field| Ok(&env_value))
            .expect("should encode parameter");

        let mut buffer = BytesMut::new();
        let is_null = encoded
            .as_to_sql()
            .to_sql_checked(&expected_type, &mut buffer)
            .unwrap_or_else(|error| {
                panic!("OID mismatch for {parameter} against {expected_type}: {error}")
            });

        assert_encoded_parameter(parameter, &is_null, &buffer, present_null, missing);
    }
}
