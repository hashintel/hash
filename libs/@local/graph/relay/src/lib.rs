//! # HASH Graph Relay
//!
//! Reads entity changes from the Graph's transactional outbox and publishes them to the message
//! queue.
//!
//! ## Workspace dependencies
#![doc = simple_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

use core::{
    num::NonZero,
    pin::{Pin, pin},
    time::Duration,
};

use error_stack::{Report, ResultExt as _};
use futures::{FutureExt as _, TryStreamExt as _};
use hash_graph_postgres_store::store::{
    AsClient, EntityOutboxMatch, NoTransaction, PostgresStore, TransactionState,
};
use tokio::time::sleep;

/// The step at which the relay failed.
#[derive(Debug, Copy, Clone, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum RelayError {
    #[display("could not request the relay's lock")]
    Lock,
    #[display("could not read the relay's cursor")]
    ReadCursor,
    #[display("could not read the outbox")]
    ReadOutbox,
    #[display("could not check what the creators of the subscriptions may view")]
    CheckPermissions,
    #[display("could not publish an outbox event")]
    Publish,
    #[display("could not store the relay's cursor")]
    StoreCursor,
    #[display("could not release the relay's lock")]
    Unlock,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, derive_more::Display, derive_more::Error)]
#[display("could not publish the event")]
pub struct PublishError;

/// Where the relay publishes the events it reads from the outbox.
pub trait Publisher {
    /// Publishes the event of `matched`, also for the subscriptions it matches.
    ///
    /// The relay moves its cursor past the event once this returns `Ok`, so the receiver has to
    /// hold the event by then. The relay publishes an event again if it could not store the
    /// cursor after publishing it, so the receiver has to expect an event more than once.
    ///
    /// # Errors
    ///
    /// - if the receiver did not take the event
    fn publish(
        &self,
        matched: &EntityOutboxMatch,
    ) -> impl Future<Output = Result<(), Report<PublishError>>> + Send;
}

#[derive(Debug, Clone)]
pub struct RelayConfig {
    /// The name the relay takes its lock and stores its cursor under.
    pub name: String,
    /// The most events the relay reads from the outbox at once.
    pub page_size: NonZero<u32>,
    /// How long the relay waits before it reads again after it found no event, or asks for its
    /// lock again after another connection held it.
    pub poll_interval: Duration,
}

/// Publishes the next page of the outbox after the cursor of `relay` and returns how many events
/// it published.
///
/// An event is published with those of its matching subscriptions whose creator may view the
/// changed entity.
///
/// The events are published in cursor order. The cursor of the last published event is stored
/// once the page is through or a publication failed, so an event that failed, and every event
/// after it, is read again by the next call. An event is published a second time if its
/// publication succeeded and storing the cursor failed.
///
/// # Errors
///
/// - [`ReadCursor`] or [`ReadOutbox`] if the page could not be read. Nothing is published then.
/// - [`CheckPermissions`] if it could not be read what the creators of the subscriptions may view.
///   Nothing is published then.
/// - [`Publish`] if an event could not be published
/// - [`StoreCursor`] if the cursor could not be stored
///
/// [`ReadCursor`]: RelayError::ReadCursor
/// [`ReadOutbox`]: RelayError::ReadOutbox
/// [`CheckPermissions`]: RelayError::CheckPermissions
/// [`Publish`]: RelayError::Publish
/// [`StoreCursor`]: RelayError::StoreCursor
pub async fn publish_page<C, S, P>(
    store: &PostgresStore<C, S>,
    publisher: &P,
    relay: &str,
    page_size: NonZero<u32>,
) -> Result<usize, Report<RelayError>>
where
    C: AsClient,
    S: TransactionState,
    P: Publisher + Sync,
{
    let cursor = store
        .entity_outbox_cursor(relay)
        .await
        .change_context(RelayError::ReadCursor)?;
    let mut events: Vec<_> = store
        .entity_outbox_matches_after(cursor, page_size)
        .try_collect()
        .await
        .change_context(RelayError::ReadOutbox)?;
    store
        .retain_viewable_subscriptions(&mut events)
        .await
        .change_context(RelayError::CheckPermissions)?;

    let mut count = 0;
    let mut last_published = None;
    let mut failure = None;
    for matched in &events {
        if let Err(error) = publisher.publish(matched).await {
            failure = Some(error.change_context(RelayError::Publish));
            break;
        }
        count += 1;
        last_published = Some(matched.event.cursor);
    }

    if let Some(cursor) = last_published {
        store
            .store_entity_outbox_cursor(relay, cursor)
            .await
            .change_context(RelayError::StoreCursor)?;
    }
    failure.map_or(Ok(count), Err)
}

/// Publishes the outbox until `shutdown` completes.
///
/// Only the connection that holds the lock of the relay's name publishes. While another
/// connection holds it, this one keeps asking for it. `store` has to stay on one connection: the
/// lock belongs to that connection, and losing the connection fails the next read instead of
/// leaving a relay that publishes without the lock.
///
/// `shutdown` is checked between pages, so a page that was started is published to its end.
///
/// The lock is released before this returns, also when publishing failed. If the future is
/// dropped instead, the connection keeps the lock until it closes or until a later `run` under the
/// same name on it returns.
///
/// # Errors
///
/// - [`Lock`] if the lock could not be requested
/// - every error of [`publish_page`]
/// - [`Unlock`] if the lock could not be released or the connection no longer held it
///
/// [`Lock`]: RelayError::Lock
/// [`Unlock`]: RelayError::Unlock
pub async fn run<C, P>(
    store: &PostgresStore<C, NoTransaction>,
    publisher: &P,
    config: &RelayConfig,
    shutdown: impl Future<Output = ()>,
) -> Result<(), Report<RelayError>>
where
    C: AsClient,
    P: Publisher + Sync,
{
    let mut shutdown = pin!(shutdown);

    while !store
        .try_lock_entity_outbox_relay(&config.name)
        .await
        .change_context(RelayError::Lock)?
    {
        tokio::select! {
            () = &mut shutdown => return Ok(()),
            () = sleep(config.poll_interval) => {}
        }
    }

    let outcome = publish_until(store, publisher, config, shutdown).await;
    let unlocked = store
        .unlock_entity_outbox_relay(&config.name)
        .await
        .change_context(RelayError::Unlock)
        .and_then(|held| {
            held.then_some(())
                .ok_or_else(|| Report::new(RelayError::Unlock))
        });
    match (outcome, unlocked) {
        (Ok(()), Ok(())) => Ok(()),
        (Ok(()), Err(error)) | (Err(error), Ok(())) => Err(error),
        (Err(error), Err(unlock_error)) => Err(error.attach(format!("{unlock_error:#}"))),
    }
}

/// Publishes page after page until `shutdown` completes or a page fails.
async fn publish_until<C, P>(
    store: &PostgresStore<C, NoTransaction>,
    publisher: &P,
    config: &RelayConfig,
    mut shutdown: Pin<&mut impl Future<Output = ()>>,
) -> Result<(), Report<RelayError>>
where
    C: AsClient,
    P: Publisher + Sync,
{
    loop {
        let count = publish_page(store, publisher, &config.name, config.page_size).await?;
        if count > 0 {
            if shutdown.as_mut().now_or_never().is_some() {
                return Ok(());
            }
            continue;
        }
        tokio::select! {
            () = &mut shutdown => return Ok(()),
            () = sleep(config.poll_interval) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    /// The unit test run fails for a crate that runs no test.
    #[test]
    fn placeholder() {}
}
