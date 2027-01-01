//! Orchestrator for [`GraphRead`] suspensions.
//!
//! A [`GraphRead`] suspension is the interpreter's request to load vertices
//! from the graph store. The [`GraphReadOrchestrator`] resolves it by:
//!
//! 1. Looking up the pre-compiled SQL query for the suspension's `(body, block)` pair.
//! 2. Encoding the query parameters from the interpreter's current state.
//! 3. Executing the query against PostgreSQL and streaming rows.
//! 4. Hydrating each row into a nested vertex [`Value`] alongside any continuation state, then
//!    running remaining filter islands and accumulating accepted values via a [`Tail`] strategy.
//! 5. Packaging the collected output into a [`Continuation`] for the interpreter to resume with.
//!
//! [`GraphRead`]: hashql_mir::body::terminator::GraphRead
//! [`Value`]: hashql_mir::interpret::value::Value
//! [`Continuation`]: hashql_mir::interpret::suspension::Continuation
//! [`Tail`]: super::super::tail::Tail

use core::{
    alloc::{Allocator, AllocatorClone, AllocatorNightly},
    pin::pin,
};

use futures_lite::StreamExt as _;
use hashql_mir::{
    body::terminator::{GraphRead, GraphReadBody},
    def::DefId,
    interpret::{
        CallStack, Inputs, Runtime, RuntimeConfig, RuntimeError, Yield,
        suspension::{Continuation, GraphReadSuspension},
        value::Value,
    },
    pass::execution::TargetId,
};
use tokio_postgres::{Client, Row};

use crate::{
    orchestrator::{
        Indexed, Orchestrator,
        codec::{
            decode::Decoder,
            encode::{EncodedParameter, encode_parameter},
        },
        error::BridgeError,
        events::{Event, EventLog},
        partial::Partial,
        postgres::{PartialPostgresState, PostgresState},
        tail::Tail,
    },
    postgres::{ColumnDescriptor, PreparedQuery},
};

/// Handler for [`GraphRead`] suspensions.
///
/// Borrows the parent [`Orchestrator`] to access its database client and compiled query registry
/// alongside the evaluation context. All work happens through [`Self::fulfill_in`], which drives
/// the full pipeline from query execution through row hydration, filtering, and result collection.
///
/// [`GraphRead`]: hashql_mir::body::terminator::GraphRead
/// [`Orchestrator`]: super::super::Orchestrator
pub(crate) struct GraphReadOrchestrator<'or, 'env, 'ctx, 'heap, C, E, A: Allocator> {
    inner: &'or Orchestrator<'env, 'ctx, 'heap, C, E, A>,
}

#[expect(clippy::future_not_send)]
impl<'or, 'env, 'ctx, 'heap, C: AsRef<Client>, E: EventLog, A: Allocator>
    GraphReadOrchestrator<'or, 'env, 'ctx, 'heap, C, E, A>
{
    pub(crate) const fn new(orchestrator: &'or Orchestrator<'env, 'ctx, 'heap, C, E, A>) -> Self {
        Self {
            inner: orchestrator,
        }
    }

    fn postgres_hydrate_in<L: Allocator + Clone>(
        &self,
        decoder: &Decoder<'env, 'heap, L>,

        query: &PreparedQuery<'_, impl Allocator>,
        row: &Row,
        partial_states: &mut Vec<PartialPostgresState, L>,
    ) -> Result<Partial<'heap, L>, RuntimeError<'heap, BridgeError<'heap>, L>> {
        let mut partial = Partial::new(query.vertex_type);
        partial_states.clear();

        for (index, &column) in query.columns.iter().enumerate() {
            match column {
                ColumnDescriptor::Path { path, r#type } => {
                    partial
                        .hydrate_from_postgres(
                            self.inner.context.env,
                            decoder,
                            path,
                            r#type,
                            Indexed::new(index, column),
                            row,
                        )
                        .map_err(RuntimeError::Suspension)?;
                }
                ColumnDescriptor::Continuation {
                    body,
                    island,
                    field,
                } => {
                    #[expect(
                        clippy::option_if_let_else,
                        reason = "borrowing an existing entry conflicts with pushing a new state \
                                  in a closure"
                    )]
                    let state = if let Some(state) = partial_states.iter_mut().find(|interpreter| {
                        interpreter.body == body && interpreter.island == island
                    }) {
                        state
                    } else {
                        partial_states.push_mut(PartialPostgresState::new(body, island))
                    };

                    state
                        .hydrate(Indexed::new(index, column), field, row)
                        .map_err(RuntimeError::Suspension)?;
                }
            }
        }

        Ok(partial)
    }

    fn finish_in<L>(
        &self,

        decoder: &Decoder<'env, 'heap, L>,

        partial: Partial<'heap, L>,
        partial_states: &mut Vec<PartialPostgresState, L>,
        states: &mut Vec<PostgresState<'heap, L>, L>,

        alloc: L,
    ) -> Result<Value<'heap, L>, RuntimeError<'heap, BridgeError<'heap>, L>>
    where
        L: Allocator + Clone,
    {
        states.clear();

        for state in partial_states.iter_mut() {
            let state =
                core::mem::replace(state, PartialPostgresState::new(state.body, state.island));
            let body = &self.inner.context.bodies[state.body];

            let state = state
                .finish_in(decoder, body, alloc.clone())
                .map_err(RuntimeError::Suspension)?;

            if let Some(state) = state {
                states.push(state);
            }
        }
        partial_states.clear();

        Ok(partial.finish_in(self.inner.context.interner, alloc))
    }

    #[expect(clippy::too_many_arguments)]
    async fn process_row_filter_in<L>(
        &self,
        inputs: &Inputs<'heap, L>,

        runtime: &mut Runtime<'ctx, 'heap, L>,
        states: &[PostgresState<'heap, L>],

        body: DefId,

        entity: &Value<'heap, L>,
        env: &Value<'heap, L>,

        alloc: L,
    ) -> Result<bool, RuntimeError<'heap, BridgeError<'heap>, L>>
    where
        L: AllocatorClone + AllocatorNightly,
    {
        let residual = self.inner.context.execution.lookup(body).ok_or_else(|| {
            RuntimeError::Suspension(BridgeError::MissingExecutionResidual { body })
        })?;

        let Ok(mut callstack) = CallStack::new_in(
            &self.inner.context.bodies[body],
            [Ok::<_, !>(env.clone()), Ok(entity.clone())],
            alloc.clone(),
        );

        self.inner.event_log.log(Event::FilterStarted { body });

        let eval = 'eval: loop {
            let (island_id, island_node) = residual.islands.lookup(callstack.current_block()?);
            let target = island_node.target();

            self.inner.event_log.log(Event::IslandEntered {
                body,
                island: island_id,
                target,
            });

            match target {
                TargetId::Interpreter => {
                    loop {
                        let next = runtime.run_until_transition(&mut callstack, |target| {
                            residual.islands.lookup(target).0 == island_id
                        })?;

                        match next {
                            core::ops::ControlFlow::Continue(Yield::Return(value)) => {
                                let Value::Integer(value) = value else {
                                    return Err(RuntimeError::Suspension(
                                        BridgeError::InvalidFilterReturn { body },
                                    ));
                                };

                                let Some(value) = value.as_bool() else {
                                    return Err(RuntimeError::Suspension(
                                        BridgeError::InvalidFilterReturn { body },
                                    ));
                                };

                                break 'eval value;
                            }
                            core::ops::ControlFlow::Continue(Yield::Suspension(suspension)) => {
                                let continuation = Box::pin(self.inner.fulfill_in(
                                    inputs,
                                    &callstack,
                                    suspension,
                                    alloc.clone(),
                                ))
                                .await?;

                                continuation.apply(&mut callstack)?;
                            }
                            core::ops::ControlFlow::Break(_) => {
                                // the current interpreter island finished
                                // => advance to the next island in the chain
                                break;
                            }
                        }
                    }
                }
                TargetId::Postgres => {
                    // Postgres hoists filter evaluation into the initial SQL query. Absent state
                    // for `(body, island_id)` means Postgres already accepted the row, either via
                    // a pure-filter island inlined into `WHERE` (no continuation columns
                    // projected) or via a hybrid island taking a `Return(true)` branch (target
                    // block column was `NULL`). Present state means an `IslandExit` branch ran
                    // and execution must flush live-out locals and resume at the target block.
                    let Some(state) = states
                        .iter()
                        .find(|state| state.body == body && state.island == island_id)
                    else {
                        // returning a row without continuation state means the SQL predicate
                        // accepted it.
                        self.inner
                            .event_log
                            .log(Event::ContinuationImplicitTrue { body });
                        break 'eval true;
                    };

                    // write captured live-out locals into the frame and jump to the target block.
                    state.flush(&mut callstack)?;
                    self.inner.event_log.log(Event::ContinuationFlushed {
                        body,
                        island: island_id,
                    });
                }
                TargetId::Embedding => {
                    // TODO: in the future this may benefit from a dispatch barrier, the
                    // idea that we wait for sufficient embedding calls to the same
                    // island to dispatch. Must be smaller than the buffer size.
                    unimplemented!()
                }
            }
        };

        Ok(eval)
    }

    #[expect(clippy::too_many_arguments)]
    async fn process_row_transform_in<L>(
        &self,
        inputs: &Inputs<'heap, L>,
        parent: &CallStack<'ctx, 'heap, L>,

        runtime: &mut Runtime<'ctx, 'heap, L>,
        states: &[PostgresState<'heap, L>],

        entity: Value<'heap, L>,

        read: &GraphRead<'heap>,

        alloc: L,
    ) -> Result<Option<Value<'heap, L>>, RuntimeError<'heap, BridgeError<'heap>, L>>
    where
        L: AllocatorClone + AllocatorNightly,
    {
        for body in &read.body {
            match body {
                &GraphReadBody::Filter(body, env) => {
                    let env = parent.locals()?.local(env)?;

                    runtime.reset();
                    let result = self
                        .process_row_filter_in(
                            inputs,
                            runtime,
                            states,
                            body,
                            &entity,
                            env,
                            alloc.clone(),
                        )
                        .await;

                    runtime.reset();
                    let result = result?;

                    // Filters are short circuiting and act as `&&`, meaning if one is false, all
                    // are.
                    if result {
                        self.inner.event_log.log(Event::FilterAccepted { body });
                    } else {
                        self.inner.event_log.log(Event::FilterRejected { body });
                        return Ok(None);
                    }
                }
            }
        }

        Ok(Some(entity))
    }

    #[expect(clippy::too_many_arguments)]
    async fn process_row_in<L>(
        &self,
        inputs: &Inputs<'heap, L>,
        parent: &CallStack<'ctx, 'heap, L>,

        runtime: &mut Runtime<'ctx, 'heap, L>,
        partial_states: &mut Vec<PartialPostgresState, L>,
        states: &mut Vec<PostgresState<'heap, L>, L>,

        read: &GraphRead<'heap>,
        query: &PreparedQuery<'heap, impl Allocator>,

        row: Row,

        alloc: L,
    ) -> Result<Option<Value<'heap, L>>, RuntimeError<'heap, BridgeError<'heap>, L>>
    where
        L: AllocatorClone + AllocatorNightly,
    {
        let decoder = Decoder::new(
            self.inner.context.env,
            self.inner.context.interner,
            alloc.clone(),
        );

        let partial = self.postgres_hydrate_in(&decoder, query, &row, partial_states)?;

        let entity = self.finish_in(&decoder, partial, partial_states, states, alloc.clone())?;

        // Filters run sequentially because later stages may depend on earlier results. HIR or MIR
        // passes own any parallelization of independent filters.
        let result = self
            .process_row_transform_in(inputs, parent, runtime, states, entity, read, alloc)
            .await;

        states.clear();
        result
    }

    // The entrypoint for graph read operations is always Postgres, the primary data store.
    pub(crate) async fn fulfill_in<L>(
        &self,
        inputs: &Inputs<'heap, L>,
        callstack: &CallStack<'ctx, 'heap, L>,
        suspension @ GraphReadSuspension {
            body,
            block,
            read,
            axis: _,
        }: GraphReadSuspension<'ctx, 'heap>,
        alloc: L,
    ) -> Result<Continuation<'ctx, 'heap, L>, RuntimeError<'heap, BridgeError<'heap>, L>>
    where
        L: AllocatorClone + AllocatorNightly,
    {
        // Query Postgres first because it holds the primary entity records.
        let query =
            self.inner.queries.find(body, block).ok_or_else(|| {
                RuntimeError::Suspension(BridgeError::QueryLookup { body, block })
            })?;
        let statement = query.transpile().to_string();

        let locals = callstack.locals().map_err(RuntimeError::widen)?;
        let mut params = Vec::with_capacity_in(query.parameters.len(), alloc.clone());
        for param in query.parameters.iter().map(|parameter| {
            encode_parameter(parameter, inputs, &suspension.axis, |local, field| {
                let value = locals.local(local)?;
                value.project(field)
            })
        }) {
            params.push(param?);
        }

        self.inner
            .event_log
            .log(Event::QueryExecuted { body, block });

        // The actual data and entities that we need to take a look at.
        let response = match self
            .inner
            .client
            .as_ref()
            .query_raw(
                &statement,
                hashql_core::iter::chain_exact(
                    params.iter().map(EncodedParameter::as_to_sql),
                    query.auxiliary_parameters(),
                ),
            )
            .await
        {
            Ok(response) => response,
            Err(source) => {
                return Err(RuntimeError::Suspension(BridgeError::QueryExecution {
                    sql: statement,
                    source,
                }));
            }
        };

        let mut response = pin!(response);

        let mut runtime = Runtime::new_in(
            RuntimeConfig::default(),
            self.inner.context.bodies,
            inputs,
            alloc.clone(),
        );
        let mut partial_states = Vec::new_in(alloc.clone());
        let mut states = Vec::new_in(alloc.clone());

        // TODO: parallelisation opportunity
        let mut output = Tail::new(read.tail);
        while let Some(row) = response.next().await {
            let row = match row {
                Ok(row) => row,
                Err(source) => {
                    return Err(RuntimeError::Suspension(BridgeError::QueryExecution {
                        sql: statement,
                        source,
                    }));
                }
            };

            self.inner.event_log.log(Event::RowReceived);

            let item = self
                .process_row_in(
                    inputs,
                    callstack,
                    &mut runtime,
                    &mut partial_states,
                    &mut states,
                    read,
                    query,
                    row,
                    alloc.clone(),
                )
                .await?;

            if let Some(item) = item {
                self.inner.event_log.log(Event::RowAccepted);
                output.push(item);
            } else {
                self.inner.event_log.log(Event::RowRejected);
            }
        }

        let output = output.finish();
        Ok(suspension.resolve(output))
    }
}
