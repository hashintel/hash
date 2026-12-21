use core::{assert_matches, error::Error};

use hash_graph_postgres_store::permissions::PrincipalError;
use hash_graph_store::account::AccountStore as _;
use pretty_assertions::assert_eq;
use type_system::principal::{
    PrincipalId,
    actor::{ActorId, UserId},
};
use uuid::Uuid;

use crate::DatabaseTestWrapper;

#[tokio::test]
async fn create_user() -> Result<(), Box<dyn Error>> {
    let mut db = DatabaseTestWrapper::new().await;
    let (mut client, _actor_id) = db.seed().await?;

    let user_id = client.create_user(None).await?;
    assert!(client.is_user(user_id).await?);

    Ok(())
}

#[tokio::test]
async fn create_user_with_id() -> Result<(), Box<dyn Error>> {
    let mut db = DatabaseTestWrapper::new().await;
    let (mut client, _actor_id) = db.seed().await?;

    let id = Uuid::now_v7();
    let user_id = client.create_user(Some(id)).await?;
    assert_eq!(user_id, UserId::new(id));

    assert!(client.is_user(user_id).await?);

    Ok(())
}

#[tokio::test]
async fn delete_user() -> Result<(), Box<dyn Error>> {
    let mut db = DatabaseTestWrapper::new().await;
    let (mut client, _actor_id) = db.seed().await?;

    let user_id = client.create_user(None).await?;
    assert!(client.is_user(user_id).await?);

    client
        .delete_principal(PrincipalId::Actor(ActorId::User(user_id)))
        .await?;
    assert!(!client.is_user(user_id).await?);

    Ok(())
}

#[tokio::test]
async fn create_user_with_duplicate_id() -> Result<(), Box<dyn Error>> {
    let mut db = DatabaseTestWrapper::new().await;
    let (mut client, _actor_id) = db.seed().await?;

    let user_id = client.create_user(Some(Uuid::now_v7())).await?;
    let result = client.create_user(Some(user_id.into())).await;
    drop(client);

    assert_matches!(
        result.expect_err("Creating a user with duplicate ID should fail").current_context(),
        PrincipalError::PrincipalAlreadyExists { id } if *id == PrincipalId::Actor(ActorId::User(user_id))
    );

    Ok(())
}

#[tokio::test]
async fn get_non_existent_user() -> Result<(), Box<dyn Error>> {
    let mut db = DatabaseTestWrapper::new().await;
    let (mut client, actor_id) = db.seed().await?;

    let non_existent_id = UserId::new(Uuid::now_v7());
    let result = client
        .acting_as(actor_id)
        .get_user_by_id(non_existent_id)
        .await?;

    assert!(
        result.is_none(),
        "Getting a non-existent user should return None"
    );

    Ok(())
}

#[tokio::test]
async fn delete_non_existent_user() -> Result<(), Box<dyn Error>> {
    let mut db = DatabaseTestWrapper::new().await;
    let (mut client, _actor_id) = db.seed().await?;

    let non_existent_id = UserId::new(Uuid::now_v7());
    let result = client.delete_user(non_existent_id).await;

    assert_matches!(
        result.expect_err("Deleting a non-existent user should fail").current_context(),
        PrincipalError::PrincipalNotFound { id } if *id == PrincipalId::Actor(ActorId::User(non_existent_id))
    );

    Ok(())
}
