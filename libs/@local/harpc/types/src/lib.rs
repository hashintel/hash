//! # HaRPC Types
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![feature(
    // Language Features
    macro_metavar_expr,
)]

pub mod error_code;
pub mod procedure;
pub mod response_kind;
pub mod subsystem;
pub mod version;
