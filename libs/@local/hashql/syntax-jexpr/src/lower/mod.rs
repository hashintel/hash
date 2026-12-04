use alloc::collections::BTreeMap;
use core::{alloc::Allocator, ops::ControlFlow};

use hashql_ast::node::{
    expr::{
        CallExpr, Expr, ExprKind,
        call::{Argument, LabeledArgument},
    },
    id::NodeId,
    path::{Path, PathSegment},
    r#type::Type,
    value::Value,
};
use hashql_core::{
    collections::fast_hash_map_in,
    heap::{self, Heap, SymbolAllocator as _},
    span::{SpanAncestors, SpanId, SpanTable},
    symbol::{Ident, Symbol},
};
use hashql_diagnostics::{DiagnosticIssues, Severity, Status};
use hashql_syntax_basin::{BasinDiagnosticCategory, ParseCache, SpanMapper};
use hashql_syntax_core::stack::ensure_sufficient_stack;
use text_size::{TextRange, TextSize};

use crate::{
    ParserOptions, Span,
    cst::{self, Node, Token as _},
    error::{GrammarKind, JExprDiagnosticCategory, array, object},
    lexer::RawOffsets,
    parser::{Document, JExpr},
    syntax_kind::SyntaxKind,
};

mod constructor;

/// Maximum decoded string length in bytes eligible for [`ParseCache`] green-tree interning.
const BASIN_CACHE_MAX_BYTES: usize = 128;

struct EmbeddedSpanMapper<'spans, A: Allocator> {
    spans: &'spans mut SpanTable<Span>,
    parent: SpanId,
    offsets: RawOffsets<A>,
    start_offset: usize,
}

impl<A: Allocator> SpanMapper for EmbeddedSpanMapper<'_, A> {
    fn map_range(&mut self, range: TextRange) -> SpanId {
        let start = TextSize::from(
            self.offsets
                .raw(self.start_offset + usize::from(range.start())),
        );
        let end = TextSize::from(
            self.offsets
                .raw(self.start_offset + usize::from(range.end())),
        );
        self.spans.insert(
            Span::new(TextRange::new(start, end)),
            SpanAncestors::union(&[self.parent]),
        )
    }

    fn map_source(&mut self, _source_range: TextRange) -> SpanId {
        self.parent
    }
}

fn precedes<'tree, T, U>(first: Option<T>, second: Option<U>) -> bool
where
    T: Node<'tree, JExpr>,
    U: Node<'tree, JExpr>,
{
    match (first, second) {
        (Some(first), Some(second)) => first.offset() < second.offset(),
        _ => false,
    }
}

pub(crate) trait LowerItem<'tree>: Node<'tree, JExpr> {
    fn lower<'heap, A: Allocator>(self, lowerer: &mut Lowerer<'heap, '_, A>)
    -> Option<Expr<'heap>>;
}

impl<'tree> LowerItem<'tree> for cst::Expr<'tree> {
    fn lower<'heap, A: Allocator>(
        self,
        lowerer: &mut Lowerer<'heap, '_, A>,
    ) -> Option<Expr<'heap>> {
        lowerer.lower_expr(self)
    }
}

impl<'tree> LowerItem<'tree> for cst::Value<'tree> {
    fn lower<'heap, A: Allocator>(
        self,
        lowerer: &mut Lowerer<'heap, '_, A>,
    ) -> Option<Expr<'heap>> {
        lowerer.lower_value(self)
    }
}

pub(crate) struct Lowerer<'heap, 'spans, A: Allocator> {
    heap: &'heap Heap,
    spans: &'spans mut SpanTable<Span>,
    options: ParserOptions,
    basin_cache: ParseCache,
    diagnostics: DiagnosticIssues<JExprDiagnosticCategory, SpanId, Severity>,
    alloc: A,
}

impl<'heap, 'spans, A: Allocator> Lowerer<'heap, 'spans, A> {
    fn new_in(
        heap: &'heap Heap,
        spans: &'spans mut SpanTable<Span>,
        options: ParserOptions,
        alloc: A,
    ) -> Self {
        Self {
            heap,
            spans,
            options,
            basin_cache: ParseCache::new(),
            diagnostics: DiagnosticIssues::new(),
            alloc,
        }
    }

    pub(crate) const fn heap(&self) -> &'heap Heap {
        self.heap
    }

    pub(crate) fn insert_range(&mut self, range: TextRange) -> SpanId {
        self.spans.insert(Span::new(range), SpanAncestors::EMPTY)
    }

    fn push_basin_failure(
        &mut self,
        failure: hashql_diagnostics::Failure<BasinDiagnosticCategory, SpanId>,
    ) {
        for diagnostic in failure.into_issues() {
            self.diagnostics
                .push(diagnostic.map_category(JExprDiagnosticCategory::Basin));
        }
    }

    pub(crate) fn parse_embedded_ident(
        &mut self,
        parent: SpanId,
        raw_quoted: &str,
        decoded: &str,
        slice: &str,
        start_offset: usize,
    ) -> Option<Ident<'heap>> {
        let status = {
            let offsets = RawOffsets::from_decoded_in(raw_quoted, decoded, &self.alloc);
            let mapper = EmbeddedSpanMapper {
                spans: &mut *self.spans,
                parent,
                offsets,
                start_offset,
            };
            let mut parser =
                hashql_syntax_basin::Parser::with_mapper(self.heap, mapper, self.options);
            if slice.len() <= BASIN_CACHE_MAX_BYTES {
                parser.parse_ident_with_cache_in(slice, &mut self.basin_cache, &self.alloc)
            } else {
                parser.parse_ident_in(slice, &self.alloc)
            }
        };

        match status {
            Ok(success) => Some(success.value),
            Err(failure) => {
                self.push_basin_failure(failure);
                None
            }
        }
    }

    fn lower_type_field(
        &mut self,
        field: cst::TypeField<'_>,
    ) -> Option<heap::Box<'heap, Type<'heap>>> {
        let annotation = field.annotation()?;
        let token = annotation.token()?;
        let Ok(decoded) = token.decode() else {
            return None;
        };

        let parent = self.insert_range(token.text_range());
        let status = {
            let offsets = RawOffsets::from_decoded_in(token.text(), &decoded, &self.alloc);
            let mapper = EmbeddedSpanMapper {
                spans: &mut *self.spans,
                parent,
                offsets,
                start_offset: 0,
            };
            let mut parser =
                hashql_syntax_basin::Parser::with_mapper(self.heap, mapper, self.options);
            if decoded.len() <= BASIN_CACHE_MAX_BYTES {
                parser.parse_type_with_cache_in(&decoded, &mut self.basin_cache, &self.alloc)
            } else {
                parser.parse_type_in(&decoded, &self.alloc)
            }
        };

        match status {
            Ok(success) => Some(Box::new_in(success.value, self.heap)),
            Err(failure) => {
                self.push_basin_failure(failure);
                None
            }
        }
    }

    fn lower_optional_type(
        &mut self,
        type_field: Option<cst::TypeField<'_>>,
    ) -> ControlFlow<(), Option<heap::Box<'heap, Type<'heap>>>> {
        let Some(field) = type_field else {
            return ControlFlow::Continue(None);
        };

        self.lower_type_field(field)
            .map_or(ControlFlow::Break(()), |r#type| {
                ControlFlow::Continue(Some(r#type))
            })
    }

    fn check_orphaned_type_fields(&mut self, root: cst::SyntaxNodeData<'_>) {
        for child in root.children() {
            if child.kind() == SyntaxKind::JsonObject {
                for field in child.child_nodes::<cst::TypeField<'_>>() {
                    let _: Option<heap::Box<'heap, Type<'heap>>> = self.lower_type_field(field);
                }
            }
        }
    }

    /// Lowers a constructor's primary and `#type` fields in source order.
    ///
    /// Preserving source order keeps multi-field diagnostics ordered by byte offset.
    pub(crate) fn lower_typed_pair<'tree, Field, Output>(
        &mut self,
        type_field: Option<cst::TypeField<'tree>>,
        primary_field: Option<Field>,
        lower_primary: impl FnOnce(&mut Self, Field) -> Option<Output>,
    ) -> Option<(Output, Option<heap::Box<'heap, Type<'heap>>>)>
    where
        Field: Node<'tree, JExpr>,
    {
        let (primary, r#type) = if precedes(type_field, primary_field) {
            let r#type = self.lower_optional_type(type_field);
            let primary = primary_field.and_then(|field| lower_primary(self, field));
            (primary, r#type)
        } else {
            let primary = primary_field.and_then(|field| lower_primary(self, field));
            let r#type = self.lower_optional_type(type_field);
            (primary, r#type)
        };

        Some((primary?, r#type.continue_value()?))
    }

    fn lower_path(&mut self, node: cst::PathExpr<'_>) -> Option<Expr<'heap>> {
        let token = node.token()?;
        let Ok(decoded) = token.decode() else {
            // Lexer already recorded `InvalidString`.
            return None;
        };

        let parent = self.insert_range(token.text_range());
        let status = {
            let offsets = RawOffsets::from_decoded_in(token.text(), &decoded, &self.alloc);
            let mapper = EmbeddedSpanMapper {
                spans: &mut *self.spans,
                parent,
                offsets,
                start_offset: 0,
            };
            let mut parser =
                hashql_syntax_basin::Parser::with_mapper(self.heap, mapper, self.options);
            if decoded.len() <= BASIN_CACHE_MAX_BYTES {
                parser.parse_expr_with_cache_in(&decoded, &mut self.basin_cache, &self.alloc)
            } else {
                parser.parse_expr_in(&decoded, &self.alloc)
            }
        };

        match status {
            Ok(success) => Some(success.value),
            Err(failure) => {
                self.push_basin_failure(failure);
                None
            }
        }
    }

    fn lower_shorthand_labeled_arg(
        &mut self,
        node: cst::ShorthandLabeledArg<'_>,
    ) -> Option<LabeledArgument<'heap>> {
        let token = node.token()?;
        let Ok(decoded) = token.decode() else {
            return None;
        };

        let token_span = self.insert_range(token.text_range());
        let name = decoded.strip_prefix(':')?;
        if name.is_empty() {
            self.diagnostics.push(
                array::labeled_argument_empty_identifier(token_span)
                    .map_category(JExprDiagnosticCategory::array)
                    .generalize(),
            );
            return None;
        }

        let key = self.parse_embedded_ident(token_span, token.text(), &decoded, name, 1)?;

        let mut segments = Vec::with_capacity_in(1, self.heap);
        segments.push(PathSegment {
            id: NodeId::PLACEHOLDER,
            span: token_span,
            name: key,
            arguments: Vec::new_in(self.heap),
        });

        Some(LabeledArgument {
            id: NodeId::PLACEHOLDER,
            span: token_span,
            label: key,
            value: Argument {
                id: NodeId::PLACEHOLDER,
                span: token_span,
                value: Expr {
                    id: NodeId::PLACEHOLDER,
                    span: token_span,
                    kind: ExprKind::Path(Path {
                        id: NodeId::PLACEHOLDER,
                        span: token_span,
                        rooted: false,
                        segments,
                    }),
                },
            },
        })
    }

    fn lower_labeled_arg_entry(
        &mut self,
        entry: cst::LabeledArgEntry<'_>,
    ) -> Option<LabeledArgument<'heap>> {
        let key_ident = entry.key().and_then(|token| {
            let Ok(decoded) = token.decode() else {
                return None;
            };
            let Some(name) = decoded.strip_prefix(':') else {
                // Parser already reported `LabeledArgumentMissingPrefix`.
                return None;
            };

            let key_span = self.insert_range(token.text_range());
            if name.is_empty() {
                self.diagnostics.push(
                    array::labeled_argument_empty_identifier(key_span)
                        .map_category(JExprDiagnosticCategory::array)
                        .generalize(),
                );
                return None;
            }

            self.parse_embedded_ident(key_span, token.text(), &decoded, name, 1)
        });

        let value = entry.value().and_then(|expr| self.lower_expr(expr));
        let label = key_ident?;
        let value = value?;
        let span = self.insert_range(entry.text_range());

        Some(LabeledArgument {
            id: NodeId::PLACEHOLDER,
            span,
            label,
            value: Argument {
                id: NodeId::PLACEHOLDER,
                span: value.span,
                value,
            },
        })
    }

    fn lower_call(&mut self, node: cst::CallExpr<'_>) -> Option<Expr<'heap>> {
        let callee = node.callee().and_then(|expr| self.lower_expr(expr));

        let mut arguments = Vec::new_in(self.heap);
        let mut labeled_arguments = Vec::new_in(self.heap);
        let mut ok = callee.is_some();

        for argument in node.args() {
            match argument {
                cst::CallArg::Positional(positional) => {
                    if let Some(expr) = positional.expr().and_then(|expr| self.lower_expr(expr)) {
                        arguments.push(Argument {
                            id: NodeId::PLACEHOLDER,
                            span: expr.span,
                            value: expr,
                        });
                    } else {
                        ok = false;
                    }
                }
                cst::CallArg::ShorthandLabeled(shorthand) => {
                    if let Some(labeled) = self.lower_shorthand_labeled_arg(shorthand) {
                        labeled_arguments.push(labeled);
                    } else {
                        ok = false;
                    }
                }
                cst::CallArg::Labeled(labeled) => {
                    let mut entry_count = 0_usize;
                    for entry in labeled.entries() {
                        entry_count += 1;
                        if let Some(argument) = self.lower_labeled_arg_entry(entry) {
                            labeled_arguments.push(argument);
                        } else {
                            ok = false;
                        }
                    }
                    if entry_count != 1 {
                        ok = false;
                    }
                }
            }
        }

        let span = self.insert_range(node.text_range());
        let function = callee?;
        if !ok {
            return None;
        }

        Some(Expr {
            id: NodeId::PLACEHOLDER,
            span,
            kind: ExprKind::Call(CallExpr {
                id: NodeId::PLACEHOLDER,
                span,
                function: Box::new_in(function, self.heap),
                arguments,
                labeled_arguments,
            }),
        })
    }

    pub(crate) fn lower_expr(&mut self, expr: cst::Expr<'_>) -> Option<Expr<'heap>> {
        ensure_sufficient_stack(|| match expr {
            cst::Expr::Path(node) => self.lower_path(node),
            cst::Expr::Call(node) => self.lower_call(node),
            cst::Expr::Literal(node) => constructor::lower_literal(self, node, node.type_field()),
            cst::Expr::Struct(node) => constructor::lower_struct(self, node, node.type_field()),
            cst::Expr::Tuple(node) => constructor::lower_tuple(self, node, node.type_field()),
            cst::Expr::List(node) => constructor::lower_list(self, node, node.type_field()),
            cst::Expr::Dict(node) => constructor::lower_dict(self, node, node.type_field()),
        })
    }

    pub(crate) fn lower_value(&mut self, value: cst::Value<'_>) -> Option<Expr<'heap>> {
        ensure_sufficient_stack(|| match value {
            cst::Value::Literal(node) => constructor::lower_literal(self, node, None),
            cst::Value::Struct(node) => constructor::lower_struct(self, node, None),
            cst::Value::Tuple(node) => constructor::lower_tuple(self, node, None),
            cst::Value::List(node) => constructor::lower_list(self, node, None),
            cst::Value::Dict(node) => constructor::lower_dict(self, node, None),
        })
    }

    fn lower_inputs<S: Allocator>(
        &mut self,
        node: cst::Inputs<'_, cst::Value<'_>>,
        seen_alloc: S,
    ) -> Option<BTreeMap<Symbol<'heap>, Value<'heap>>> {
        let mut inputs = BTreeMap::new();
        let mut seen = fast_hash_map_in::<Symbol<'heap>, TextRange, _>(seen_alloc);
        let mut ok = true;

        for entry in node.entries() {
            let key = entry.key().and_then(|token| {
                let Ok(decoded) = token.decode() else {
                    return None;
                };

                let symbol = self.heap.alloc_symbol(&decoded);
                let key_range = token.text_range();
                if let Some(&first_range) = seen.get(&symbol) {
                    let first_span = self.insert_range(first_range);
                    let duplicate_span = self.insert_range(key_range);
                    self.diagnostics.push(
                        object::duplicate_key(first_span, duplicate_span, &decoded)
                            .map_category(JExprDiagnosticCategory::object)
                            .generalize(),
                    );

                    return None;
                }

                seen.insert(symbol, key_range);
                Some(symbol)
            });

            let value = entry
                .value()
                .and_then(|item| self.lower_value(item))
                .map(Value::new_unchecked);

            match (key, value) {
                (Some(name), Some(value)) => {
                    inputs.insert(name, value);
                }
                _ => ok = false,
            }
        }

        ok.then_some(inputs)
    }

    fn sort_diagnostics(&mut self) {
        // Orders accumulated diagnostics by primary span start offset so multi-phase errors appear
        // in source order.
        self.diagnostics.sort_by_key(|diagnostic| {
            let &span = diagnostic.labels.primary().span();

            self.spans
                .absolute(span)
                .map_or(TextSize::new(u32::MAX), |span| span.range().start())
        });
    }
}

pub(crate) fn lower_expr_in<'heap, A: Allocator>(
    heap: &'heap Heap,
    spans: &mut SpanTable<Span>,
    options: ParserOptions,
    parse: &Document<cst::ExprRoot, A>,
    alloc: A,
) -> Status<Expr<'heap>, JExprDiagnosticCategory, SpanId> {
    let mut lowerer = Lowerer::new_in(heap, spans, options, alloc);

    for error in parse.errors() {
        let diagnostic = error
            .to_diagnostic_in(lowerer.heap, lowerer.spans, GrammarKind::Expr)
            .generalize();
        lowerer.diagnostics.push(diagnostic);
    }

    let root = parse.tree();
    let expr = if let Some(item) = root.item() {
        lowerer.lower_expr(item)
    } else {
        lowerer.check_orphaned_type_fields(root.syntax());
        None
    };

    lowerer.sort_diagnostics();
    lowerer.diagnostics.into_status_with(|| {
        expr.expect("valid CST with no critical diagnostics must lower to an expression")
    })
}

pub(crate) fn lower_value_in<'heap, A: Allocator>(
    heap: &'heap Heap,
    spans: &mut SpanTable<Span>,
    options: ParserOptions,
    parse: &Document<cst::ValueRoot, A>,
    alloc: A,
) -> Status<Value<'heap>, JExprDiagnosticCategory, SpanId> {
    let mut lowerer = Lowerer::new_in(heap, spans, options, alloc);

    for error in parse.errors() {
        let diagnostic = error
            .to_diagnostic_in(lowerer.heap, lowerer.spans, GrammarKind::Value)
            .generalize();
        lowerer.diagnostics.push(diagnostic);
    }

    let root = parse.tree();
    let value = root.item().and_then(|item| lowerer.lower_value(item));

    lowerer.sort_diagnostics();
    lowerer.diagnostics.into_status_with(|| {
        let expr = value.expect("valid CST with no critical diagnostics must lower to a value");
        Value::new_unchecked(expr)
    })
}

pub(crate) fn lower_inputs_in<'heap, A: Allocator>(
    heap: &'heap Heap,
    spans: &mut SpanTable<Span>,
    options: ParserOptions,
    parse: &Document<cst::InputsRoot, A>,
    alloc: A,
) -> Status<BTreeMap<Symbol<'heap>, Value<'heap>>, JExprDiagnosticCategory, SpanId> {
    let mut lowerer = Lowerer::new_in(heap, spans, options, &alloc);

    for error in parse.errors() {
        let diagnostic = error
            .to_diagnostic_in(lowerer.heap, lowerer.spans, GrammarKind::Inputs)
            .generalize();
        lowerer.diagnostics.push(diagnostic);
    }

    let root = parse.tree();
    let inputs = root
        .item()
        .and_then(|item| lowerer.lower_inputs(item, &alloc));

    lowerer.sort_diagnostics();
    lowerer.diagnostics.into_status_with(|| {
        inputs.expect("valid CST with no critical diagnostics must lower to an inputs map")
    })
}
