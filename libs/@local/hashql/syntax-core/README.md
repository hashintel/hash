# `hashql-syntax-core`

Shared concrete syntax tree, token stream, and parser core for HashQL syntax frontends.

- [`SyntaxKind`] and [`SyntaxKindSet`] represent compact, compile-time token and node kind sets.
- [`cst`] wraps borrowed Rowan green nodes and tokens (`SyntaxNode`, `SyntaxToken`, `Node`, `Token`, `Root`) so lowering avoids red-tree allocation.
- [`parser`] drives single-token lookahead parsing (`Parser`, `PeekToken`, `Language`, `Grammar`, `Document`, `ParseCache`) with iterative dropping for deep trees.
- [`span`] defines standalone [`Span`] ranges and caller-owned [`SpanMapper`] translation, while [`stack::ensure_sufficient_stack`] guards recursive descents.
