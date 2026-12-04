#![expect(
    clippy::significant_drop_tightening,
    reason = "criterion_group! owns the Criterion instance"
)]

extern crate alloc;

use alloc::alloc::Global;
use core::{fmt::Write as _, hint::black_box};

use codspeed_criterion_compat::{Criterion, Throughput, criterion_group, criterion_main};
use hashql_core::{heap::Heap, span::SpanTable};
use hashql_diagnostics::source::SourceId;
use hashql_syntax_basin::{
    Parser, ParserOptions,
    bench::{parse_expr_cst, parse_path_cst, parse_type_cst, tokenize},
};

const PATH: &str = "::graph::types::knowledge::entity::Entity<List<Map<String, \
                    ::core::option::Option<Integer>>>, (name: String, count: Integer)>";

const FIELD_SUFFIXES: [&str; 4] = [
    ": String,",
    ": Integer | Null, // optional",
    ": List<Map<String, ::graph::EntityId>>,",
    ": (url: `https://blockprotocol.org/@blockprotocol/types/property-type/name/`, value: Number \
     & Positive),",
];

/// Builds a struct type whose fields cycle through scalar, union, generic, and nested struct
/// shapes.
fn struct_type(fields: usize) -> String {
    let mut source = String::from("(\n");
    for (index, suffix) in FIELD_SUFFIXES.iter().cycle().take(fields).enumerate() {
        writeln!(source, "    field_{index}{suffix}").expect("writing into a String cannot fail");
    }
    source.push(')');
    source
}

/// Builds a postfix access chain mixing field access, integer indexing, and quoted fields.
fn access_chain(links: usize) -> String {
    let mut source = String::from("entity");
    for index in 0..links {
        write!(source, ".field_{index}[{index}].`label-{index}`")
            .expect("writing into a String cannot fail");
    }
    source
}

fn lex(criterion: &mut Criterion) {
    let mut group = criterion.benchmark_group("lexer");
    let realistic_types = "    ::core::option::Option<(first_name: String, item_count: Integer, \
                           nested_items: List<Map<String, EntityId>>) | !> // comment line here\n"
        .repeat(40);
    let ascii_idents =
        "identifier_one long_camel_case_name_123 another_field_name _private_var_42 ".repeat(80);
    let line_comments = "// This is a realistic Basin line comment describing a type constraint \
                         or query invariant\n"
        .repeat(60);
    let quoted_idents =
        "`https://blockprotocol.org/@blockprotocol/types/entity/` `>=` `let` ".repeat(60);
    let integers_and_symbols = "1234567890 + 9876543210 * 42 ** 8 / 3 ++ 999999 ".repeat(80);
    let whitespace = "        \t\t    \n    identifier    \t\t   ".repeat(120);
    let unicode = "\u{3b1}\u{3b2}\u{3b3} +\u{2295}+ \u{3b4}_1 ".repeat(120);

    for (name, source) in [
        ("short_ident", "Int"),
        ("generic_path", "::core::option::Option<List<Integer>>"),
        ("postfix_expr", "entity.items[0].metadata.score"),
        (
            "quoted_url_path",
            "`https://blockprotocol.org/@blockprotocol/types/entity/`::Entity",
        ),
        ("realistic_types", realistic_types.as_str()),
        ("ascii_idents", ascii_idents.as_str()),
        ("line_comments", line_comments.as_str()),
        ("quoted_idents", quoted_idents.as_str()),
        ("integers_and_symbols", integers_and_symbols.as_str()),
        ("whitespace", whitespace.as_str()),
        ("unicode", unicode.as_str()),
    ] {
        group.throughput(Throughput::Bytes(source.len() as u64));
        group.bench_function(name, |bencher| bencher.iter(|| tokenize(black_box(source))));
    }
    group.finish();
}

fn parse(criterion: &mut Criterion) {
    let mut group = criterion.benchmark_group("parser");
    let r#type = struct_type(48);
    let expr = access_chain(32);

    group.throughput(Throughput::Bytes(PATH.len() as u64));
    group.bench_function("path_cst", |bencher| {
        bencher.iter(|| parse_path_cst(black_box(PATH)));
    });

    group.throughput(Throughput::Bytes(r#type.len() as u64));
    group.bench_function("type_cst", |bencher| {
        bencher.iter(|| parse_type_cst(black_box(&r#type)));
    });
    group.bench_function("type_ast", |bencher| {
        bencher.iter(|| {
            let heap = Heap::new();
            let mut spans = SpanTable::new(SourceId::new_unchecked(0));
            black_box(
                Parser::new(&heap, &mut spans, ParserOptions::default())
                    .parse_type_in(black_box(&r#type), Global)
                    .expect("benchmark type should parse"),
            );
        });
    });

    group.throughput(Throughput::Bytes(expr.len() as u64));
    group.bench_function("expr_cst", |bencher| {
        bencher.iter(|| parse_expr_cst(black_box(&expr)));
    });
    group.bench_function("expr_ast", |bencher| {
        bencher.iter(|| {
            let heap = Heap::new();
            let mut spans = SpanTable::new(SourceId::new_unchecked(0));
            black_box(
                Parser::new(&heap, &mut spans, ParserOptions::default())
                    .parse_expr_in(black_box(&expr), Global)
                    .expect("benchmark expression should parse"),
            );
        });
    });
    group.finish();
}

criterion_group!(benches, lex, parse);
criterion_main!(benches);
