//! # HaRPC Net
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![feature(
    // Language Features
    stmt_expr_attributes,
    trait_alias,

    // Library Features
    error_generic_member_access
)]
#![cfg_attr(test, feature(async_fn_track_caller, core_io))]

extern crate alloc;

pub mod session;
pub mod transport;

mod macros;
mod stream;

#[cfg(feature = "test-utils")]
pub mod test_utils {
    pub use crate::session::server::session_id::test_utils::mock_session_id;
}
