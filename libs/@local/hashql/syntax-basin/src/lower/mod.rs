use core::alloc::Allocator;

use hashql_ast::node::{expr::Expr, path::Path, r#type::Type};
use hashql_core::{
    heap::{Heap, SymbolAllocator as _},
    span::SpanId,
    symbol::{Ident, Symbol},
};
use hashql_diagnostics::{DiagnosticIssues, Severity, Status};
use hashql_syntax_core::SpanMapper;
use text_size::TextRange;
use unicode_normalization::{IsNormalized, UnicodeNormalization as _, is_nfc_quick};

use crate::{cst, error::BasinDiagnosticCategory, parser::Document};

mod expr;
mod path;
mod r#type;

pub(crate) struct Lowerer<'heap, 'mapper, M, A: Allocator> {
    heap: &'heap Heap,
    mapper: &'mapper mut M,
    diagnostics: DiagnosticIssues<BasinDiagnosticCategory, SpanId, Severity>,
    alloc: A,
}

impl<'heap, 'mapper, M, A> Lowerer<'heap, 'mapper, M, A>
where
    M: SpanMapper,
    A: Allocator,
{
    const fn new_in(heap: &'heap Heap, mapper: &'mapper mut M, alloc: A) -> Self {
        Self {
            heap,
            mapper,
            diagnostics: DiagnosticIssues::new(),
            alloc,
        }
    }

    pub(crate) const fn heap(&self) -> &'heap Heap {
        self.heap
    }

    pub(crate) fn map_range(&mut self, range: TextRange) -> SpanId {
        self.mapper.map_range(range)
    }

    #[inline]
    pub(crate) fn intern_nfc(&self, text: &str) -> Symbol<'heap> {
        if text.is_ascii() {
            return self.heap.alloc_symbol(text);
        }

        self.intern_nfc_unicode(text)
    }

    #[cold]
    #[inline(never)]
    fn intern_nfc_unicode(&self, text: &str) -> Symbol<'heap> {
        if is_nfc_quick(text.chars()) == IsNormalized::Yes {
            return self.heap.alloc_symbol(text);
        }

        let mut normalized: Vec<u8, _> = Vec::with_capacity_in(text.len(), &self.alloc);
        let mut encoded = [0_u8; 4];

        for char in text.nfc() {
            normalized.extend_from_slice(char.encode_utf8(&mut encoded).as_bytes());
        }

        let text = core::str::from_utf8(&normalized)
            .unwrap_or_else(|_| unreachable!("encoded chars produce valid UTF-8"));

        self.heap.alloc_symbol(text)
    }

    fn collect_parse_errors<R>(&mut self, document: &Document<R, A>) {
        let source_range = TextRange::up_to(document.green().text_len());

        for error in document.errors() {
            let diagnostic = error.to_diagnostic(self.mapper, source_range).generalize();
            self.diagnostics.push(diagnostic);
        }
    }
}

pub(crate) fn lower_ident_in<'heap, M, A>(
    heap: &'heap Heap,
    mapper: &mut M,
    document: &Document<cst::IdentRoot, A>,
    alloc: A,
) -> Status<Ident<'heap>, BasinDiagnosticCategory, SpanId>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut lowerer = Lowerer::new_in(heap, mapper, alloc);
    lowerer.collect_parse_errors(document);

    let ident = if document.is_valid() {
        document
            .tree()
            .item()
            .and_then(|node| path::lower_ident(&mut lowerer, node))
    } else {
        None
    };

    lowerer.diagnostics.into_status_with(|| {
        ident.unwrap_or_else(|| {
            unreachable!("valid CST with no critical diagnostics must lower to an identifier")
        })
    })
}

pub(crate) fn lower_path_in<'heap, M, A>(
    heap: &'heap Heap,
    mapper: &mut M,
    document: &Document<cst::PathRoot, A>,
    alloc: A,
) -> Status<Path<'heap>, BasinDiagnosticCategory, SpanId>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut lowerer = Lowerer::new_in(heap, mapper, alloc);
    lowerer.collect_parse_errors(document);

    let path = if document.is_valid() {
        document
            .tree()
            .item()
            .and_then(|node| path::lower_path(&mut lowerer, node))
    } else {
        None
    };

    lowerer.diagnostics.into_status_with(|| {
        path.unwrap_or_else(|| {
            unreachable!("valid CST with no critical diagnostics must lower to a path")
        })
    })
}

pub(crate) fn lower_type_in<'heap, M, A>(
    heap: &'heap Heap,
    mapper: &mut M,
    document: &Document<cst::TypeRoot, A>,
    alloc: A,
) -> Status<Type<'heap>, BasinDiagnosticCategory, SpanId>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut lowerer = Lowerer::new_in(heap, mapper, alloc);
    lowerer.collect_parse_errors(document);

    let r#type = if document.is_valid() {
        document
            .tree()
            .item()
            .and_then(|node| r#type::lower_type(&mut lowerer, node))
    } else {
        None
    };

    lowerer.diagnostics.into_status_with(|| {
        r#type.unwrap_or_else(|| {
            unreachable!("valid CST with no critical diagnostics must lower to a type")
        })
    })
}

pub(crate) fn lower_expr_in<'heap, M, A>(
    heap: &'heap Heap,
    mapper: &mut M,
    document: &Document<cst::ExprRoot, A>,
    alloc: A,
) -> Status<Expr<'heap>, BasinDiagnosticCategory, SpanId>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut lowerer = Lowerer::new_in(heap, mapper, alloc);
    lowerer.collect_parse_errors(document);

    // Lower even when `document.is_valid()` is true to catch semantic checks such as `.0` usize
    // overflow during lowering.
    let expr = if document.is_valid() {
        document
            .tree()
            .item()
            .and_then(|node| expr::lower_expr(&mut lowerer, node))
    } else {
        None
    };

    lowerer.diagnostics.into_status_with(|| {
        expr.unwrap_or_else(|| {
            unreachable!("valid CST with no critical diagnostics must lower to an expression")
        })
    })
}
