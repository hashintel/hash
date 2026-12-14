#![cfg_attr(doc, doc = include_str!("../README.md"))]
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
#![feature(
    const_cmp,
    const_trait_impl,
    derive_const,
    impl_restriction,
    mut_restriction
)]
#![cfg_attr(test, feature(variant_count))]

extern crate alloc;

mod action;
mod actor;
mod attribution;
mod context;
mod event;
mod request;
mod target;

#[cfg(test)]
mod tests;

pub use self::{
    action::{ApiTokenVerb, AuditAction, AuditActionName, UserVerb, Verb},
    actor::AuditActor,
    attribution::{
        ActorAttribution, CallerAttribution, Contextual, Origin, OriginAttribution, StoreContext,
        Unrequested,
    },
    context::{AuditContext, TraceId},
    event::{AuditEvent, AuditEventId, Outcome},
    request::{ClientRequest, RequestId},
    target::{Target, TargetId, TargetKind},
};
