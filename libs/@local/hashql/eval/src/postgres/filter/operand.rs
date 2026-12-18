use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{self, Expression};
use hashql_core::{
    id::{Id as _, snapshot_vec::AppendOnly},
    span::SpanId,
    r#type::environment::Environment,
    value::Primitive,
};
use hashql_hir::node::operation::InputOp;
use hashql_mir::{
    body::{
        Body,
        constant::Constant,
        local::{Local, LocalSnapshotVec},
        operand::Operand,
        place::{FieldIndex, Place, Projection, ProjectionKind},
        rvalue::{Aggregate, AggregateKind, Input},
    },
    pass::execution::{VertexType, traversal::EntityPath},
};

use crate::{
    error::EvalDiagnosticIssues,
    postgres::{
        DatabaseContext,
        coerce::{Coerce as _, JsonObjectKey, Jsonb, JsonbElement},
        error::{
            closure_aggregate, entity_path_resolution, function_pointer_constant,
            invalid_env_access, invalid_env_projection, unsupported_vertex_type,
        },
        traverse::eval_entity_path,
    },
};

/// MIR [`Operand`] paired with its lowered SQL [`Expression`].
pub(super) struct CompiledOperand<'operand, 'heap> {
    pub operand: &'operand Operand<'heap>,
    pub expression: Expression,
}

/// Scoped lowering context for MIR operands, places, constants, inputs, and aggregates.
pub(super) struct OperandLowering<'compiler, 'ctx, 'heap, 'db, A: Allocator, S: Allocator> {
    pub env: &'ctx Environment<'heap>,
    pub body: &'ctx Body<'heap>,
    pub env_local: Local,
    pub db: &'db mut DatabaseContext<'heap, A>,
    pub locals: &'compiler LocalSnapshotVec<Option<Expression>, AppendOnly, S>,
    pub diagnostics: &'compiler mut EvalDiagnosticIssues,
    pub span: SpanId,
}

impl<'heap, A: Allocator, S: Allocator> OperandLowering<'_, '_, 'heap, '_, A, S> {
    fn resolve_vertex_place<'place>(
        &mut self,
        place: &'place Place<'heap>,
    ) -> (Expression, &'place [Projection<'heap>]) {
        let Some(vertex_type) =
            VertexType::from_local(self.env, &self.body.local_decls[Local::VERTEX])
        else {
            self.diagnostics.push(unsupported_vertex_type(self.span));
            return (Expression::from(query::Constant::Null), &[]);
        };

        match vertex_type {
            VertexType::Entity => {
                let Some((path, consumed)) = EntityPath::resolve(&place.projections) else {
                    self.diagnostics.push(entity_path_resolution(self.span));
                    return (Expression::from(query::Constant::Null), &[]);
                };

                let base = eval_entity_path(self.db, path);
                (base, &place.projections[consumed..])
            }
        }
    }

    fn resolve_env_place<'place>(
        &mut self,
        place: &'place Place<'heap>,
    ) -> (Expression, &'place [Projection<'heap>]) {
        match &*place.projections {
            [] => {
                self.diagnostics.push(invalid_env_access(self.span));
                (Expression::from(query::Constant::Null), &[])
            }
            [
                Projection {
                    r#type: _,
                    kind: ProjectionKind::Field(field),
                },
                rest @ ..,
            ] => {
                let parameter = self.db.parameters.env(self.env_local, *field);
                (parameter.to_expr(), rest)
            }
            [..] => {
                self.diagnostics.push(invalid_env_projection(self.span));
                (Expression::from(query::Constant::Null), &[])
            }
        }
    }

    /// Walks `projections` over `expression` via `jsonb_extract_path`.
    ///
    /// ```sql
    /// jsonb_extract_path(<jsonb(expression)>, <key_1>, <key_2>, ...)
    /// ```
    fn project_json_path(
        &mut self,
        expression: Expression,
        projections: &[Projection<'heap>],
    ) -> Expression {
        if projections.is_empty() {
            return expression;
        }

        let mut arguments = Vec::with_capacity(projections.len() + 1);
        arguments.push(Jsonb::coerce(expression).into_expression());

        for projection in projections {
            let key = match &projection.kind {
                // TODO: in the future if we desugar struct FieldByName to FieldByIndex we need to
                // convert back here
                ProjectionKind::Field(field_index) => {
                    Expression::from(query::Constant::U32(field_index.as_u32()))
                }
                &ProjectionKind::FieldByName(symbol) => self.db.parameters.symbol(symbol).to_expr(),
                &ProjectionKind::Index(local) => self
                    .locals
                    .lookup(local)
                    .cloned()
                    .unwrap_or_else(|| unreachable!("use before def")),
            };

            arguments.push(JsonObjectKey::coerce(key).into_expression());
        }

        Expression::from(query::Function::JsonExtractPath(arguments))
    }

    pub(super) fn place(&mut self, place: &Place<'heap>) -> Expression {
        let (expression, projections) = match place.local {
            Local::ENV => self.resolve_env_place(place),
            Local::VERTEX => self.resolve_vertex_place(place),
            _ => (
                self.locals
                    .lookup(place.local)
                    .cloned()
                    .unwrap_or_else(|| unreachable!("use before def")),
                &*place.projections,
            ),
        };

        self.project_json_path(expression, projections)
    }

    pub(super) fn constant(&mut self, constant: &Constant<'heap>) -> Expression {
        match constant {
            Constant::Int(int) if let Some(boolean) = int.as_bool() => {
                Expression::from(query::Constant::Boolean(boolean))
            }
            Constant::Int(int) if let Ok(uint) = u32::try_from(int.as_uint()) => {
                Expression::from(query::Constant::U32(uint))
            }
            &Constant::Int(int) => self.db.parameters.int(int).to_expr(),
            // HashQL `null` and `()` correspond to JSON `'null'::jsonb`, distinct from SQL `NULL`.
            Constant::Primitive(Primitive::Null) | Constant::Unit => {
                Expression::from(query::Constant::JsonNull)
            }
            &Constant::Primitive(Primitive::Boolean(boolean)) => {
                Expression::from(query::Constant::Boolean(boolean))
            }
            &Constant::Primitive(primitive) => self.db.parameters.primitive(primitive).to_expr(),
            Constant::FnPtr(_) => {
                self.diagnostics.push(function_pointer_constant(self.span));
                Expression::from(query::Constant::Null)
            }
        }
    }

    pub(super) fn expression(&mut self, operand: &Operand<'heap>) -> Expression {
        match operand {
            Operand::Place(place) => self.place(place),
            Operand::Constant(constant) => self.constant(constant),
        }
    }

    pub(super) fn operand<'operand>(
        &mut self,
        operand: &'operand Operand<'heap>,
    ) -> CompiledOperand<'operand, 'heap> {
        CompiledOperand {
            operand,
            expression: self.expression(operand),
        }
    }

    /// Lowers a query input load or existence check.
    ///
    /// ```sql
    /// -- Load:
    /// ($N::jsonb)
    ///
    /// -- Exists:
    /// ($N::jsonb) IS NOT NULL
    /// ```
    pub(super) fn input(&mut self, Input { op, name }: &Input<'heap>) -> Expression {
        let parameter = self.db.parameters.input(*name).to_expr();

        match *op {
            InputOp::Load { required: _ } => parameter,
            InputOp::Exists => parameter.is_not_null(),
        }
    }

    /// Lowers a MIR aggregate into its SQL `jsonb` representation.
    ///
    /// ```sql
    /// -- Unit tuple:
    /// 'null'::jsonb
    ///
    /// -- Tuple / List:
    /// jsonb_build_array(<elem_1>, ...)
    ///
    /// -- Struct / Dict:
    /// jsonb_build_object(<key_1>, <val_1>, ...)
    /// ```
    pub(super) fn aggregate(
        &mut self,
        Aggregate { kind, operands }: &Aggregate<'heap>,
    ) -> Expression {
        match kind {
            AggregateKind::Closure => {
                self.diagnostics.push(closure_aggregate(self.span));
                Expression::from(query::Constant::Null)
            }
            AggregateKind::Opaque(_) => {
                debug_assert_eq!(operands.len(), 1);

                self.expression(&operands[FieldIndex::OPAQUE_VALUE])
            }
            AggregateKind::Tuple if operands.is_empty() => {
                Expression::from(query::Constant::JsonNull)
            }
            AggregateKind::Tuple | AggregateKind::List => {
                Expression::json_build_array(operands.iter().map(|operand| {
                    JsonbElement::coerce(self.expression(operand)).into_expression()
                }))
            }
            AggregateKind::Struct { fields } => {
                debug_assert_eq!(fields.len(), operands.len());

                Expression::json_build_object(fields.iter().zip(operands).map(|(&key, value)| {
                    let compiled = self.expression(value);
                    (
                        self.db.parameters.symbol(key).to_expr(),
                        JsonbElement::coerce(compiled).into_expression(),
                    )
                }))
            }
            AggregateKind::Dict => {
                debug_assert!(operands.len().is_multiple_of(2));

                Expression::json_build_object(operands.iter().array_chunks().map(|[key, value]| {
                    let compiled_key = self.expression(key);
                    let compiled_value = self.expression(value);

                    (
                        JsonObjectKey::coerce(compiled_key).into_expression(),
                        JsonbElement::coerce(compiled_value).into_expression(),
                    )
                }))
            }
        }
    }
}
