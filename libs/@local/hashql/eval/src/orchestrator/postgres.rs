//! Continuation state for resuming interpreter execution after a database round-trip.
//!
//! Queries with Postgres islands that can exit back to the interpreter project continuation
//! columns (`block`, `locals`, `values`) as flat nullable fields in each result row. Pure-filter
//! islands inline directly into `WHERE` and omit continuation columns.
//!
//! [`PartialPostgresState`] accumulates continuation fields during hydration. [`PostgresState`]
//! holds the validated, decoded form and flushes it into a [`CallStack`] to resume interpretation
//! at the target basic block with its live local bindings.
//!
//! [`CallStack`]: hashql_mir::interpret::CallStack

use core::{
    alloc::{Allocator, AllocatorClone},
    error::Error,
};

use hashql_mir::{
    body::{Body, basic_block::BasicBlockId, local::Local},
    def::DefId,
    interpret::{CallStack, RuntimeError, value::Value},
    pass::execution::IslandId,
};
use postgres_types::{FromSql, accepts};
use tokio_postgres::Row;

use super::{
    Indexed,
    codec::{JsonValueRef, decode::Decoder},
    error::BridgeError,
    partial::Optional,
};
use crate::{
    orchestrator::partial::Hydrated,
    postgres::{ColumnDescriptor, ContinuationField},
};

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
#[repr(transparent)]
struct ContinuationLocal(Local);

impl<'bytes> FromSql<'bytes> for ContinuationLocal {
    accepts!(INT4);

    fn from_sql(
        ty: &postgres_types::Type,
        raw: &'bytes [u8],
    ) -> Result<Self, Box<dyn Error + Sync + Send>> {
        i32::from_sql(ty, raw)
            .and_then(|local| {
                u32::try_from(local)
                    .map_err(|error| Box::new(error) as Box<dyn Error + Sync + Send>)
            })
            .map(|local| Self(Local::new(local)))
    }
}

/// In-progress continuation state assembled from result row columns.
///
/// A `(body, island)` pair identifies each continuation. During row hydration, [`Self::hydrate`]
/// populates the target block, locals, and values fields for each column. After hydration visits
/// all columns for a row, [`Self::finish_in`] validates completeness and decodes the JSON values
/// into typed [`Value`]s. It yields a [`PostgresState`], or `None` when a `NULL` continuation
/// target means no host resumption is needed.
///
/// [`Value`]: hashql_mir::interpret::value::Value
pub(crate) struct PartialPostgresState {
    pub body: DefId,
    pub island: IslandId,

    target: Optional<BasicBlockId>,
    locals: Optional<Vec<Local>>,
    values: Optional<Vec<Option<serde_json::Value>>>,
}

impl PartialPostgresState {
    pub(crate) const fn new(body: DefId, island: IslandId) -> Self {
        Self {
            body,
            island,
            target: Optional::Skipped,
            locals: Optional::Skipped,
            values: Optional::Skipped,
        }
    }

    pub(crate) fn hydrate<'heap>(
        &mut self,
        column: Indexed<ColumnDescriptor>,
        field: ContinuationField,
        row: &Row,
    ) -> Result<(), BridgeError<'heap>> {
        match field {
            ContinuationField::Block => {
                // row is a single (nullable) block id, encoded as an int
                let block_id: Option<i32> =
                    row.try_get(column.index)
                        .map_err(|error| BridgeError::RowHydration {
                            column,
                            source: error,
                        })?;

                match block_id {
                    Some(block_id) => {
                        let block_id = u32::try_from(block_id).map_err(|_err| {
                            BridgeError::InvalidContinuationBlockId {
                                body: self.body,
                                block_id,
                            }
                        })?;

                        self.target = Optional::Value(BasicBlockId::new(block_id));
                    }
                    None => {
                        self.target = Optional::Null(());
                    }
                }
            }
            ContinuationField::Locals => {
                let locals: Option<Vec<ContinuationLocal>> =
                    row.try_get(column.index)
                        .map_err(|error| BridgeError::RowHydration {
                            column,
                            source: error,
                        })?;

                match locals {
                    Some(locals) => {
                        // this compiles down to a no-op, because `ContinuationLocal` is
                        // `repr(transparent)` over `Local`
                        let locals = locals
                            .into_iter()
                            .map(|ContinuationLocal(local)| local)
                            .collect();

                        self.locals = Optional::Value(locals);
                    }
                    None => {
                        self.locals = Optional::Null(());
                    }
                }
            }
            ContinuationField::Values => {
                let values: Option<Vec<Option<serde_json::Value>>> = row
                    .try_get(column.index)
                    .map_err(|error| BridgeError::RowHydration {
                        column,
                        source: error,
                    })?;

                match values {
                    Some(values) => {
                        self.values = Optional::Value(values);
                    }
                    None => {
                        self.values = Optional::Null(());
                    }
                }
            }
        }

        Ok(())
    }

    pub(crate) fn finish_in<'heap, A>(
        self,
        decoder: &Decoder<'_, 'heap, A>,
        body: &Body<'heap>,
        alloc: A,
    ) -> Result<Option<PostgresState<'heap, A>>, BridgeError<'heap>>
    where
        A: Allocator + Clone,
    {
        debug_assert_eq!(body.id, self.body);

        let target = match self.target {
            Hydrated::Null(()) => return Ok(None),
            Hydrated::Skipped => {
                return Err(BridgeError::IncompleteContinuation {
                    body: self.body,
                    field: "target",
                });
            }
            Hydrated::Value(target) => target,
        };

        let locals = match self.locals {
            Optional::Null(()) | Optional::Skipped => {
                return Err(BridgeError::IncompleteContinuation {
                    body: self.body,
                    field: "locals",
                });
            }
            Optional::Value(locals) => locals,
        };
        let values = match self.values {
            Optional::Null(()) | Optional::Skipped => {
                return Err(BridgeError::IncompleteContinuation {
                    body: self.body,
                    field: "values",
                });
            }
            Optional::Value(values) => values,
        };
        // the filter compiler builds this row: it pushes every local together with its value, and
        // takes each local and the target block from `body`.
        debug_assert_eq!(locals.len(), values.len());

        let mut evaluated_locals = Vec::with_capacity_in(locals.len(), alloc);

        for (local, value) in locals.into_iter().zip(values) {
            let r#type = body.local_decls[local].r#type;
            let json = value
                .as_ref()
                .map_or(JsonValueRef::Null, JsonValueRef::from);

            let value = decoder.decode(r#type, json).map_err(|source| {
                BridgeError::ContinuationDeserialization {
                    body: self.body,
                    local,
                    source,
                }
            })?;
            evaluated_locals.push((local, value));
        }

        Ok(Some(PostgresState {
            body: self.body,
            island: self.island,

            target,
            locals: evaluated_locals,
        }))
    }
}

/// Validated continuation state ready for [`Self::flush`] into a [`CallStack`].
///
/// Contains the target [`BasicBlockId`] to jump to and the decoded local variable bindings. Call
/// [`Self::flush`] to write these into the callstack's current frame and advance execution to the
/// continuation point.
///
/// [`CallStack`]: hashql_mir::interpret::CallStack
#[derive(Debug)]
pub(crate) struct PostgresState<'heap, A: Allocator> {
    pub body: DefId,
    pub island: IslandId,

    target: BasicBlockId,
    locals: Vec<(Local, Value<'heap, A>), A>,
}

impl<'heap, A: Allocator> PostgresState<'heap, A> {
    /// Applies this continuation's target block and decoded locals to `callstack`.
    ///
    /// # Errors
    ///
    /// Returns a [`RuntimeError`] if `callstack` has no active frame.
    pub(crate) fn flush<'ctx, E>(
        &self,
        callstack: &mut CallStack<'ctx, 'heap, A>,
    ) -> Result<(), RuntimeError<'heap, E, A>>
    where
        A: AllocatorClone,
    {
        callstack.set_current_block_unchecked(self.target)?;

        // We must now advance the *last frame* (the current frame), with the current block
        // (unsafely)
        // And then get all locals and values into the frame
        let frame_locals = callstack
            .locals_mut()
            .unwrap_or_else(|_err: RuntimeError<'heap, !, A>| unreachable!());

        for (local, value) in &self.locals {
            frame_locals.local_mut(*local).clone_from(value);
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use alloc::alloc::Global;
    use core::assert_matches;

    use hashql_core::{heap::Heap, r#type::environment::Environment};
    use hashql_mir::{
        body::{basic_block::BasicBlockId, local::Local},
        builder::body,
        def::DefId,
        intern::Interner,
        interpret::{
            CallStack,
            value::{Int, Value},
        },
        pass::execution::IslandId,
    };

    use super::PartialPostgresState;
    use crate::orchestrator::{codec::decode::Decoder, error::BridgeError, partial::Optional};

    #[test]
    fn finish_null_target() {
        let heap = Heap::new();
        let mir_interner = Interner::new(&heap);
        let env = Environment::new(&heap);

        let body = body!(mir_interner, env; fn@0/2 -> Bool {
            decl env: (), vertex: (), flag: Bool;

            bb0() {
                flag = load true;
                return flag;
            }
        });

        let eval_interner: crate::intern::Interner<'_> = mir_interner.into();
        let decoder = Decoder::new(&env, &eval_interner, Global);

        let mut partial = PartialPostgresState::new(DefId::new(0), IslandId::new(0));
        partial.target = Optional::Null(());
        partial.locals = Optional::Null(());
        partial.values = Optional::Null(());

        let finished = partial
            .finish_in(&decoder, &body, Global)
            .expect("null target should succeed");
        assert_matches!(finished, None);
    }

    #[test]
    fn finish_skipped_target() {
        let heap = Heap::new();
        let mir_interner = Interner::new(&heap);
        let env = Environment::new(&heap);

        let body = body!(mir_interner, env; fn@0/2 -> Bool {
            decl env: (), vertex: (), flag: Bool;

            bb0() {
                flag = load true;
                return flag;
            }
        });

        let eval_interner: crate::intern::Interner<'_> = mir_interner.into();
        let decoder = Decoder::new(&env, &eval_interner, Global);

        let partial = PartialPostgresState::new(DefId::new(0), IslandId::new(0));
        assert_matches!(
            partial.finish_in(&decoder, &body, Global),
            Err(BridgeError::IncompleteContinuation {
                field: "target",
                ..
            })
        );
    }

    #[test]
    fn finish_live_out_local() {
        let heap = Heap::new();
        let mir_interner = Interner::new(&heap);
        let env = Environment::new(&heap);

        let body = body!(mir_interner, env; fn@0/2 -> Bool {
            decl env: (), vertex: (), transferred: Int, result: Bool;

            bb0() {
                goto bb1(42);
            },
            bb1(transferred) {
                result = load true;
                return result;
            }
        });

        let eval_interner: crate::intern::Interner<'_> = mir_interner.into();
        let decoder = Decoder::new(&env, &eval_interner, Global);

        let transferred_local = Local::new(2);
        let mut partial = PartialPostgresState::new(DefId::new(0), IslandId::new(0));
        partial.target = Optional::Value(BasicBlockId::new(1));
        partial.locals = Optional::Value(vec![transferred_local]);
        partial.values = Optional::Value(vec![Some(serde_json::json!(42))]);

        let state = partial
            .finish_in(&decoder, &body, Global)
            .expect("valid continuation should decode")
            .expect("non-null target should produce state");

        let Ok(mut callstack) =
            CallStack::new_in(&body, [Ok::<_, !>(Value::Unit), Ok(Value::Unit)], Global);

        state
            .flush::<!>(&mut callstack)
            .expect("flushing continuation state should succeed");

        assert_eq!(
            callstack
                .current_block::<!>()
                .expect("callstack should have a current block"),
            BasicBlockId::new(1),
        );
        assert_eq!(
            *callstack
                .locals::<!, Global>()
                .expect("callstack should have locals")
                .local::<!>(transferred_local)
                .expect("transferred local should exist"),
            Value::Integer(Int::from(42_i128)),
        );
    }

    #[test]
    fn finish_null_value_element() {
        let heap = Heap::new();
        let mir_interner = Interner::new(&heap);
        let env = Environment::new(&heap);

        let body = body!(mir_interner, env; fn@0/2 -> Bool {
            decl env: (), vertex: (), missing_unknown: ?, missing_unit: (), result: Bool;

            bb0() {
                goto bb1((), ());
            },
            bb1(missing_unknown, missing_unit) {
                result = load true;
                return result;
            }
        });

        let eval_interner: crate::intern::Interner<'_> = mir_interner.into();
        let decoder = Decoder::new(&env, &eval_interner, Global);

        let unknown_local = Local::new(2);
        let unit_local = Local::new(3);
        let mut partial = PartialPostgresState::new(DefId::new(0), IslandId::new(0));
        partial.target = Optional::Value(BasicBlockId::new(1));
        partial.locals = Optional::Value(vec![unknown_local, unit_local]);
        partial.values = Optional::Value(vec![None, None]);

        let state = partial
            .finish_in(&decoder, &body, Global)
            .expect("SQL null array elements should decode")
            .expect("non-null target should produce state");

        let Ok(mut callstack) =
            CallStack::new_in(&body, [Ok::<_, !>(Value::Unit), Ok(Value::Unit)], Global);

        state
            .flush::<!>(&mut callstack)
            .expect("flushing continuation state should succeed");

        let locals = callstack
            .locals::<!, Global>()
            .expect("callstack should have locals");
        assert_eq!(
            *locals
                .local::<!>(unknown_local)
                .expect("unknown local should exist"),
            Value::Unit,
        );
        assert_eq!(
            *locals
                .local::<!>(unit_local)
                .expect("unit local should exist"),
            Value::Unit,
        );
    }
}
