use core::fmt::{self, Write as _};

use crate::store::postgres::query::Transpile;

/// Literal SQL constant rendered inline without parameter binding.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Constant {
    /// Untyped SQL `NULL`.
    Null,
    /// SQL `TRUE` or `FALSE`.
    Boolean(bool),
    /// Unsigned 32-bit integer literal.
    U32(u32),
    /// Unsigned 128-bit integer literal.
    U128(u128),
    /// Signed 128-bit integer literal.
    I128(i128),
    /// Static SQL text literal.
    ///
    /// Accepting only `&'static str` keeps runtime text in [`Expression::Parameter`] bindings.
    /// Embedded single quotes render doubled.
    ///
    /// [`Expression::Parameter`]: super::Expression::Parameter
    Text(&'static str),
    /// The JSON `null` literal, distinct from SQL `NULL`.
    ///
    /// Transpiles to `'null'::jsonb`.
    JsonNull,
}

impl From<bool> for Constant {
    fn from(value: bool) -> Self {
        Self::Boolean(value)
    }
}

impl From<u32> for Constant {
    fn from(value: u32) -> Self {
        Self::U32(value)
    }
}

impl From<i128> for Constant {
    fn from(value: i128) -> Self {
        Self::I128(value)
    }
}

impl Transpile for Constant {
    fn transpile(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::Null => write!(fmt, "NULL"),
            Self::Boolean(value) => fmt.write_str(if *value { "TRUE" } else { "FALSE" }),
            Self::U32(number) => fmt::Display::fmt(number, fmt),
            Self::U128(number) => fmt::Display::fmt(number, fmt),
            Self::I128(number) if *number < 0 => write!(fmt, "({number})"),
            Self::I128(number) => fmt::Display::fmt(number, fmt),
            Self::Text(text) => {
                fmt.write_char('\'')?;

                for character in text.chars() {
                    if character == '\'' {
                        fmt.write_str("''")?;
                    } else {
                        fmt.write_char(character)?;
                    }
                }

                fmt.write_char('\'')
            }
            Self::JsonNull => fmt.write_str("'null'::jsonb"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Constant;
    use crate::store::postgres::query::Transpile as _;

    #[test]
    fn transpile_i128() {
        assert_eq!(Constant::from(0_i128).transpile_to_string(), "0");
        assert_eq!(Constant::from(42_i128).transpile_to_string(), "42");
        assert_eq!(Constant::from(-1_i128).transpile_to_string(), "(-1)");
        assert_eq!(
            Constant::from(i128::MIN).transpile_to_string(),
            "(-170141183460469231731687303715884105728)"
        );
    }

    #[test]
    fn transpile_text() {
        assert_eq!(Constant::Text("").transpile_to_string(), "''");
        assert_eq!(Constant::Text("number").transpile_to_string(), "'number'");
        assert_eq!(
            Constant::Text("o'reilly's").transpile_to_string(),
            "'o''reilly''s'"
        );
    }
}
