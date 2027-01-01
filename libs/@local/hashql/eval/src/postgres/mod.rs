//! HashQL MIR to PostgreSQL `SELECT` compiler.
//!
//! Compiles a [`GraphRead`] terminator and its filter bodies into a [`PreparedQuery`] containing a
//! [`SelectStatement`] and a deduplicated [`Parameters`] catalog.
//!
//! ## Execution model: islands and continuations
//!
//! Filter bodies compile island by island. An island is a group of MIR basic blocks assigned to the
//! Postgres backend ([`TargetId::Postgres`]).
//!
//! Pure-filter islands (every reachable path ends in [`TerminatorKind::Return`] or
//! [`TerminatorKind::Unreachable`], with zero exits) inline their boolean predicate directly into
//! the outer `WHERE` clause. Islands with exits become a `CROSS JOIN LATERAL` subquery returning a
//! single composite `continuation` value:
//!
//! - `filter` (`bool`): tri-state predicate (`NULL` passthrough, `TRUE` keep, `FALSE` reject).
//! - `block` (`int`): target basic block when control leaves the island.
//! - `locals` (`int[]`) and `values` (`jsonb[]`): parallel arrays carrying live-out locals.
//!
//! ## Parameters and projections
//!
//! [`Parameters`] deduplicates logical values and assigns 1-based `$N` placeholders in SQL.
//! The compiler registers table joins lazily when a filter or required output references an
//! [`EntityPath`].
//!
//! [`GraphRead`]: hashql_mir::body::terminator::GraphRead
//! [`SelectStatement`]: hash_graph_postgres_store::store::postgres::query::SelectStatement
//! [`TargetId::Postgres`]: hashql_mir::pass::execution::TargetId::Postgres
//! [`EntityPath`]: hashql_mir::pass::execution::traversal::EntityPath

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, Identifier, ParameterCompactor, SelectExpression, SimpleSelect, Simplifier,
    SimplifierMode, table::EntityTemporalMetadata,
};
use hashql_core::{
    debug_panic,
    heap::ScopeAllocator,
    id::Id as _,
    r#type::{TypeBuilder, TypeId, environment::LatticeEnvironment},
};
use hashql_mir::{
    body::{
        Body,
        local::Local,
        terminator::{GraphRead, GraphReadBody, GraphReadHead, TerminatorKind},
    },
    def::{DefId, DefIdSlice},
    pass::{
        analysis::dataflow::lattice::{HasBottom as _, HasTop as _},
        execution::{
            IslandKind, IslandNode, TargetId, VertexType,
            traversal::{EntityPath, TraversalMapLattice, TraversalPath, TraversalPathBitMap},
        },
    },
};

use self::{
    continuation::ContinuationColumn,
    filter::{CompiledFilter, GraphReadFilterCompiler},
    parameters::AuxiliaryParameters,
    projections::Projections,
    types::traverse_struct,
};
use crate::context::CodeGenerationContext;

mod authorization;
mod coerce;
mod column;
mod compare;
mod continuation;
pub(crate) mod error;
mod filter;
pub(crate) mod parameters;
mod prepared;
mod projections;
#[cfg(test)]
pub(crate) mod tests;
mod traverse;
mod types;

pub use self::{
    authorization::AuthorizationPatch,
    column::ColumnDescriptor,
    continuation::ContinuationField,
    parameters::{Parameter, ParameterId, ParameterKind, ParameterValue, Parameters, TemporalAxis},
    prepared::{
        PatchPreparedQuery, PatchPreparedQueryLayer, PreparedQueries, PreparedQuery,
        PreparedQueryPatch,
    },
};

pub(crate) const SIMPLIFIER: Simplifier = Simplifier::new(SimplifierMode::Aggressive);

/// Mutable compilation state accumulated while building a single SQL query.
///
/// Collects deduplicated [`Parameters`], requested [`Projections`], top-level `WHERE` conditions,
/// and `CROSS JOIN LATERAL` items for island continuations.
pub(crate) struct DatabaseContext<'heap, A: Allocator> {
    pub parameters: Parameters<'heap, A>,
    pub projections: Projections,
    pub conditions: Vec<Expression>,
    pub laterals: Vec<query::FromItem<'static>, A>,
    pub continuation_aliases: Vec<continuation::ContinuationAlias, A>,
}

impl<A: Allocator> DatabaseContext<'_, A> {
    pub(crate) fn new_in(alloc: A) -> Self
    where
        A: Clone,
    {
        Self {
            parameters: Parameters::new_in(alloc.clone()),
            projections: Projections::new(),
            conditions: Vec::new(),
            laterals: Vec::new_in(alloc.clone()),
            continuation_aliases: Vec::new_in(alloc),
        }
    }

    /// Adds temporal overlap constraints to the top-level `WHERE` clause.
    ///
    /// Both axes use `&&` (range overlap) so Postgres can use the `GiST` index on `(web_id,
    /// entity_uuid, transaction_time, decision_time)` regardless of which axis the query pins. A
    /// pinned axis binds a single-point `[timestamp, timestamp]` range, and a variable axis binds
    /// the query interval.
    fn add_temporal_conditions(&mut self) {
        let temporal_metadata = self.projections.temporal_metadata();

        let transaction_parameter = self
            .parameters
            .temporal_axis(TemporalAxis::Transaction)
            .to_expr();
        let decision_parameter = self
            .parameters
            .temporal_axis(TemporalAxis::Decision)
            .to_expr();

        self.conditions.push(Expression::overlap(
            temporal_metadata.column(&EntityTemporalMetadata::TransactionTime),
            transaction_parameter,
        ));

        self.conditions.push(Expression::overlap(
            temporal_metadata.column(&EntityTemporalMetadata::DecisionTime),
            decision_parameter,
        ));
    }
}

/// The entity fields that a compiled read selects.
// TODO(BE-532): replace with selective returns through the `map` operator
pub enum EntityFields {
    /// Only the fields read by the interpreter after Postgres runs its filters.
    ///
    /// Falls back to every Postgres-stored field when the query reads a place with no stored
    /// field, such as `link_data`.
    Accessed,
    /// Every field stored in Postgres.
    ///
    /// Entities returned by the query include all fields except `encodings`, which Postgres does
    /// not store.
    Stored,
}

/// Compiles Postgres-targeted MIR islands into PostgreSQL `SELECT` queries.
///
/// Compilation appends diagnostics to the shared [`CodeGenerationContext`] so one pass can report
/// multiple issues.
pub struct PostgresCompiler<'eval, 'ctx, 'heap, A: Allocator, S> {
    context: &'eval mut CodeGenerationContext<'ctx, 'heap, A>,
    entity_fields: EntityFields,

    alloc: A,
    scratch: S,
}

impl<'eval, 'ctx, 'heap, 'alloc, A: Allocator, S> PostgresCompiler<'eval, 'ctx, 'heap, A, S>
where
    S: ScopeAllocator<'alloc>,
{
    /// Creates a new compiler backed by `context` and per-island `scratch` storage.
    pub fn new_in(context: &'eval mut CodeGenerationContext<'ctx, 'heap, A>, scratch: S) -> Self
    where
        A: Clone,
    {
        let alloc = context.alloc.clone();

        Self {
            context,
            entity_fields: EntityFields::Accessed,
            alloc,
            scratch,
        }
    }

    /// Sets the entity fields that a compiled read selects.
    ///
    /// A read selects [`EntityFields::Accessed`] by default.
    #[must_use]
    pub const fn with_entity_fields(mut self, entity_fields: EntityFields) -> Self {
        self.entity_fields = entity_fields;
        self
    }

    fn resolve_property_type(&self, read: &GraphRead<'heap>) -> TypeId {
        let mut lattice = LatticeEnvironment::new(self.context.env).without_warnings();

        read.body
            .iter()
            .map(|body| match body {
                &GraphReadBody::Filter(def_id, _) => {
                    let vertex = self.context.bodies[def_id].local_decls[Local::VERTEX].r#type;

                    let path = EntityPath::Properties.field_path();

                    traverse_struct(self.context.env, vertex, path).unwrap_or_else(|| {
                        debug_panic!(
                            "failed to extract property type from vertex type {vertex:?}; the \
                             vertex type should contain a resolvable properties field"
                        );

                        TypeBuilder::synthetic(self.context.env).unknown()
                    })
                }
            })
            .reduce(|lhs, rhs| lattice.join(lhs, rhs))
            .unwrap_or_else(|| TypeBuilder::synthetic(self.context.env).unknown())
    }

    fn compile_graph_read_filter_island(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        body: &Body<'heap>,
        env: Local,
        island: &IslandNode,
        provides: &mut TraversalPathBitMap,
    ) -> Option<CompiledFilter> {
        provides.insert(island.provides());

        match island.kind() {
            IslandKind::Exec(_) => {}
            IslandKind::Data => return None,
        }

        // TODO: we might want a longer lived graph read filter compiler here
        let filter = self.scratch.scoped(|alloc| {
            let mut compiler = GraphReadFilterCompiler::new(self.context, body, env, &alloc);

            let filter = compiler.compile_body(db, island);
            let mut diagnostics = compiler.into_diagnostics();

            self.context.diagnostics.append(&mut diagnostics);
            filter
        });

        Some(filter)
    }

    fn compile_graph_read_filter(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        def: DefId,
        env: Local,
        provides: &mut TraversalPathBitMap,
    ) {
        let body = &self.context.bodies[def];

        let Some(residual) = self.context.execution.lookup(body.id) else {
            self.context
                .diagnostics
                .push(error::missing_island_graph(body.span));
            return;
        };

        let islands = residual.islands.find(TargetId::Postgres);

        for (island_id, island) in islands {
            let Some(compiled) =
                self.compile_graph_read_filter_island(db, body, env, island, provides)
            else {
                continue;
            };

            match compiled {
                CompiledFilter::Predicate(predicate) => {
                    db.conditions.push(predicate);
                }
                CompiledFilter::Continuation(expression) => {
                    // unique within the statement: reify lowers every filter of a `GraphRead`
                    // from a closure literal into a body of its own.
                    let continuation_alias = continuation::ContinuationAlias {
                        body: def,
                        island: island_id,
                    };
                    let subquery = SimpleSelect::builder()
                        .selects(vec![SelectExpression::Expression {
                            expression,
                            output_name: Some(ContinuationColumn::Entry.identifier()),
                        }])
                        .build();

                    let subquery = query::FromItem::Subquery {
                        lateral: true,
                        statement: Box::new(subquery.into()),
                        alias: Some(continuation_alias.table_ref().name),
                        column_aliases: Vec::new(),
                    };

                    db.laterals.push(subquery);
                    db.conditions.push(continuation_alias.filter_condition());
                    db.continuation_aliases.push(continuation_alias);
                }
            }
        }
    }

    fn compile_graph_read_entity(
        &mut self,
        read: &GraphRead<'heap>,
    ) -> prepared::PreparedQuery<'heap, A>
    where
        A: Clone,
    {
        let mut db = DatabaseContext::new_in(self.alloc.clone());

        let mut property_type = None;

        // temporal conditions apply unconditionally to the base table
        db.add_temporal_conditions();

        let mut provides = TraversalMapLattice.bottom();

        for body in &read.body {
            match body {
                &GraphReadBody::Filter(def_id, env) => {
                    self.compile_graph_read_filter(&mut db, def_id, env, &mut provides);
                }
            }
        }

        match self.entity_fields {
            EntityFields::Accessed => {}
            EntityFields::Stored => {
                // the top set also holds the paths that another backend stores.
                for path in TraversalMapLattice.top()[VertexType::Entity].iter() {
                    if path.origin().contains(TargetId::Postgres) {
                        provides[VertexType::Entity].insert(path);
                    }
                }
            }
        }

        let mut select_expressions = vec![];
        let mut columns = Vec::new_in(self.alloc.clone());

        for traversal_path in provides[VertexType::Entity].iter() {
            let TraversalPath::Entity(path) = traversal_path;

            let expression = traverse::eval_entity_path(&mut db, path);
            let alias = Identifier::from(traversal_path.as_symbol().unwrap());

            let field_type = traversal_path
                .resolve_type(self.context.env)
                .unwrap_or_else(|| {
                    *property_type.get_or_insert_with(|| self.resolve_property_type(read))
                });

            select_expressions.push(SelectExpression::Expression {
                expression,
                output_name: Some(alias),
            });
            columns.push(ColumnDescriptor::Path {
                path: traversal_path,
                r#type: field_type,
            });
        }

        // decompose each continuation LATERAL into flat scalar and array columns, excluding the
        // filter predicate consumed in WHERE
        for &continuation_alias in &db.continuation_aliases {
            for field in [
                ContinuationField::Block,
                ContinuationField::Locals,
                ContinuationField::Values,
            ] {
                select_expressions.push(SelectExpression::Expression {
                    expression: continuation_alias.field_access(field.into()),
                    output_name: Some(continuation_alias.field_identifier(field.into())),
                });
                columns.push(ColumnDescriptor::Continuation {
                    body: continuation_alias.body,
                    island: continuation_alias.island,
                    field,
                });
            }
        }

        let from = db.projections.build_from(db.laterals);

        // the SQL standard requires a non-empty SELECT list (an empty one is a PostgreSQL
        // extension). `columns` holds no descriptor for the placeholder.
        if select_expressions.is_empty() {
            select_expressions.push(SelectExpression::Expression {
                expression: Expression::from(query::Constant::U32(1)),
                output_name: Some(Identifier::from("placeholder")),
            });
        }

        let query = SimpleSelect::builder()
            .selects(select_expressions)
            .from(from)
            .maybe_where_clause(Expression::conjunction(db.conditions))
            .build();

        let mut statement = SIMPLIFIER.simplify_select_statement(query.into());
        let retained = ParameterCompactor::compact_select_statement(&mut statement);
        db.parameters.retain(&retained);

        let auxiliary_parameters = AuxiliaryParameters::new(&db.parameters, self.alloc.clone());
        prepared::PreparedQuery {
            vertex_type: VertexType::Entity,
            parameters: db.parameters,
            statement,
            projections: db.projections,
            auxiliary_parameters,
            columns,
        }
    }

    /// Compiles a [`GraphRead`] into a [`PreparedQuery`].
    ///
    /// [`GraphRead`]: hashql_mir::body::terminator::GraphRead
    pub fn compile_graph_read(
        &mut self,
        read: &'ctx GraphRead<'heap>,
    ) -> prepared::PreparedQuery<'heap, A>
    where
        A: Clone,
    {
        match read.head {
            GraphReadHead::Entity { .. } => self.compile_graph_read_entity(read),
        }
    }

    /// Compiles every [`GraphRead`] terminator across all MIR bodies into [`PreparedQueries`].
    ///
    /// [`GraphRead`]: hashql_mir::body::terminator::GraphRead
    #[expect(
        unsafe_code,
        reason = "zero-initializes the usize offset slice before filling per-body offsets"
    )]
    pub fn compile(&mut self) -> prepared::PreparedQueries<'heap, A>
    where
        A: Clone,
    {
        // SAFETY: 0 is a valid bit pattern for `usize`.
        let offsets = unsafe {
            Box::new_zeroed_slice_in(self.context.bodies.len() + 1, self.alloc.clone())
                .assume_init()
        };
        let mut offsets = DefIdSlice::from_boxed_slice(offsets);

        let mut queries = Vec::with_capacity_in(self.context.bodies.len(), self.alloc.clone());

        let bodies = self.context.bodies;
        for (body_id, body) in bodies.iter_enumerated() {
            for (block_id, block) in body.basic_blocks.iter_enumerated() {
                match &block.terminator.kind {
                    TerminatorKind::GraphRead(read) => {
                        let query = self.compile_graph_read(read);
                        queries.push((block_id, query));
                    }
                    TerminatorKind::Goto(_)
                    | TerminatorKind::SwitchInt(_)
                    | TerminatorKind::Return(_)
                    | TerminatorKind::Unreachable => {}
                }
            }

            offsets[body_id.plus(1)] = queries.len();
        }

        prepared::PreparedQueries { offsets, queries }
    }
}
