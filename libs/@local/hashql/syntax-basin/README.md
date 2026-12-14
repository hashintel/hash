# `hashql-syntax-basin`

Human-oriented HashQL syntax parser and AST lowerer built on `hashql-syntax-core`.

- Parses identifiers (Unicode XID bare names, universal backtick-escaped identifiers, and bare symbolic names), qualified paths with generic arguments and constraints, types (including `!`, `?`, `_`, tuples, structs, unions, and intersections), and path/access expressions.
- Uses `hashql-syntax-core` for lossless Rowan green trees, `ParseCache` reuse across short fragments, `SpanMapper` translation for standalone or embedded hosts, and iterative dropping of deep trees.
- Enforces `ParserOptions::nesting_limit` across nested types, generic argument lists, and postfix access chains in linear time.
