//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]

fn main() {
    hashql_compiletest::runner::cli::run();
}
