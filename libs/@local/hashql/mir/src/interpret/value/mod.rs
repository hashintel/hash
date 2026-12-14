//! Runtime values for the MIR interpreter.
//!
//! This module defines the value representation used during interpretation of
//! MIR code. Values are the runtime counterparts to MIR constants and are
//! produced by evaluating expressions.
//!
//! # Value Types
//!
//! Values are organized into three categories:
//!
//! ## Primitives
//!
//! - [`Value::Unit`] - The unit value (also represents null)
//! - [`Value::Integer`] - Arbitrary-precision integers (also represents booleans)
//! - [`Value::Number`] - Floating-point numbers
//! - [`Value::String`] - String values
//! - [`Value::Pointer`] - Function pointers
//!
//! ## Aggregates
//!
//! - [`Value::Struct`] - Named-field structs
//! - [`Value::Tuple`] - Positional tuples
//! - [`Value::Opaque`] - Opaque/newtype wrappers
//!
//! ## Collections
//!
//! - [`Value::List`] - Ordered lists
//! - [`Value::Dict`] - Ordered dictionaries

mod dict;
mod int;
mod list;
mod num;
mod opaque;
mod ptr;
mod str;
mod r#struct;
mod tuple;

use alloc::{alloc::Global, borrow::Cow};
use core::{
    alloc::{Allocator, AllocatorClone},
    cmp,
    fmt::{self, Display},
    hint::cold_path,
};

use hashql_core::{symbol::Symbol, r#type::kind::TupleType, value::Primitive};

pub use self::{
    dict::Dict,
    int::{Int, TryFromIntegerError, TryFromPrimitiveError},
    list::List,
    num::Num,
    opaque::Opaque,
    ptr::Ptr,
    str::Str,
    r#struct::{Struct, StructBuilder},
    tuple::Tuple,
};
use super::error::{RuntimeError, TypeName};
use crate::body::{constant::Constant, place::FieldIndex};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum ValueDiscriminant {
    Unit,
    Integer,
    Number,
    String,
    List,
    Dict,
    Pointer,
    Opaque,
    Struct,
    Tuple,
}

impl ValueDiscriminant {
    #[inline]
    const fn new<A: Allocator>(value: &Value<'_, A>) -> Self {
        match value {
            Value::Unit => Self::Unit,
            Value::Integer(_) => Self::Integer,
            Value::Number(_) => Self::Number,
            Value::String(_) => Self::String,
            Value::List(_) => Self::List,
            Value::Dict(_) => Self::Dict,
            Value::Pointer(_) => Self::Pointer,
            Value::Opaque(_) => Self::Opaque,
            Value::Struct(_) => Self::Struct,
            Value::Tuple(_) => Self::Tuple,
        }
    }
}

/// A runtime value in the MIR interpreter.
///
/// Represents all possible values that can be produced during interpretation.
/// Values are immutable and use structural sharing.
#[derive(Debug)]
pub enum Value<'heap, A: Allocator = Global> {
    /// The unit value.
    Unit,
    /// An integer value (also represents booleans).
    Integer(Int),
    /// A floating-point number.
    Number(Num),
    /// A string value.
    String(Str<'heap, A>),
    /// A function pointer.
    Pointer(Ptr),

    /// An opaque/newtype wrapper.
    Opaque(Opaque<'heap, A>),
    /// A named-field struct.
    Struct(Struct<'heap, A>),
    /// A positional tuple.
    Tuple(Tuple<'heap, A>),
    /// An ordered list.
    List(List<'heap, A>),
    /// An ordered dictionary.
    Dict(Dict<'heap, A>),
}

impl<'heap, A: Allocator> Value<'heap, A> {
    const UNIT: Self = Self::Unit;

    /// Returns a displayable representation of this value's runtime type.
    ///
    /// Primitives produce their type name (`"Integer"`, `"String"`),
    /// aggregates include their structure (`"(x: Integer, y: String)"`
    /// for structs, `"(Integer, String)"` for tuples), and opaques
    /// include their wrapper name (`"UserId(Integer)"`).
    ///
    /// # Examples
    ///
    /// ```
    /// use hashql_mir::interpret::value::Value;
    /// # extern crate alloc;
    /// # use alloc::alloc::Global;
    ///
    /// assert_eq!(Value::<'_, Global>::Unit.type_name().to_string(), "()");
    /// assert_eq!(
    ///     Value::<'_, Global>::Integer(42.into())
    ///         .type_name()
    ///         .to_string(),
    ///     "Integer"
    /// );
    /// ```
    pub fn type_name(&self) -> ValueTypeName<'_, 'heap, A> {
        ValueTypeName::from(self)
    }

    const fn type_name_terse(&self) -> &'static str {
        match self {
            Value::Unit => "()",
            Value::Integer(_) => "Integer",
            Value::Number(_) => "Number",
            Value::String(_) => "String",
            Value::Pointer(_) => "Pointer",
            Value::Opaque(_) => "Opaque",
            Value::Struct(_) => "Struct",
            Value::Tuple(_) => "Tuple",
            Value::List(_) => "List",
            Value::Dict(_) => "Dict",
        }
    }

    /// Indexes into this value using another value as the index.
    ///
    /// For lists, the index must be an integer (supports negative indexing).
    /// For dicts, any value can be used as a key.
    /// Returns [`Value::Unit`] if the index is not found.
    ///
    /// # Errors
    ///
    /// Returns an error if this value is not subscriptable (not a list or dict),
    /// or if the index type is invalid for the collection type.
    ///
    /// # Examples
    ///
    /// ```
    /// # extern crate alloc;
    /// # use alloc::alloc::Global;
    /// use hashql_mir::interpret::value::{Dict, Int, List, Value};
    ///
    /// // List subscript with integer index
    /// let mut list: List<'_, Global> = List::new();
    /// list.push_back(Value::Integer(10.into()));
    /// let list_val = Value::List(list);
    ///
    /// let result = list_val.subscript::<()>(&Value::Integer(0.into())).unwrap();
    /// assert_eq!(result, &Value::Integer(10.into()));
    ///
    /// // Dict subscript with any key type
    /// let mut dict: Dict<'_, Global> = Dict::new();
    /// dict.insert(Value::Integer(1.into()), Value::Integer(100.into()));
    /// let dict_val = Value::Dict(dict);
    ///
    /// let result = dict_val.subscript::<()>(&Value::Integer(1.into())).unwrap();
    /// assert_eq!(result, &Value::Integer(100.into()));
    ///
    /// // Missing key returns Unit
    /// let result = dict_val
    ///     .subscript::<()>(&Value::Integer(99.into()))
    ///     .unwrap();
    /// assert_eq!(result, &Value::Unit);
    /// ```
    #[inline]
    pub fn subscript<'this, 'index, E>(
        &'this self,
        index: &'index Self,
    ) -> Result<&'this Self, RuntimeError<'heap, E, A>> {
        match self {
            Self::List(list) if let &Self::Integer(value) = index => {
                Ok(list.get(value).unwrap_or(&Self::UNIT))
            }
            Self::List(_) => Err(RuntimeError::InvalidIndexType {
                base: self.type_name().into(),
                index: index.type_name().into(),
            }),
            Self::Dict(dict) => Ok(dict.get(index).unwrap_or(&Self::UNIT)),
            Self::Unit
            | Self::Integer(_)
            | Self::Number(_)
            | Self::String(_)
            | Self::Pointer(_)
            | Self::Opaque(_)
            | Self::Struct(_)
            | Self::Tuple(_) => Err(RuntimeError::InvalidSubscriptType {
                base: self.type_name().into(),
            }),
        }
    }

    /// Mutably indexes into this value using another value as the index.
    ///
    /// For lists, returns an error if the index is out of bounds.
    /// For dicts, inserts [`Value::Unit`] if the key is not present.
    ///
    /// # Errors
    ///
    /// Returns an error if this value is not subscriptable, if the index type
    /// is invalid, or if a list index is out of bounds.
    pub fn subscript_mut<'this, E>(
        &'this mut self,
        index: &Self,
    ) -> Result<&'this mut Self, RuntimeError<'heap, E, A>>
    where
        A: AllocatorClone,
    {
        let terse_name = self.type_name_terse();
        match self {
            Self::List(list) if let &Self::Integer(value) = index => {
                let len = list.len();

                list.get_mut(value).ok_or(RuntimeError::OutOfRange {
                    length: len,
                    index: value,
                })
            }
            Self::List(_) => Err(RuntimeError::InvalidIndexType {
                base: TypeName::terse(terse_name),
                index: index.type_name().into(),
            }),
            Self::Dict(dict) => Ok(dict.get_mut(index)),
            Self::Unit
            | Self::Integer(_)
            | Self::Number(_)
            | Self::String(_)
            | Self::Pointer(_)
            | Self::Opaque(_)
            | Self::Struct(_)
            | Self::Tuple(_) => Err(RuntimeError::InvalidSubscriptType {
                base: TypeName::terse(terse_name),
            }),
        }
    }

    /// Projects a field from this value by index.
    ///
    /// Works on structs, tuples, and opaques (projects through the wrapper).
    ///
    /// # Errors
    ///
    /// Returns an error if this value is not projectable or the field index is invalid.
    ///
    /// # Examples
    ///
    /// ```
    /// use hashql_mir::{
    ///     body::place::FieldIndex,
    ///     interpret::value::{Tuple, Value},
    /// };
    /// # extern crate alloc;
    /// # use alloc::rc::Rc;
    ///
    /// let values: Rc<[Value]> = Rc::from(vec![Value::Integer(10.into()), Value::Integer(20.into())]);
    /// let tuple = Value::Tuple(Tuple::new(values).unwrap());
    ///
    /// let field = tuple.project::<()>(FieldIndex::new(1)).unwrap();
    /// assert_eq!(field, &Value::Integer(20.into()));
    ///
    /// // Out-of-bounds index returns an error
    /// assert!(tuple.project::<()>(FieldIndex::new(5)).is_err());
    /// ```
    #[inline]
    pub fn project<'this, E>(
        &'this self,
        index: FieldIndex,
    ) -> Result<&'this Self, RuntimeError<'heap, E, A>> {
        match self {
            Self::Opaque(opaque) => opaque.value().project(index),
            Self::Struct(r#struct) => {
                r#struct
                    .get_by_index(index)
                    .ok_or_else(|| RuntimeError::UnknownField {
                        base: self.type_name().into(),
                        field: index,
                    })
            }
            Self::Tuple(tuple) => tuple.get(index).ok_or_else(|| RuntimeError::UnknownField {
                base: self.type_name().into(),
                field: index,
            }),
            Self::Unit
            | Self::Integer(_)
            | Self::Number(_)
            | Self::String(_)
            | Self::Pointer(_)
            | Self::List(_)
            | Self::Dict(_) => Err(RuntimeError::InvalidProjectionType {
                base: self.type_name().into(),
            }),
        }
    }

    /// Mutably projects a field from this value by index.
    ///
    /// Works on structs and tuples.
    ///
    /// # Errors
    ///
    /// Returns an error if this value is not projectable or the field index is invalid.
    pub fn project_mut<'this, E>(
        &'this mut self,
        index: FieldIndex,
    ) -> Result<&'this mut Self, RuntimeError<'heap, E, A>>
    where
        A: AllocatorClone,
    {
        let terse_name = self.type_name_terse();

        match self {
            Self::Struct(r#struct) => {
                r#struct
                    .get_by_index_mut(index)
                    .ok_or_else(|| RuntimeError::UnknownField {
                        base: TypeName::terse(terse_name),
                        field: index,
                    })
            }
            Self::Tuple(tuple) => tuple
                .get_mut(index)
                .ok_or_else(|| RuntimeError::UnknownField {
                    base: TypeName::terse(terse_name),
                    field: index,
                }),
            Self::Opaque(opaque) => opaque.value_mut().project_mut(index),
            Self::Unit
            | Self::Integer(_)
            | Self::Number(_)
            | Self::String(_)
            | Self::Pointer(_)
            | Self::List(_)
            | Self::Dict(_) => Err(RuntimeError::InvalidProjectionType {
                base: self.type_name().into(),
            }),
        }
    }

    /// Projects a field from this value by name.
    ///
    /// Resolves named fields on structs and canonical decimal indices on tuples, delegating
    /// through opaque wrappers.
    ///
    /// # Errors
    ///
    /// Returns an error if this value does not support named projection or the field is not found.
    ///
    /// # Examples
    ///
    /// ```
    /// # extern crate alloc;
    /// # use alloc::alloc::Global;
    /// # use hashql_core::heap::{Heap, SymbolAllocator as _};
    /// # use hashql_mir::intern::Interner;
    /// use hashql_mir::interpret::value::{StructBuilder, Value};
    ///
    /// let heap = Heap::new();
    /// let interner = Interner::new(&heap);
    ///
    /// let mut builder = StructBuilder::<'_, Global, 1>::new();
    /// let name = heap.alloc_symbol("x");
    /// builder.push(name, Value::Integer(42.into()));
    /// let s = Value::Struct(builder.finish(&interner.symbols, Global));
    ///
    /// let field = s.project_by_name::<()>(name).unwrap();
    /// assert_eq!(field, &Value::Integer(42.into()));
    ///
    /// // Unknown field returns an error
    /// let unknown = heap.alloc_symbol("z");
    /// assert!(s.project_by_name::<()>(unknown).is_err());
    /// ```
    pub fn project_by_name<'this, E>(
        &'this self,
        index: Symbol<'heap>,
    ) -> Result<&'this Self, RuntimeError<'heap, E, A>> {
        match self {
            Value::Opaque(opaque) => opaque.value().project_by_name(index),
            Value::Struct(r#struct) => {
                r#struct
                    .get_by_name(index)
                    .ok_or_else(|| RuntimeError::UnknownFieldByName {
                        base: self.type_name().into(),
                        field: index,
                    })
            }
            Value::Tuple(tuple) => TupleType::parse_index(index.as_str())
                .and_then(|position| u32::try_from(position).ok())
                .and_then(|position| tuple.get(FieldIndex::new(position)))
                .ok_or_else(|| RuntimeError::UnknownFieldByName {
                    base: self.type_name().into(),
                    field: index,
                }),
            Value::Unit
            | Value::Integer(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Pointer(_)
            | Value::List(_)
            | Value::Dict(_) => Err(RuntimeError::InvalidProjectionByNameType {
                base: self.type_name().into(),
            }),
        }
    }

    /// Mutably projects a field from this value by name.
    ///
    /// Resolves named fields on structs and canonical decimal indices on tuples, delegating
    /// through opaque wrappers.
    ///
    /// # Errors
    ///
    /// Returns an error if this value does not support named projection or the field is not found.
    pub fn project_by_name_mut<'this, E>(
        &'this mut self,
        index: Symbol<'heap>,
    ) -> Result<&'this mut Self, RuntimeError<'heap, E, A>>
    where
        A: AllocatorClone,
    {
        let terse_name = self.type_name_terse();
        match self {
            Value::Opaque(opaque) => opaque.value_mut().project_by_name_mut(index),
            Value::Struct(r#struct) => {
                if let Some(value) = r#struct.get_by_name_mut(index) {
                    return Ok(value);
                }

                Err(RuntimeError::UnknownFieldByName {
                    base: TypeName::terse(terse_name),
                    field: index,
                })
            }
            Value::Tuple(tuple) => TupleType::parse_index(index.as_str())
                .and_then(|position| u32::try_from(position).ok())
                .and_then(|position| tuple.get_mut(FieldIndex::new(position)))
                .ok_or_else(|| RuntimeError::UnknownFieldByName {
                    base: TypeName::terse(terse_name),
                    field: index,
                }),
            Value::Unit
            | Value::Integer(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Pointer(_)
            | Value::List(_)
            | Value::Dict(_) => Err(RuntimeError::InvalidProjectionByNameType {
                base: self.type_name().into(),
            }),
        }
    }
}

impl<A> Clone for Value<'_, A>
where
    A: AllocatorClone,
{
    #[inline]
    fn clone(&self) -> Self {
        match self {
            Self::Unit => Self::Unit,
            &Self::Integer(int) => Self::Integer(int),
            &Self::Number(num) => Self::Number(num),
            Self::String(str) => Self::String(str.clone()),
            &Self::Pointer(ptr) => Self::Pointer(ptr),
            Self::Opaque(opaque) => Self::Opaque(opaque.clone()),
            Self::Struct(struct_) => Self::Struct(struct_.clone()),
            Self::Tuple(tuple) => Self::Tuple(tuple.clone()),
            Self::List(list) => Self::List(list.clone()),
            Self::Dict(dict) => Self::Dict(dict.clone()),
        }
    }

    #[inline]
    fn clone_from(&mut self, source: &Self) {
        match (&mut *self, source) {
            (Self::Unit, Self::Unit) => {}
            (Self::Integer(this), &Self::Integer(source)) => *this = source,
            (Self::Number(this), &Self::Number(source)) => *this = source,
            (Self::String(this), Self::String(source)) => this.clone_from(source),
            (Self::Pointer(this), &Self::Pointer(source)) => *this = source,
            (Self::Opaque(this), Self::Opaque(source)) => this.clone_from(source),
            (Self::Struct(this), Self::Struct(source)) => this.clone_from(source),
            (Self::Tuple(this), Self::Tuple(source)) => this.clone_from(source),
            (Self::List(this), Self::List(source)) => this.clone_from(source),
            (Self::Dict(this), Self::Dict(source)) => this.clone_from(source),
            (this, source) => *this = source.clone(),
        }
    }
}

impl<'heap, A: Allocator> From<Constant<'heap>> for Value<'heap, A> {
    #[inline]
    fn from(value: Constant<'heap>) -> Self {
        match value {
            Constant::Int(int) => Self::Integer(int),
            Constant::Primitive(Primitive::Null) | Constant::Unit => Self::Unit,
            Constant::Primitive(Primitive::Boolean(bool)) => {
                cold_path(); // This branch is unlikely, because there is no natural way for it to occur.

                Self::Integer(Int::from(bool))
            }
            Constant::Primitive(Primitive::Integer(int)) => {
                cold_path(); // This branch is unlikely, because it'll only happen in the case that the value is outside of the bounds of i128.

                // Conversion earlier guarantees that any value within the bounds of i128 will be
                // promoted to `Constant::Int`.
                Self::Number(Num::from(int.as_f64()))
            }
            Constant::Primitive(Primitive::Float(float)) => Self::Number(Num::from(float)),
            Constant::Primitive(Primitive::String(string)) => Self::String(Str::from(string)),
            Constant::FnPtr(def_id) => Self::Pointer(Ptr::new(def_id)),
        }
    }
}

impl<'heap, A: Allocator> From<&Constant<'heap>> for Value<'heap, A> {
    #[inline]
    fn from(value: &Constant<'heap>) -> Self {
        match value {
            &Constant::Int(int) => Self::Integer(int),
            Constant::Primitive(Primitive::Null) | Constant::Unit => Self::Unit,
            &Constant::Primitive(Primitive::Boolean(bool)) => {
                cold_path(); // This branch is unlikely, because there is no natural way for it to occur.

                Self::Integer(Int::from(bool))
            }
            Constant::Primitive(Primitive::Integer(int)) => {
                cold_path(); // This branch is unlikely, because it'll only happen in the case that the value is outside of the bounds of i128.

                // Conversion earlier guarantees that any value within the bounds of i128 will be
                // promoted to `Constant::Int`.
                Self::Number(Num::from(int.as_f64()))
            }
            Constant::Primitive(Primitive::Float(float)) => Self::Number(Num::from(float)),
            Constant::Primitive(Primitive::String(string)) => Self::String(Str::from(string)),
            &Constant::FnPtr(def_id) => Self::Pointer(Ptr::new(def_id)),
        }
    }
}

impl<A: Allocator> PartialEq for Value<'_, A> {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Integer(this), Self::Integer(other)) => this == other,
            (Self::Number(this), Self::Number(other)) => this == other,

            (Self::Integer(this), Self::Number(other)) => this == other,
            (Self::Number(this), Self::Integer(other)) => this == other,

            (Self::String(this), Self::String(other)) => this == other,
            (Self::Pointer(this), Self::Pointer(other)) => this == other,
            (Self::Opaque(this), Self::Opaque(other)) => this == other,
            (Self::Struct(this), Self::Struct(other)) => this == other,
            (Self::Tuple(this), Self::Tuple(other)) => this == other,
            (Self::List(this), Self::List(other)) => this == other,
            (Self::Dict(this), Self::Dict(other)) => this == other,
            _ => core::mem::discriminant(self) == core::mem::discriminant(other),
        }
    }
}

impl<A: Allocator> Eq for Value<'_, A> {}

impl<A: Allocator> PartialOrd for Value<'_, A> {
    #[inline]
    fn partial_cmp(&self, other: &Self) -> Option<cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl<A: Allocator> Ord for Value<'_, A> {
    #[inline]
    fn cmp(&self, other: &Self) -> cmp::Ordering {
        let self_discr = ValueDiscriminant::new(self);
        let other_discr = ValueDiscriminant::new(other);

        match (self, other) {
            (Value::Integer(this), Value::Integer(other)) => this.cmp(other),
            (Value::Number(this), Value::Number(other)) => this.cmp(other),

            // Bool is a separate type from Int/Number in the subtype lattice, so
            // cross-type numeric comparison only applies to integers. Booleans fall
            // through to discriminant ordering (which is fine: no well-typed program
            // can observe the ordering between Bool and Number).
            (Value::Integer(this), Value::Number(other)) if !this.is_bool() => {
                other.cmp_int(this).reverse()
            }
            (Value::Number(this), Value::Integer(other)) if !other.is_bool() => this.cmp_int(other),

            (Value::String(this), Value::String(other)) => this.cmp(other),
            (Value::Pointer(this), Value::Pointer(other)) => this.cmp(other),
            (Value::Opaque(this), Value::Opaque(other)) => this.cmp(other),
            (Value::Struct(this), Value::Struct(other)) => this.cmp(other),
            (Value::Tuple(this), Value::Tuple(other)) => this.cmp(other),
            (Value::List(this), Value::List(other)) => this.cmp(other),
            (Value::Dict(this), Value::Dict(other)) => this.cmp(other),
            _ => self_discr.cmp(&other_discr),
        }
    }
}

#[derive(Debug, Copy, Clone)]
enum ValueTypeNameInner<'value, 'heap, A: Allocator> {
    Const(&'static str),
    Pointer(Ptr),
    Opaque(&'value Opaque<'heap, A>),
    Struct(&'value Struct<'heap, A>),
    Tuple(&'value Tuple<'heap, A>),
}

impl<A: Allocator> Display for ValueTypeNameInner<'_, '_, A> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::Const(value) => fmt.write_str(value),
            Self::Pointer(ptr) => write!(fmt, "*{}", ptr.def()),
            Self::Opaque(opaque) => Display::fmt(&opaque.type_name(), fmt),
            Self::Struct(r#struct) => Display::fmt(&r#struct.type_name(), fmt),
            Self::Tuple(tuple) => Display::fmt(&tuple.type_name(), fmt),
        }
    }
}

#[derive(Debug, Copy, Clone)]
pub struct ValueTypeName<'value, 'heap, A: Allocator>(ValueTypeNameInner<'value, 'heap, A>);

impl<A: Allocator> ValueTypeName<'_, '_, A> {
    pub(super) fn into_type_name(self) -> TypeName {
        match self.0 {
            ValueTypeNameInner::Const(value) => TypeName::Static(Cow::Borrowed(value)),
            ValueTypeNameInner::Pointer(ptr) => TypeName::Pointer(ptr),
            ValueTypeNameInner::Opaque(_)
            | ValueTypeNameInner::Struct(_)
            | ValueTypeNameInner::Tuple(_) => TypeName::Static(Cow::Owned(self.to_string())),
        }
    }
}

impl<A: Allocator> Display for ValueTypeName<'_, '_, A> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(fmt)
    }
}

impl<'value, 'heap, A: Allocator> From<&'value Value<'heap, A>>
    for ValueTypeName<'value, 'heap, A>
{
    fn from(value: &'value Value<'heap, A>) -> Self {
        match value {
            Value::Unit => Self(ValueTypeNameInner::Const("()")),
            Value::Integer(_) => Self(ValueTypeNameInner::Const("Integer")),
            Value::Number(_) => Self(ValueTypeNameInner::Const("Number")),
            Value::String(_) => Self(ValueTypeNameInner::Const("String")),
            &Value::Pointer(ptr) => Self(ValueTypeNameInner::Pointer(ptr)),
            Value::Opaque(opaque) => Self(ValueTypeNameInner::Opaque(opaque)),
            Value::Struct(r#struct) => Self(ValueTypeNameInner::Struct(r#struct)),
            Value::Tuple(tuple) => Self(ValueTypeNameInner::Tuple(tuple)),
            Value::List(_) => Self(ValueTypeNameInner::Const("List")),
            Value::Dict(_) => Self(ValueTypeNameInner::Const("Dict")),
        }
    }
}

#[cfg(test)]
mod tests {
    use core::cmp::Ordering;

    use super::{Int, Num, Value};

    #[test]
    fn value_eq_bool_num_int_are_distinct() {
        let bool_val: Value = Value::Integer(Int::from(true));
        let num_val: Value = Value::Number(Num::from(1.0));
        let int_val: Value = Value::Integer(Int::from(1_i32));

        // Number and Integer share a numeric domain.
        assert_eq!(num_val, int_val);

        // Boolean is a distinct type from both.
        assert_ne!(bool_val, num_val);
        assert_ne!(bool_val, int_val);
    }

    #[test]
    fn value_ord_bool_num_int_consistent() {
        let bool_val: Value = Value::Integer(Int::from(true));
        let num_val: Value = Value::Number(Num::from(1.0));
        let int_val: Value = Value::Integer(Int::from(1_i32));

        // Number(1.0) == Integer(1) in ordering.
        assert_eq!(num_val.cmp(&int_val), Ordering::Equal);

        // Bool sorts before Number (discriminant: Integer < Number).
        assert_eq!(bool_val.cmp(&num_val), Ordering::Less);

        // Bool sorts before Int (size: 1 < 128).
        assert_eq!(bool_val.cmp(&int_val), Ordering::Less);

        // Transitivity: bool < num, num == int, therefore bool < int.
        assert!(bool_val < int_val);
    }

    #[test]
    fn tuple_project_by_name() {
        use hashql_core::heap::{Heap, SymbolAllocator as _};

        use super::Tuple;

        let heap = Heap::new();
        let mut tuple: Value = Value::Tuple(
            Tuple::new([
                Value::Integer(Int::from(10_i32)),
                Value::Integer(Int::from(20_i32)),
            ])
            .expect("non-empty tuple"),
        );

        let slot_zero = heap.alloc_symbol("0");
        let slot_one = heap.alloc_symbol("1");

        assert_eq!(
            tuple
                .project_by_name::<()>(slot_zero)
                .expect("slot 0 should project"),
            &Value::Integer(Int::from(10_i32))
        );
        assert_eq!(
            tuple
                .project_by_name::<()>(slot_one)
                .expect("slot 1 should project"),
            &Value::Integer(Int::from(20_i32))
        );

        *tuple
            .project_by_name_mut::<()>(slot_one)
            .expect("slot 1 should project mutably") = Value::Integer(Int::from(99_i32));
        assert_eq!(
            tuple
                .project_by_name::<()>(slot_one)
                .expect("mutated slot 1 should project"),
            &Value::Integer(Int::from(99_i32))
        );

        for invalid in ["00", "01", "+0", "+1", "+01", "-1", "2", "foo"] {
            let symbol = heap.alloc_symbol(invalid);
            assert!(
                tuple.project_by_name::<()>(symbol).is_err(),
                "expected `{invalid}` to fail on tuple"
            );
            assert!(
                tuple.project_by_name_mut::<()>(symbol).is_err(),
                "expected mut `{invalid}` to fail on tuple"
            );
        }
    }
}
