use core::fmt::{self, Write as _};

use crate::store::postgres::query::Transpile;

/// Text of a [`Constant::Text`] literal.
///
/// Postgres text cannot hold the NUL character, and a literal has no escape that would put one
/// into it. A `TextLiteral` therefore contains none.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct TextLiteral(&'static str);

impl TextLiteral {
    /// Returns `value` as the text of a literal, or `None` if it contains a NUL character.
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::TextLiteral;
    ///
    /// const KIND: TextLiteral = TextLiteral::new("entity").expect("should not contain NUL");
    ///
    /// assert_eq!(KIND.as_str(), "entity");
    /// assert_eq!(TextLiteral::new("enti\0ty"), None);
    /// ```
    #[must_use]
    pub const fn new(value: &'static str) -> Option<Self> {
        let bytes = value.as_bytes();
        let mut index = 0;

        while index < bytes.len() {
            if bytes[index] == 0 {
                return None;
            }

            index += 1;
        }

        Some(Self(value))
    }

    /// Returns the text as written, without the quotes of the literal.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        self.0
    }
}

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
    /// Accepting only static text keeps runtime text in [`Expression::Parameter`] bindings.
    Text(TextLiteral),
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

                for character in text.as_str().chars() {
                    if character == '\'' {
                        fmt.write_str("''")?;
                    } else {
                        fmt.write_char(character)?;
                    }
                }

                fmt.write_str("'::text") // make sure that the literal is treated as `text` and not `unknown`
            }
            Self::JsonNull => fmt.write_str("'null'::jsonb"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Constant, TextLiteral};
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
        let text = |value| {
            Constant::Text(TextLiteral::new(value).expect("should not contain NUL"))
                .transpile_to_string()
        };

        assert_eq!(text(""), "''::text");
        assert_eq!(text("number"), "'number'::text");
        assert_eq!(text("o'reilly's"), "'o''reilly''s'::text");
    }

    #[test]
    fn text_literal_nul() {
        assert_eq!(TextLiteral::new("a\0b"), None);
        assert_eq!(
            TextLiteral::new("a\\0b").map(TextLiteral::as_str),
            Some("a\\0b")
        );
    }
}
