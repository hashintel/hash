use alloc::alloc::Global;
use core::iter;
use std::thread;

use hashql_ast::node::{expr::ExprKind, path::PathSegmentArgument, r#type::TypeKind};
use hashql_core::{
    heap::{Heap, SymbolAllocator as _},
    span::SpanTable,
    symbol::sym,
};
use hashql_diagnostics::{
    diagnostic::render::{ColorDepth, Format, RenderOptions},
    source::{Source, SourceId, Sources},
};
use proptest::{prop_assert_eq, property_test};
use unicode_properties::{GeneralCategory, UnicodeGeneralCategory as _};

use crate::{
    BasinDiagnosticCategory, LexerDiagnosticCategory, ParseCache, Parser, ParserOptions,
    lexer::is_bare_unicode_symbol,
    parser::{ExprGrammar, IdentGrammar, PathGrammar, TypeGrammar, parse_cst_in},
};

fn render_type_err(input: &str) -> String {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let failure = Parser::new(&heap, &mut spans, ParserOptions::default())
        .parse_type_in(input, Global)
        .expect_err("expected type error");
    render_failure(input, &spans, failure)
}

fn render_expr_err(input: &str) -> String {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let failure = Parser::new(&heap, &mut spans, ParserOptions::default())
        .parse_expr_in(input, Global)
        .expect_err("expected expr error");
    render_failure(input, &spans, failure)
}

fn render_ident_err(input: &str) -> String {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let failure = Parser::new(&heap, &mut spans, ParserOptions::default())
        .parse_ident_in(input, Global)
        .expect_err("expected ident error");
    render_failure(input, &spans, failure)
}

fn render_failure(
    input: &str,
    spans: &SpanTable<crate::Span>,
    failure: hashql_diagnostics::Failure<BasinDiagnosticCategory, hashql_core::span::SpanId>,
) -> String {
    let mut sources = Sources::new();
    sources.push(Source::new(input));
    let mut options = RenderOptions::new(Format::Ansi, &sources);
    options.color_depth = ColorDepth::Monochrome;
    failure.into_issues().render(options, &mut &*spans)
}

#[test]
fn bare_unicode_symbol_disjoint_from_xid() {
    for char in '\0'..=char::MAX {
        if is_bare_unicode_symbol(char) {
            assert!(!char.is_ascii());
            assert!(
                !char.is_xid_start(),
                "bare unicode symbol U+{:04X} must not be XID_Start",
                u32::from(char)
            );
            assert!(
                matches!(
                    char.general_category(),
                    GeneralCategory::MathSymbol | GeneralCategory::OtherSymbol
                ),
                "bare unicode symbol U+{:04X} must be Sm or So",
                u32::from(char)
            );
        }
    }

    // U+2118 `℘` (`Sm` ∩ `XID_Start`) and U+212E `℮` (`So` ∩ `XID_Start`) are lexical, not bare
    // symbols.
    assert!(!is_bare_unicode_symbol('\u{2118}'));
    assert!(!is_bare_unicode_symbol('\u{212E}'));
    // Non-ASCII punctuation (`\p{P}`) stays outside bare symbols and requires backticks.
    assert!(!is_bare_unicode_symbol('\u{2026}'));
    assert!(!is_bare_unicode_symbol('\u{00A7}'));
    // Math and other symbols outside XID_Start are bare symbols.
    assert!(is_bare_unicode_symbol('\u{2295}'));
    assert!(is_bare_unicode_symbol('\u{2265}'));
    assert!(is_bare_unicode_symbol('\u{2191}'));
    assert!(is_bare_unicode_symbol('\u{27F2}'));
}

#[test]
fn ident_unified_and_nfc() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    let bare = parser
        .parse_ident_in("foo", Global)
        .expect("bare ident parses")
        .value;
    let quoted = parser
        .parse_ident_in("`foo`", Global)
        .expect("quoted ident parses")
        .value;
    assert_eq!(bare.value, quoted.value);

    // NFD `e` + combining acute normalizes to NFC `é` in both bare and quoted forms.
    let precomposed = parser
        .parse_ident_in("caf\u{00E9}", Global)
        .expect("precomposed ident parses")
        .value;
    let decomposed = parser
        .parse_ident_in("cafe\u{0301}", Global)
        .expect("decomposed ident parses")
        .value;
    let quoted_decomposed = parser
        .parse_ident_in("`cafe\u{0301}`", Global)
        .expect("quoted decomposed ident parses")
        .value;
    assert_eq!(precomposed.value, decomposed.value);
    assert_eq!(precomposed.value, quoted_decomposed.value);

    for (source, expected) in [
        ("_0", "_0"),
        ("_internal", "_internal"),
        ("\u{2118}", "\u{2118}"),
        ("`let`", "let"),
        ("`>=`", ">="),
        ("`+`", "+"),
        ("`<`", "<"),
        ("`>`", ">"),
        ("`|`", "|"),
        ("`[]`", "[]"),
        ("`.`", "."),
        ("`->`", "->"),
        ("`:`", ":"),
        ("`:=`", ":="),
        ("`\\`", "\\"),
        ("`\u{2295}`", "\u{2295}"),
        ("`\u{2026}`", "\u{2026}"),
        (
            "`https://blockprotocol.org/@blockprotocol/types/entity/`",
            "https://blockprotocol.org/@blockprotocol/types/entity/",
        ),
        ("`https://[2001:db8::1]/`", "https://[2001:db8::1]/"),
        ("`https://example.com/a::b/`", "https://example.com/a::b/"),
        ("+", "+"),
        (">=", ">="),
        ("!&&", "!&&"),
        ("||", "||"),
        (".", "."),
        ("[]", "[]"),
        ("\u{2295}", "\u{2295}"),
    ] {
        let ident = parser
            .parse_ident_in(source, Global)
            .unwrap_or_else(|failure| panic!("expected `{source}` to parse: {failure:?}"))
            .value;
        assert_eq!(ident.value, heap.alloc_symbol(expected), "source={source}");
    }
}

#[test]
fn ident_rejections() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    let cases = [
        ("", BasinDiagnosticCategory::EmptyInput),
        ("   // comment only", BasinDiagnosticCategory::EmptyInput),
        ("_", BasinDiagnosticCategory::UnexpectedToken),
        ("123", BasinDiagnosticCategory::UnexpectedToken),
        (":", BasinDiagnosticCategory::UnexpectedToken),
        ("::", BasinDiagnosticCategory::UnexpectedToken),
        (
            "``",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::EmptyQuotedIdent),
        ),
        (
            "`unclosed",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::UnterminatedQuotedIdent),
        ),
        (
            "`foo'0`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::ReservedApostrophe),
        ),
        (
            "`https://example.com/a'b/`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::ReservedApostrophe),
        ),
        (
            "'marker",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::ReservedApostrophe),
        ),
        (
            "`foo bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentWhitespace),
        ),
        (
            "`foo\tbar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentWhitespace),
        ),
        (
            "`foo\nbar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentWhitespace),
        ),
        (
            "`foo\u{00A0}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentWhitespace),
        ),
        (
            "`foo\x07bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "`foo\u{200B}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "`foo\u{FEFF}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "`foo\u{202E}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "`foo\u{2066}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "`foo\u{E000}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "`foo\u{0378}bar`",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        ),
        (
            "\u{2026}",
            BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::UnrecognizedCharacter),
        ),
        ("+\u{2118}", BasinDiagnosticCategory::ExpectedEof),
        ("foo bar", BasinDiagnosticCategory::ExpectedEof),
        ("foo+", BasinDiagnosticCategory::ExpectedEof),
        ("+ -", BasinDiagnosticCategory::ExpectedEof),
        ("..", BasinDiagnosticCategory::UnexpectedToken),
        ("[ ]", BasinDiagnosticCategory::UnexpectedToken),
    ];

    for (input, expected) in cases {
        let err = parser
            .parse_ident_in(input, Global)
            .expect_err("expected invalid identifier to fail");
        assert_eq!(err.primary.category, expected, "input={input:?}");
    }
}

#[test]
fn line_comments_and_no_block_comments() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    let ident = parser
        .parse_ident_in("+// trailing comment", Global)
        .expect("operator before line comment parses")
        .value;
    assert_eq!(ident.value, heap.alloc_symbol("+"));

    let ty = parser
        .parse_type_in("Integer // line comment\n | String", Global)
        .expect("type with line comment parses")
        .value;
    assert!(matches!(ty.kind, TypeKind::Union(_)));

    let slash_star = parser
        .parse_ident_in("/*", Global)
        .expect("`/*` parses as bare symbol without block comments")
        .value;
    assert_eq!(slash_star.value, heap.alloc_symbol("/*"));
}

#[test]
fn types_structural_and_no_mixed_precedence() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    let list_never = parser
        .parse_type_in("List<!>", Global)
        .expect("List<!> parses")
        .value;
    let TypeKind::Path(path) = list_never.kind else {
        panic!("expected path type");
    };
    assert_eq!(path.segments.len(), 1);
    let PathSegmentArgument::Argument(arg) = &path.segments[0].arguments[0] else {
        panic!("expected generic argument");
    };
    let TypeKind::Path(never_path) = &arg.r#type.kind else {
        panic!("expected Never path");
    };
    assert_eq!(never_path.segments[0].name.value, sym::symbol::exclamation);

    let compact_union = parser
        .parse_type_in("!|?", Global)
        .expect("!|? parses")
        .value;
    let TypeKind::Union(union) = compact_union.kind else {
        panic!("expected union");
    };
    assert_eq!(union.types.len(), 2);

    for valid in [
        "List<Option<Integer>>",
        "List<`>`>",
        "`!` & (`!`::`!` & _)",
        "(`<`: Int, `>`: Bool,)",
        "(field:::Root)",
        "Foo<T:::Bound,>",
        "(::Foo)",
        "(::Foo, Bar,)",
        "(:)",
        "()",
        "(Int,)",
        "(A | B) & C",
        "A | (B & C)",
        "Int & (String | Boolean) & Char",
    ] {
        parser
            .parse_type_in(valid, Global)
            .unwrap_or_else(|failure| panic!("expected `{valid}` to parse: {failure:?}"));
    }

    for mixed in ["A | B & C", "A & B | C", "Int & String | Boolean & Char"] {
        let err = parser
            .parse_type_in(mixed, Global)
            .expect_err("mixed `|` and `&` must fail");
        assert_eq!(
            err.primary.category,
            BasinDiagnosticCategory::MixedTypeOperators,
            "input={mixed}"
        );
    }

    for doubled in ["Int || String", "Int && String"] {
        let err = parser
            .parse_type_in(doubled, Global)
            .expect_err("doubled type operator must fail");
        assert_eq!(
            err.primary.category,
            BasinDiagnosticCategory::DoubleTypeOperator,
            "input={doubled}"
        );
    }

    let err = parser
        .parse_type_in("Vec<>", Global)
        .expect_err("empty generics must fail");
    assert_eq!(err.primary.category, BasinDiagnosticCategory::EmptyGenerics);
}

#[test]
fn struct_recovery_never_loops() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    for malformed in [
        "(a: Int, _)",
        "(a: Int, !)",
        "(a: Int, ?)",
        "(a: Int, (Int))",
        "(a: Int, ::Foo)",
        "(a: Int, b Int)",
        "(name String)",
        "(, Int)",
        "(Int,, Str)",
        "Foo<|>",
        "Foo<, Int>",
        "Foo<T,, U>",
    ] {
        let doc = parse_cst_in::<TypeGrammar, _>(malformed, ParserOptions::default(), Global);
        assert_eq!(doc.green().to_string(), malformed);
        parser
            .parse_type_in(malformed, Global)
            .expect_err("malformed type must fail");
    }
}

#[test]
fn expr_paths_and_postfix_access() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    let underscore = parser
        .parse_expr_in("_", Global)
        .expect("underscore expr parses")
        .value;
    assert!(matches!(underscore.kind, ExprKind::Underscore));

    for valid in [
        "foo",
        "::core::math::+",
        "::core::cmp::>=",
        "::core::cmp::<",
        "+",
        ">=",
        "!&&",
        ".",
        "[]",
        "`+`<Integer>",
        "`https://example.com/a::b/`::Name",
        "foo.bar",
        "foo.`<`",
        "foo.0",
        "foo.0.1",
        "foo[0]",
        "foo[bar]",
        "foo[bar.0]",
        "foo[foo[foo[0]]]",
        "Vec<Int>[0]",
        "Result<T, E>.value",
        "foo.bar[0].baz[42].qux",
        "values[`[]`]",
    ] {
        parser
            .parse_expr_in(valid, Global)
            .unwrap_or_else(|failure| panic!("expected `{valid}` to parse: {failure:?}"));
    }

    let overflow = parser
        .parse_expr_in("foo.18446744073709551616", Global)
        .expect_err("overflowing tuple field index must fail");
    assert_eq!(
        overflow.primary.category,
        BasinDiagnosticCategory::FieldIndexOverflow
    );

    for invalid in [
        "",
        ".foo",
        "[0]",
        "foo.",
        "foo.@bar",
        "foo[]",
        "values[[]]",
        "foo[0",
        "_.foo",
        "foo:bar",
        "foo::::bar",
        "foo::",
        "::",
        "foo$bar",
    ] {
        parser
            .parse_expr_in(invalid, Global)
            .expect_err("invalid expression must fail");
    }
}

#[test]
fn nesting_limit_boundaries() {
    const OPTIONS: ParserOptions = ParserOptions { nesting_limit: 3 };
    let parse_expr = |source: &str, options: ParserOptions| {
        let heap = Heap::new();
        let mut spans = SpanTable::new(SourceId::new_unchecked(0));
        Parser::new(&heap, &mut spans, options)
            .parse_expr_in(source, Global)
            .map(drop)
            .map_err(|failure| failure.primary.category)
    };
    let parse_type = |source: &str, options: ParserOptions| {
        let heap = Heap::new();
        let mut spans = SpanTable::new(SourceId::new_unchecked(0));
        Parser::new(&heap, &mut spans, options)
            .parse_type_in(source, Global)
            .map(drop)
            .map_err(|failure| failure.primary.category)
    };

    assert_eq!(parse_expr("x[x[x]]", OPTIONS), Ok(()));
    assert_eq!(
        parse_expr("x[x[x]].f", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
    assert_eq!(parse_expr("x.f[x[x]]", OPTIONS), Ok(()));
    assert_eq!(
        parse_expr("x.f.g[x]", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
    assert_eq!(
        parse_expr("x[x[x]][x]", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
    assert_eq!(parse_expr("x[Vec<Int>]", OPTIONS), Ok(()));
    assert_eq!(
        parse_expr("x[Vec<Int>].f", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
    assert_eq!(parse_expr("a.b.b", OPTIONS), Ok(()));
    assert_eq!(
        parse_expr("a.b.b.b", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );

    assert_eq!(parse_type("List<List<Int>>", OPTIONS), Ok(()));
    assert_eq!(
        parse_type("List<List<List<Int>>>", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
    assert_eq!(parse_type("(a: (a: Int))", OPTIONS), Ok(()));
    assert_eq!(
        parse_type("(a: (a: (a: Int)))", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
    assert_eq!(parse_type("((Int,),)", OPTIONS), Ok(()));
    assert_eq!(
        parse_type("(((Int,),),)", OPTIONS),
        Err(BasinDiagnosticCategory::NestingLimit)
    );

    let mut nested = String::from("x");
    for suffix in 0..255_usize {
        let mut next = String::with_capacity(nested.len() + 3 + suffix * 2);
        next.push_str("x[");
        next.push_str(&nested);
        next.push(']');
        next.extend(iter::repeat_n(".f", suffix));
        nested = next;
    }
    assert_eq!(
        parse_expr(&nested, ParserOptions::default()),
        Err(BasinDiagnosticCategory::NestingLimit)
    );
}

#[test]
fn small_stack_parse_and_iterative_drop() {
    let handle = thread::Builder::new()
        .stack_size(128 * 1024)
        .spawn(|| {
            let max_default_chain = format!("a{}", ".b".repeat(255));
            let doc = parse_cst_in::<ExprGrammar, _>(
                &max_default_chain,
                ParserOptions::default(),
                Global,
            );
            assert!(doc.is_valid());
            assert_eq!(usize::from(doc.green().text_len()), max_default_chain.len());
            drop(doc);

            let over_nested = format!("{}Int{}", "List<".repeat(10_000), ">".repeat(10_000));
            let doc =
                parse_cst_in::<TypeGrammar, _>(&over_nested, ParserOptions::default(), Global);
            assert_eq!(usize::from(doc.green().text_len()), over_nested.len());
            assert_eq!(doc.errors().len(), 1);
            drop(doc);
        })
        .expect("spawn 128 KiB thread");
    handle
        .join()
        .expect("parse and drop must not overflow 128 KiB stack");

    let deep_chain = format!("a{}", ".b".repeat(2_000));
    let deep_doc = parse_cst_in::<ExprGrammar, _>(
        &deep_chain,
        ParserOptions {
            nesting_limit: 2_500,
        },
        Global,
    );
    assert!(deep_doc.is_valid());
    let drop_handle = thread::Builder::new()
        .stack_size(128 * 1024)
        .spawn(move || drop(deep_doc))
        .expect("spawn 128 KiB drop thread");
    drop_handle
        .join()
        .expect("iterative drop must not overflow 128 KiB stack");
}

#[test]
fn linear_time_malformed_stress() {
    let cases = [
        format!("Foo<{}>", "|".repeat(50_000)),
        format!("Foo<{}>", "|+".repeat(25_000)),
        format!("(a: Int, {})", "|".repeat(50_000)),
        format!("a{}", ".b".repeat(50_000)),
    ];

    for source in &cases {
        let doc = parse_cst_in::<TypeGrammar, _>(source, ParserOptions::default(), Global);
        assert_eq!(doc.green().to_string(), *source);
    }

    let expr_doc = parse_cst_in::<ExprGrammar, _>(&cases[3], ParserOptions::default(), Global);
    assert_eq!(expr_doc.green().to_string(), cases[3]);
}

#[test]
fn parse_cache_reuse() {
    let heap = Heap::new();
    let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    let mut cache = ParseCache::new();
    let mut parser = Parser::new(&heap, &mut spans, ParserOptions::default());

    for _ in 0..10 {
        let ty = parser
            .parse_type_with_cache_in("List<Integer | String>", &mut cache, Global)
            .expect("cached type parses")
            .value;
        assert!(matches!(ty.kind, TypeKind::Path(_)));

        let expr = parser
            .parse_expr_with_cache_in("foo.bar[0]", &mut cache, Global)
            .expect("cached expr parses")
            .value;
        assert!(matches!(expr.kind, ExprKind::Index(_)));

        let ident = parser
            .parse_ident_with_cache_in("`https://example.com/`", &mut cache, Global)
            .expect("cached ident parses")
            .value;
        assert_eq!(ident.value, heap.alloc_symbol("https://example.com/"));

        let path = parser
            .parse_path_with_cache_in("::core::math::+", &mut cache, Global)
            .expect("cached path parses")
            .value;
        assert!(path.rooted);
    }
}

#[test]
fn diagnostic_snapshots() {
    let cases = [
        (
            "mixed_type_operators",
            "A | B & C",
            render_type_err("A | B & C"),
        ),
        (
            "double_pipe_type",
            "Int || String",
            render_type_err("Int || String"),
        ),
        ("empty_generics", "Vec<>", render_type_err("Vec<>")),
        (
            "unclosed_tuple",
            "(Int, String",
            render_type_err("(Int, String"),
        ),
        (
            "quoted_apostrophe",
            "`https://example.com/a'b/`",
            render_ident_err("`https://example.com/a'b/`"),
        ),
        (
            "quoted_bidi_format",
            "`foo\u{202E}bar`",
            render_ident_err("`foo\u{202E}bar`"),
        ),
        (
            "quoted_whitespace",
            "`foo bar`",
            render_ident_err("`foo bar`"),
        ),
        ("empty_index", "foo[]", render_expr_err("foo[]")),
        (
            "field_index_overflow",
            "foo.18446744073709551616",
            render_expr_err("foo.18446744073709551616"),
        ),
    ];

    for (name, input, rendered) in cases {
        insta::with_settings!({
            prepend_module_to_snapshot => false,
        }, {
            insta::assert_snapshot!(name, rendered, input);
        });
    }
}

#[test]
fn unclosed_bracket_insert_patch() {
    for (input, expected_label, expected_insert, expected_fixed) in
        [("a[0.f", 3..4, 3..3, "a[0].f"), ("a[0", 3..3, 3..3, "a[0]")]
    {
        let heap = Heap::new();
        let mut spans = SpanTable::new(SourceId::new_unchecked(0));
        let failure = Parser::new(&heap, &mut spans, ParserOptions::default())
            .parse_expr_in(input, Global)
            .expect_err("expected unclosed bracket error");

        let issues = failure.into_issues();
        let mut sources = Sources::new();
        sources.push(Source::new(input));
        let mut options = RenderOptions::new(Format::Ansi, &sources);
        options.color_depth = ColorDepth::Monochrome;
        let rendered = issues.render(options, &mut &spans);
        assert!(
            rendered.contains(expected_fixed),
            "rendered suggestion for `{input}` should contain `{expected_fixed}`:\n{rendered}"
        );
        if input == "a[0.f" {
            assert!(
                !rendered.contains("a[0]f"),
                "rendered suggestion for `{input}` must not delete `.`:\n{rendered}"
            );
        }

        let mut visited_ranges = Vec::new();
        let [diagnostic] = issues.into_vec().try_into().expect("one diagnostic");
        let _: hashql_diagnostics::Diagnostic<BasinDiagnosticCategory, hashql_core::span::SpanId> =
            diagnostic.map_spans(|span_id| {
                let range = spans.get(span_id).expect("span recorded").range;
                visited_ranges.push(usize::from(range.start())..usize::from(range.end()));
                span_id
            });
        assert_eq!(
            visited_ranges.as_slice(),
            &[expected_label, 1..2, expected_insert]
        );

        let patched = Parser::new(&heap, &mut spans, ParserOptions::default())
            .parse_expr_in(expected_fixed, Global);
        assert!(
            patched.is_ok(),
            "patched `{expected_fixed}` should parse cleanly: {patched:?}"
        );
    }
}

#[test]
fn leading_zero_indices_normalize() {
    use hashql_ast::node::expr::ExprKind;
    use hashql_core::value::Primitive;

    for (input, expected_raw, expected_i32, expected_f64) in [
        ("a[0]", "0", Some(0), 0.0),
        ("a[00]", "0", Some(0), 0.0),
        ("a[01]", "1", Some(1), 1.0),
        ("a[002]", "2", Some(2), 2.0),
        ("a[42]", "42", Some(42), 42.0),
        (
            "a[00999999999999999999999999]",
            "999999999999999999999999",
            None,
            1e24,
        ),
    ] {
        let heap = Heap::new();
        let mut spans = SpanTable::new(SourceId::new_unchecked(0));
        let expr = Parser::new(&heap, &mut spans, ParserOptions::default())
            .parse_expr_in(input, Global)
            .expect("valid index should parse")
            .value;

        let ExprKind::Index(index_expr) = expr.kind else {
            panic!("expected index expression for `{input}`");
        };
        let ExprKind::Literal(literal) = index_expr.index.kind else {
            panic!("expected literal index for `{input}`");
        };
        let Primitive::Integer(integer) = literal.kind else {
            panic!("expected integer literal for `{input}`");
        };
        assert_eq!(integer.as_symbol().as_str(), expected_raw);
        assert_eq!(integer.as_i32(), expected_i32);
        assert!((integer.as_f64() - expected_f64).abs() <= expected_f64.abs() * 1e-12);
        assert_eq!(integer.as_real().to_string(), expected_raw);
    }

    for (input, expected_field) in [("a.0", "0"), ("a.00", "00"), ("a.002", "002")] {
        let heap = Heap::new();
        let mut spans = SpanTable::new(SourceId::new_unchecked(0));
        let expr = Parser::new(&heap, &mut spans, ParserOptions::default())
            .parse_expr_in(input, Global)
            .expect("valid field index should parse")
            .value;

        let ExprKind::Field(field_expr) = expr.kind else {
            panic!("expected field expression for `{input}`");
        };
        assert_eq!(field_expr.field.value.as_str(), expected_field);
    }
}

#[test]
fn trailing_invalid_tokens_bounded() {
    let options = ParserOptions::default();
    let invalid_run = format!("foo {}", "\"".repeat(1_000));
    let valid_then_invalid = format!("foo bar {}", "\"".repeat(1_000));

    for (source, expected_errors) in [(&invalid_run, 2_usize), (&valid_then_invalid, 1_usize)] {
        let ident = parse_cst_in::<IdentGrammar, _>(source, options, Global);
        assert_eq!(ident.green().to_string(), *source);
        assert_eq!(ident.errors().len(), expected_errors);

        let path = parse_cst_in::<PathGrammar, _>(source, options, Global);
        assert_eq!(path.green().to_string(), *source);
        assert_eq!(path.errors().len(), expected_errors);

        let ty = parse_cst_in::<TypeGrammar, _>(source, options, Global);
        assert_eq!(ty.green().to_string(), *source);
        assert_eq!(ty.errors().len(), expected_errors);

        let expr = parse_cst_in::<ExprGrammar, _>(source, options, Global);
        assert_eq!(expr.green().to_string(), *source);
        assert_eq!(expr.errors().len(), expected_errors);
    }
}

#[property_test]
fn lossless_roundtrip_all_grammars(source: String) {
    let options = ParserOptions::default();

    let ident_doc = parse_cst_in::<IdentGrammar, _>(&source, options, Global);
    prop_assert_eq!(ident_doc.green().to_string(), source.as_str());

    let path_doc = parse_cst_in::<PathGrammar, _>(&source, options, Global);
    prop_assert_eq!(path_doc.green().to_string(), source.as_str());

    let type_doc = parse_cst_in::<TypeGrammar, _>(&source, options, Global);
    prop_assert_eq!(type_doc.green().to_string(), source.as_str());

    let expr_doc = parse_cst_in::<ExprGrammar, _>(&source, options, Global);
    prop_assert_eq!(expr_doc.green().to_string(), source.as_str());
}
