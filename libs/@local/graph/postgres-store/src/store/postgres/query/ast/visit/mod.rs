//! Depth-first visitors over the PostgreSQL query AST.
//!
//! Traversal over statement, clause, and expression nodes separates node dispatch from child
//! recursion, letting read-only analysis and in-place rewrite passes override only the syntax
//! forms they handle:
//!
//! - [`Visitor`] inspects AST nodes by shared reference without allocating or cloning.
//! - [`VisitorMut`] rewrites AST nodes in place by mutable reference.
//!
//! For structural rewrites that consume a statement or an [`Expression`] by value and assemble
//! replacement nodes, see [`Fold`]. You should prefer [`Visitor`] over [`VisitorMut`] over [`Fold`]
//! where possible due to performance implications.
//!
//! Each `visit_*` method delegates to its companion `walk_*` helper by default, visiting children
//! in the exact left-to-right order and short-circuiting through [`Try`] as soon as a step returns
//! a residual.
//!
//! # Subquery descent and scoping
//!
//! Default expression traversal ([`Visitor::visit_expression`] and
//! [`VisitorMut::visit_expression`]) enters [`ExpressionKind::Select`],
//! [`ExpressionKind::Exists`], and [`QuantifiedOperand::Subquery`] through
//! [`Visitor::visit_select_statement`] and [`VisitorMut::visit_select_statement`]. For
//! expression-local traversal that stops at subquery boundaries, override `visit_select_statement`
//! to return early or call [`Expression::visit`] and [`Expression::visit_mut`].
//!
//! Whole-statement visitors observe these SQL scoping rules across nested queries:
//!
//! - Parameter placeholders ([`ExpressionKind::Parameter`]) share one statement-global `$n`
//!   namespace across `WITH` CTEs, [`SelectClause::SetOperation`] branches, [`FromItem::Subquery`],
//!   [`ExpressionKind::Exists`], [`QuantifiedOperand::Subquery`], and scalar
//!   [`ExpressionKind::Select`] subqueries.
//! - [`SelectCompiler`] numbers [`Alias`] table names uniquely only within a single compiled
//!   select. Aliases can repeat across [`SelectClause::SetOperation`] combinations or hand-built
//!   subqueries and CTEs.
//! - Relation and column bindings follow lexical `WITH` and `FROM` scoping. Each [`SimpleSelect`]
//!   (including each branch of a [`SelectClause::SetOperation`]) isolates its own `FROM` scope,
//!   while nested [`SelectStatement`] subqueries introduce inner scopes that can correlate with or
//!   shadow outer `WITH` and `FROM` bindings.
//!
//! [`Alias`]: crate::store::postgres::query::Alias
//! [`Expression`]: super::Expression
//! [`ExpressionKind::Exists`]: super::ExpressionKind::Exists
//! [`ExpressionKind::Parameter`]: super::ExpressionKind::Parameter
//! [`ExpressionKind::Select`]: super::ExpressionKind::Select
//! [`Expression::visit`]: super::Expression::visit
//! [`Expression::visit_mut`]: super::Expression::visit_mut
//! [`Fold`]: super::Fold
//! [`FromItem`]: super::FromItem
//! [`FromItem::Subquery`]: super::FromItem::Subquery
//! [`QuantifiedOperand::Subquery`]: super::QuantifiedOperand::Subquery
//! [`SelectClause::SetOperation`]: super::SelectClause::SetOperation
//! [`SelectCompiler`]: crate::store::postgres::query::SelectCompiler
//! [`SelectStatement`]: super::SelectStatement
//! [`SimpleSelect`]: super::SimpleSelect
//! [`Try`]: core::ops::Try

pub mod r#mut;
pub mod r#ref;

pub use self::{r#mut::VisitorMut, r#ref::Visitor};
