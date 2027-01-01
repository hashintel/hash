use alloc::rc::Rc;
use core::{alloc::Allocator, mem::DropGuard};

use hashql_core::{
    algorithms::co_sort,
    collections::InlineVec,
    heap::{FromIn as _, SymbolAllocator as _},
    intern::Interned,
    r#type::{
        TypeId,
        environment::Environment,
        kind::{
            Apply, Generic, IntrinsicType, OpaqueType, PrimitiveType, StructType, TupleType,
            TypeKind,
        },
    },
};
use hashql_mir::interpret::value::{self, Value};

use super::{JsonValueKind, JsonValueRef};
use crate::{
    orchestrator::{
        Indexed,
        error::{BridgeError, DecodeError},
    },
    postgres::ColumnDescriptor,
};

#[cfg(test)]
mod tests;

/// Type-directed JSON deserializer producing interpreter [`Value`]s.
///
/// Interprets each JSON value according to its HashQL type, including primitives, structs, tuples,
/// unions, lists, dicts, and opaque wrappers.
///
/// When the static type is unresolved ([`Param`], [`Infer`], or [`Unknown`]), decoding infers
/// runtime values from JSON shape. Arrays decode as lists, and objects decode as structs when every
/// key is a base URL or as dicts otherwise.
///
/// [`Value`]: hashql_mir::interpret::value::Value
/// [`Param`]: hashql_core::type::kind::TypeKind::Param
/// [`Infer`]: hashql_core::type::kind::TypeKind::Infer
/// [`Unknown`]: hashql_core::type::kind::TypeKind::Unknown
pub struct Decoder<'env, 'heap, A> {
    env: &'env Environment<'heap>,
    interner: &'env crate::intern::Interner<'heap>,

    alloc: A,
}

impl<'env, 'heap, A: Allocator> Decoder<'env, 'heap, A> {
    /// Creates a decoder that allocates runtime values with `alloc`.
    pub const fn new(
        env: &'env Environment<'heap>,
        interner: &'env crate::intern::Interner<'heap>,
        alloc: A,
    ) -> Self {
        Self {
            env,
            interner,
            alloc,
        }
    }

    /// Infers runtime values from JSON shape, using structs for objects whose keys are base URLs.
    ///
    /// # Errors
    ///
    /// Returns a [`DecodeError`] for an out-of-range number or an invalid aggregate construction.
    fn decode_unknown(&self, value: JsonValueRef<'_>) -> Result<Value<'heap, A>, DecodeError<'heap>>
    where
        A: Clone,
    {
        match value {
            JsonValueRef::Null => Ok(Value::Unit),
            JsonValueRef::Bool(value) => Ok(Value::Integer(value::Int::from(value))),
            JsonValueRef::Number(number) => {
                if let Some(value) = number.as_i128() {
                    Ok(Value::Integer(value::Int::from(value)))
                } else {
                    let value = number
                        .as_f64()
                        .ok_or(DecodeError::NumberOutOfRange { expected: None })?;

                    Ok(Value::Number(value::Num::from(value)))
                }
            }
            JsonValueRef::String(string) => {
                let value = value::Str::from(Rc::from_in(string, self.alloc.clone()));
                Ok(Value::String(value))
            }
            JsonValueRef::Array(values) => {
                // We default in the output to **lists** not tuples. Very important distinction
                let mut output = value::List::new();

                for element in values {
                    output.push_back(self.decode_unknown(element.into())?);
                }

                Ok(Value::List(output))
            }
            JsonValueRef::Object(map) => {
                if !map.keys().all(|key| {
                    // Mirrors the implementation of `BaseUrl` parse validation.
                    key.len() <= 2048
                        && key.ends_with('/')
                        && url::Url::parse(key).is_ok_and(|url| !url.cannot_be_a_base())
                }) {
                    let mut dict = value::Dict::new();

                    for (key, value) in map {
                        let key = self.decode_unknown(JsonValueRef::String(key))?;
                        let value = self.decode_unknown(value.into())?;

                        dict.insert(key, value);
                    }

                    return Ok(Value::Dict(dict));
                }

                let mut fields = Vec::with_capacity_in(map.len(), self.alloc.clone());

                let mut values = Rc::new_uninit_slice_in(map.len(), self.alloc.clone());

                // the guard drops the initialized prefix on error or unwind, before the Rc frees
                // the allocation. `written` advances only after a value has been stored.
                let mut guard = DropGuard::new(
                    // SAFETY: This fresh Rc has no other strong or weak pointers. The guard holds
                    // its only slice borrow, which ends before the Rc is accessed again.
                    (0, unsafe { Rc::get_mut_unchecked(&mut values) }),
                    |(written, values)| {
                        // SAFETY: Each slot below `written` contains one initialized Value. No slot
                        // has been moved or dropped, and the Rc still owns MaybeUninit elements.
                        // Dropping this prefix releases each initialized value exactly once.
                        unsafe {
                            values[..written].assume_init_drop();
                        }
                    },
                );

                for (key, value) in map {
                    let key = self.env.heap.alloc_symbol(key);
                    let value = self.decode_unknown(value.into())?;

                    fields.push(key);

                    let index = guard.0;
                    guard.1[index].write(value);
                    guard.0 += 1;
                }

                debug_assert_eq!(guard.0, map.len());
                DropGuard::dismiss(guard);

                // SAFETY: The loop wrote every map entry into a distinct slot. Dismissing the
                // guard preserves all initialized values and ends its borrow. The Rc can now own
                // the initialized slice, including its element destructors.
                let mut values = unsafe { values.assume_init() };
                // SAFETY: The Rc remains unshared, and the guard's borrow has ended.
                let values_mut = unsafe { Rc::get_mut_unchecked(&mut values) };

                co_sort(&mut fields, values_mut);
                let fields = self.interner.symbols.intern_slice(&fields);

                value::Struct::new(fields, values)
                    .map(Value::Struct)
                    .ok_or(DecodeError::MalformedConstruction { expected: None })
            }
        }
    }

    fn decode_primitive(
        &self,
        type_id: TypeId,
        primitive_type: PrimitiveType,
        value: JsonValueRef<'_>,
    ) -> Result<Value<'heap, A>, DecodeError<'heap>>
    where
        A: Clone,
    {
        match primitive_type {
            PrimitiveType::Number if let JsonValueRef::Number(number) = value => {
                if let Some(integer) = number.as_i128() {
                    return Ok(Value::Integer(value::Int::from(integer)));
                }

                number.as_f64().map(From::from).map(Value::Number).ok_or(
                    DecodeError::NumberOutOfRange {
                        expected: Some(type_id),
                    },
                )
            }
            PrimitiveType::Integer
                if let JsonValueRef::Number(number) = value
                    && let Some(integer) = number.as_i128() =>
            {
                Ok(Value::Integer(value::Int::from(integer)))
            }
            PrimitiveType::String if let JsonValueRef::String(string) = value => Ok(Value::String(
                value::Str::from(Rc::from_in(string, self.alloc.clone())),
            )),
            PrimitiveType::Null if value == JsonValueRef::Null => Ok(Value::Unit),
            PrimitiveType::Boolean if let JsonValueRef::Bool(boolean) = value => {
                Ok(Value::Integer(value::Int::from(boolean)))
            }
            PrimitiveType::Number
            | PrimitiveType::Integer
            | PrimitiveType::String
            | PrimitiveType::Null
            | PrimitiveType::Boolean => Err(DecodeError::type_mismatch(type_id, value)),
        }
    }

    fn decode_struct(
        &self,
        type_id: TypeId,
        StructType { fields }: &StructType<'heap>,
        value: JsonValueRef<'_>,
    ) -> Result<Value<'heap, A>, DecodeError<'heap>>
    where
        A: Clone,
    {
        const INLINE_FIELD_NAMES: usize = 16;

        let JsonValueRef::Object(object) = value else {
            return Err(DecodeError::type_mismatch(type_id, value));
        };

        if object.len() != fields.len() {
            return Err(DecodeError::StructLengthMismatch {
                expected: type_id,
                expected_length: fields.len(),
                received_length: object.len(),
            });
        }

        // do this before so that we don't allocate if we don't need to
        for field in fields.iter() {
            if !object.contains_key(field.name.as_str()) {
                return Err(DecodeError::MissingField {
                    expected: type_id,
                    field: field.name,
                });
            }
        }

        // SAFETY: This Rc is fresh and unshared. The mutable borrow ends after `write_with`
        // initializes every slot with Unit. Its closure cannot panic, permitting `assume_init` over
        // the whole slice.
        // (`UniqueRc` would be ideal here, but it doesn't have methods to alloc a slice)
        let mut values = unsafe {
            let mut values = Rc::new_uninit_slice_in(object.len(), self.alloc.clone());
            Rc::get_mut_unchecked(&mut values).write_with(|_| Value::Unit);
            values.assume_init()
        };

        // SAFETY: The Rc remains unshared. This is its only slice borrow, and the Rc is
        // not accessed again until the field replacements end.
        let values_mut = unsafe { Rc::get_mut_unchecked(&mut values) };

        // The struct is closed. The length check and per-field check above establish a bijection
        // between JSON keys and type fields. The position lookup cannot fail.
        for (name, value) in object {
            let field = fields
                .iter()
                .position(|field| field.name.as_str() == name)
                .unwrap_or_else(|| unreachable!());

            values_mut[field] = self.decode(fields[field].value, value.into())?;
        }

        // intern field names only after all fields decode so failed union probes skip interning
        let names = match fields.as_slice() {
            [] => Interned::empty(),
            fields => {
                let mut names = InlineVec::<_, { INLINE_FIELD_NAMES }, _>::with_capacity_in(
                    fields.len(),
                    self.alloc.clone(),
                );
                for &hashql_core::r#type::kind::r#struct::StructField { name, value: _ } in fields {
                    names.push(name);
                }

                self.interner.symbols.intern_slice(&names)
            }
        };

        value::Struct::new(names, values).map(Value::Struct).ok_or(
            DecodeError::MalformedConstruction {
                expected: Some(type_id),
            },
        )
    }

    fn decode_tuple(
        &self,
        type_id: TypeId,
        TupleType { fields }: &TupleType<'heap>,
        value: JsonValueRef<'_>,
    ) -> Result<Value<'heap, A>, DecodeError<'heap>>
    where
        A: Clone,
    {
        if fields.is_empty() {
            return match value {
                JsonValueRef::Null | JsonValueRef::Array([]) => Ok(Value::Unit),
                JsonValueRef::Array(array) => Err(DecodeError::TupleLengthMismatch {
                    expected: type_id,
                    expected_length: 0,
                    received_length: array.len(),
                }),
                JsonValueRef::Bool(_)
                | JsonValueRef::Number(_)
                | JsonValueRef::String(_)
                | JsonValueRef::Object(_) => Err(DecodeError::type_mismatch(type_id, value)),
            };
        }

        let JsonValueRef::Array(array) = value else {
            return Err(DecodeError::type_mismatch(type_id, value));
        };

        if array.len() != fields.len() {
            return Err(DecodeError::TupleLengthMismatch {
                expected: type_id,
                expected_length: fields.len(),
                received_length: array.len(),
            });
        }

        let mut values = Rc::new_uninit_slice_in(array.len(), self.alloc.clone());
        let mut guard = DropGuard::new(
            // SAFETY: This fresh Rc has no other strong or weak pointers. The guard holds its only
            // slice borrow, which ends before the Rc is accessed again.
            (0, unsafe { Rc::get_mut_unchecked(&mut values) }),
            |(written, values)| {
                // SAFETY: Each slot below `written` contains one initialized Value. No slot
                // has been moved or dropped, and the Rc still owns MaybeUninit elements.
                // Dropping this prefix releases each initialized value exactly once.
                unsafe {
                    values[..written].assume_init_drop();
                }
            },
        );

        for (element, &field) in array.iter().zip(*fields) {
            let value = self.decode(field, element.into())?;

            let index = guard.0;
            guard.1[index].write(value);
            guard.0 += 1;
        }

        debug_assert_eq!(guard.0, array.len());
        DropGuard::dismiss(guard);

        // SAFETY: The checked equal lengths make the zip cover every slot. Each iteration
        // initialized one slot, and dismissing the guard preserved those values while
        // ending its borrow. The Rc can now own the initialized slice and its destructors.
        let values = unsafe { values.assume_init() };
        value::Tuple::new(values)
            .map(Value::Tuple)
            .ok_or(DecodeError::MalformedConstruction {
                expected: Some(type_id),
            })
    }

    /// Deserializes a JSON value into a typed [`Value`] guided by `type_id`.
    ///
    /// Empty tuples decode from either `null` or an empty array as [`Value::Unit`]. Under `Number`,
    /// exact integers representable by [`serde_json::Number`] (`i64::MIN..=u64::MAX`) outside the
    /// exact IEEE 754 `f64` integer range (`-(1 << 53)..=(1 << 53)`) decode as [`Value::Integer`]
    /// rather than rounding.
    ///
    /// # Errors
    ///
    /// Returns a [`DecodeError`] when the JSON shape does not match `type_id` or when an
    /// unrepresentable type (intersection, closure, or never) reaches the decoder.
    ///
    /// [`Value`]: hashql_mir::interpret::value::Value
    /// [`Value::Unit`]: hashql_mir::interpret::value::Value::Unit
    /// [`Value::Integer`]: hashql_mir::interpret::value::Value::Integer
    pub fn decode(
        &self,
        type_id: TypeId,
        value: JsonValueRef<'_>,
    ) -> Result<Value<'heap, A>, DecodeError<'heap>>
    where
        A: Clone,
    {
        let r#type = self.env.r#type(type_id);

        match r#type.kind {
            &TypeKind::Opaque(OpaqueType { name, repr }) => {
                let value = self.decode(repr, value)?;

                Ok(Value::Opaque(value::Opaque::new(
                    name,
                    Rc::new_in(value, self.alloc.clone()),
                )))
            }
            &TypeKind::Primitive(primitive_type) => {
                self.decode_primitive(type_id, primitive_type, value)
            }
            TypeKind::Struct(struct_type) => self.decode_struct(type_id, struct_type, value),
            TypeKind::Tuple(tuple_type) => self.decode_tuple(type_id, tuple_type, value),

            TypeKind::Union(union_type) => {
                // Go through *each variant* and try to find the first one that matches
                for &variant in &union_type.variants {
                    if let Ok(value) = self.decode(variant, value) {
                        return Ok(value);
                    }
                }

                Err(DecodeError::NoMatchingVariant {
                    expected: type_id,
                    received: JsonValueKind::from(value),
                })
            }

            TypeKind::Intrinsic(IntrinsicType::List(list)) => {
                let JsonValueRef::Array(array) = value else {
                    return Err(DecodeError::type_mismatch(type_id, value));
                };

                let mut output = value::List::new();
                for element in array {
                    output.push_back(self.decode(list.element, element.into())?);
                }
                Ok(Value::List(output))
            }
            TypeKind::Intrinsic(IntrinsicType::Dict(dict)) => {
                let JsonValueRef::Object(object) = value else {
                    return Err(DecodeError::type_mismatch(type_id, value));
                };

                let mut output = value::Dict::new();
                for (key, value) in object {
                    output.insert(
                        self.decode(dict.key, JsonValueRef::String(key))?,
                        self.decode(dict.value, value.into())?,
                    );
                }
                Ok(Value::Dict(output))
            }

            TypeKind::Intersection(_) => Err(DecodeError::IntersectionType { type_id }),
            &TypeKind::Apply(Apply { base, .. }) | &TypeKind::Generic(Generic { base, .. }) => {
                self.decode(base, value)
            }
            TypeKind::Closure(_) => Err(DecodeError::ClosureType { type_id }),
            TypeKind::Never => Err(DecodeError::NeverType { type_id }),
            // fall back to structural JSON decoding when the static type is unresolved.
            // TODO: emit a diagnostic for unresolved types.
            TypeKind::Param(_) | TypeKind::Infer(_) | TypeKind::Unknown => {
                self.decode_unknown(value)
            }
        }
    }

    /// Deserializes a column value into the expected type.
    ///
    /// Identifies the column in the returned [`BridgeError::ValueDeserialization`] on failure.
    ///
    /// # Errors
    ///
    /// Returns [`BridgeError::ValueDeserialization`] when [`Self::decode`] rejects the value.
    pub(crate) fn try_decode(
        &self,
        r#type: TypeId,
        value: JsonValueRef<'_>,
        column: Indexed<ColumnDescriptor>,
    ) -> Result<Value<'heap, A>, BridgeError<'heap>>
    where
        A: Clone,
    {
        self.decode(r#type, value)
            .map_err(|source| BridgeError::ValueDeserialization { column, source })
    }
}
