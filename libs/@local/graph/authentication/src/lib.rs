#![cfg_attr(doc, doc = include_str!("../README.md"))]
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
#![expect(uncommon_codepoints, reason = "used by the zerocopy derive")]

extern crate alloc;

pub mod actor;
pub mod api_token;
pub mod cloudflare;
pub mod delegation;
pub mod jwt;
pub mod kratos;
