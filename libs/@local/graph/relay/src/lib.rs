//! # HASH Graph Relay
//!
//! Reads entity changes from the Graph's transactional outbox and publishes them to the message
//! queue.
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

use core::{
    future,
    num::NonZero,
    pin::{Pin, pin},
    time::Duration,
};

use error_stack::{Report, ResultExt as _};
use futures::TryStreamExt as _;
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
    #[display("could not check what the authors of the subscriptions may view")]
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
/// An event is published with those of its matching subscriptions whose authors may all view the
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
/// - [`CheckPermissions`] if it could not be read what the authors of the subscriptions may view.
///   Nothing is published then.
/// - [`Publish`] if an event could not be published. If the cursor could not be stored either, that
///   error is attached.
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
    let never = pin!(future::pending());
    publish_page_until(store, publisher, relay, page_size, never)
        .await
        .map(|page| page.published)
}

/// How far [`publish_page_until`] got.
struct Page {
    published: usize,
    stopped: bool,
}

/// Publishes a page as [`publish_page`] does until `stop` completes.
///
/// `stop` interrupts the read of the page and the publication of an event. An interrupted event
/// counts as not published, so the cursor stays before it. `stop` is not polled again once it has
/// completed.
async fn publish_page_until<C, S, P>(
    store: &PostgresStore<C, S>,
    publisher: &P,
    relay: &str,
    page_size: NonZero<u32>,
    mut stop: Pin<&mut impl Future<Output = ()>>,
) -> Result<Page, Report<RelayError>>
where
    C: AsClient,
    S: TransactionState,
    P: Publisher + Sync,
{
    let read = async {
        let cursor = store
            .entity_outbox_cursor(relay)
            .await
            .change_context(RelayError::ReadCursor)?;
        let mut events = store
            .entity_outbox_matches_after(cursor, page_size)
            .try_collect::<Vec<_>>()
            .await
            .change_context(RelayError::ReadOutbox)?;
        store
            .retain_viewable_subscriptions(&mut events)
            .await
            .change_context(RelayError::CheckPermissions)?;
        Ok::<_, Report<RelayError>>(events)
    };
    let events = tokio::select! {
        biased;
        () = stop.as_mut() => return Ok(Page { published: 0, stopped: true }),
        events = read => events?,
    };

    let mut count = 0;
    let mut last_published = None;
    let mut failure = None;
    let mut stopped = false;
    for matched in &events {
        let outcome = tokio::select! {
            biased;
            () = stop.as_mut() => {
                stopped = true;
                break;
            }
            outcome = publisher.publish(matched) => outcome,
        };
        if let Err(error) = outcome {
            failure = Some(error.change_context(RelayError::Publish).attach(format!(
                "the event at transaction {} and ordinal {} was not published",
                matched.event.cursor.transaction_id.get(),
                matched.event.cursor.ordinal
            )));
            break;
        }
        count += 1;
        last_published = Some(matched.event.cursor);
    }

    let stored = match last_published {
        Some(cursor) => store
            .store_entity_outbox_cursor(relay, cursor)
            .await
            .change_context(RelayError::StoreCursor),
        None => Ok(()),
    };
    match (failure, stored) {
        (None, Ok(())) => Ok(Page {
            published: count,
            stopped,
        }),
        (Some(error), Ok(())) | (None, Err(error)) => Err(error),
        (Some(error), Err(store_error)) => Err(error.attach(format!("{store_error:#}"))),
    }
}

/// Publishes the outbox until `shutdown` completes.
///
/// Only the connection that holds the lock of the relay's name publishes. While another
/// connection holds it, this one keeps asking for it. `store` has to stay on one connection: the
/// lock belongs to that connection, and losing the connection fails the next read instead of
/// leaving a relay that publishes without the lock. The page that was read before the connection
/// was lost is still published, possibly while another relay publishes the same events.
///
/// `store` is borrowed exclusively, because two calls that share a connection would share its
/// lock, and the first to return would release it for both.
///
/// The relay stops as soon as `shutdown` completes, also in the middle of a publication. The
/// event of that publication is published again by the next run, whether or not it reached its
/// receiver.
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
#[expect(
    clippy::needless_pass_by_ref_mut,
    reason = "the exclusive borrow keeps a second call from sharing the connection and its lock"
)]
pub async fn run<C, P>(
    store: &mut PostgresStore<C, NoTransaction>,
    publisher: &P,
    config: &RelayConfig,
    shutdown: impl Future<Output = ()>,
) -> Result<(), Report<RelayError>>
where
    C: AsClient,
    P: Publisher + Sync,
{
    let store = &*store;
    let mut shutdown = pin!(shutdown);

    let mut waiting = false;
    while !store
        .try_lock_entity_outbox_relay(&config.name)
        .await
        .change_context(RelayError::Lock)?
    {
        if !waiting {
            tracing::info!(
                relay = %config.name,
                "another connection holds the relay's lock, waiting for it"
            );
            waiting = true;
        }
        tokio::select! {
            () = &mut shutdown => return Ok(()),
            () = sleep(config.poll_interval) => {}
        }
    }
    tracing::info!(relay = %config.name, "took the relay's lock");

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

/// Publishes event after event until `shutdown` completes or a page fails.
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
        let page = publish_page_until(
            store,
            publisher,
            &config.name,
            config.page_size,
            shutdown.as_mut(),
        )
        .await?;
        if page.stopped {
            return Ok(());
        }
        if page.published > 0 {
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
