use error_stack::Report;
use hash_graph_audit::{ActorAttribution, CallerAttribution, Contextual};
use hash_graph_authorization::policies::store::CreateWebResponse;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use type_system::principal::{
    actor::{ActorEntityUuid, ActorId, Ai, AiId, Machine, MachineId, User, UserId},
    actor_group::{ActorGroupId, Team, TeamId, Web, WebId},
};
use uuid::Uuid;

#[derive(Debug, Error)]
#[error("Could not insert account")]
pub struct AccountInsertionError;

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateUserActorParams {
    #[serde(skip)]
    pub user_id: Option<Uuid>,
    pub shortname: Option<String>,
    pub registration_complete: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateUserActorResponse {
    pub user_id: UserId,
    pub machine_id: MachineId,
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateMachineActorParams {
    pub identifier: String,
}

#[derive(Debug, Error)]
#[error("Could not retrieve actor")]
pub struct GetActorError;

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateAiActorParams {
    pub identifier: String,
}

#[derive(Debug, Error)]
#[error("Could not insert account group")]
pub struct AccountGroupInsertionError;

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateTeamParams {
    pub parent: ActorGroupId,
    pub name: String,
}

#[derive(Debug, Error)]
#[error("Could not retrieve team")]
pub struct TeamRetrievalError;

#[derive(Debug, Error)]
#[error("Could not retrieve web")]
pub struct WebRetrievalError;

#[derive(Debug, Error)]
#[error("Could not insert web")]
pub struct WebInsertionError;

#[derive(Debug, derive_more::Display)]
#[display("Could not update web: {_variant}")]
pub enum WebUpdateError {
    #[display("Web `{web_id}` does not exist")]
    NotFound { web_id: WebId },
    #[display("Shortname `{shortname}` is already taken")]
    AlreadyExists { shortname: String },
    #[display("Store operation failed")]
    StoreError,
}

impl core::error::Error for WebUpdateError {}

#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateOrgWebParams {
    pub shortname: String,
    pub administrator: Option<ActorEntityUuid>,
}

#[derive(Debug, Error)]
#[error("Could not query web")]
pub struct QueryWebError;

#[derive(Debug, Error)]
#[error("Could not delete account")]
pub struct AccountDeletionError;

/// Describes the API of a store implementation for accounts.
pub trait AccountStore: Contextual {
    /// Creates a user actor with the specified [`ActorEntityUuid`] in the database.
    ///
    /// # Errors
    ///
    /// - if creation failed, e.g. because the [`ActorEntityUuid`] already exists.
    fn create_user_actor(
        &mut self,
        params: CreateUserActorParams,
    ) -> impl Future<Output = Result<CreateUserActorResponse, Report<AccountInsertionError>>> + Send
    where
        Self::Context: CallerAttribution;

    /// Creates a machine actor with the specified [`ActorEntityUuid`] in the database.
    ///
    /// # Errors
    ///
    /// - if creation failed, e.g. because the [`ActorEntityUuid`] already exists.
    fn create_machine_actor(
        &mut self,
        params: CreateMachineActorParams,
    ) -> impl Future<Output = Result<MachineId, Report<AccountInsertionError>>> + Send
    where
        Self::Context: CallerAttribution;

    /// Returns a [`User`] actor by its [`UserId`].
    ///
    /// # Errors
    ///
    /// - [`GetActorError`] if the actor could not be retrieved.
    fn get_user_by_id(
        &self,
        id: UserId,
    ) -> impl Future<Output = Result<Option<User>, Report<GetActorError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Returns the Kratos identity ID for a user, read from their entity properties.
    ///
    /// # Errors
    ///
    /// - [`GetActorError`] if the lookup failed.
    fn get_user_kratos_identity_id(
        &self,
        user_id: UserId,
    ) -> impl Future<Output = Result<Option<String>, Report<GetActorError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Returns a [`Machine`] actor by its [`MachineId`].
    ///
    /// # Errors
    ///
    /// - [`GetActorError`] if the actor could not be retrieved.
    fn get_machine_by_id(
        &self,
        id: MachineId,
    ) -> impl Future<Output = Result<Option<Machine>, Report<GetActorError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Returns a [`Machine`] actor by its identifier.
    ///
    /// # Errors
    ///
    /// - [`GetActorError`] if the actor could not be retrieved.
    fn get_machine_by_identifier(
        &self,
        identifier: &str,
    ) -> impl Future<Output = Result<Option<Machine>, Report<GetActorError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Returns a [`Ai`] actor by its [`AiId`].
    ///
    /// # Errors
    ///
    /// - [`GetActorError`] if the actor could not be retrieved.
    fn get_ai_by_id(
        &self,
        id: AiId,
    ) -> impl Future<Output = Result<Option<Ai>, Report<GetActorError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Returns a [`Ai`] actor by its identifier.
    ///
    /// # Errors
    ///
    /// - [`GetActorError`] if the actor could not be retrieved.
    fn get_ai_by_identifier(
        &self,
        identifier: &str,
    ) -> impl Future<Output = Result<Option<Ai>, Report<GetActorError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Creates an AI actor with the specified [`ActorEntityUuid`] in the database.
    ///
    /// # Errors
    ///
    /// - if creation failed, e.g. because the [`ActorEntityUuid`] already exists.
    fn create_ai_actor(
        &mut self,
        params: CreateAiActorParams,
    ) -> impl Future<Output = Result<AiId, Report<AccountInsertionError>>> + Send
    where
        Self::Context: CallerAttribution;

    /// Retrieves the web as specified by its [`WebId`].
    ///
    /// # Errors
    ///
    /// - If reading the web failed.
    fn get_web_by_id(
        &self,
        id: WebId,
    ) -> impl Future<Output = Result<Option<Web>, Report<WebRetrievalError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Updates the web's shortname.
    ///
    /// # Errors
    ///
    /// - [`WebUpdateError::NotFound`] if the web does not exist.
    /// - [`WebUpdateError::AlreadyExists`] if the shortname is already taken.
    /// - [`WebUpdateError::StoreError`] if the underlying store operation failed.
    fn update_web_shortname(
        &mut self,
        id: WebId,
        shortname: &str,
    ) -> impl Future<Output = Result<(), Report<WebUpdateError>>> + Send
    where
        Self::Context: CallerAttribution;

    /// Retrieves the web as specified by the `shortname`.
    ///
    /// # Errors
    ///
    /// - If reading the web failed.
    fn get_web_by_shortname(
        &self,
        shortname: &str,
    ) -> impl Future<Output = Result<Option<Web>, Report<WebRetrievalError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Inserts the specified [`WebId`] into the database.
    ///
    /// # Errors
    ///
    /// - if insertion failed, e.g. because the [`WebId`] already exists.
    fn create_org_web(
        &mut self,
        params: CreateOrgWebParams,
    ) -> impl Future<Output = Result<CreateWebResponse, Report<WebInsertionError>>> + Send
    where
        Self::Context: CallerAttribution;

    /// Inserts the specified [`TeamId`] into the database.
    ///
    /// # Errors
    ///
    /// - if insertion failed, e.g. because the [`TeamId`] already exists.
    fn create_team(
        &mut self,
        params: CreateTeamParams,
    ) -> impl Future<Output = Result<TeamId, Report<AccountGroupInsertionError>>> + Send
    where
        Self::Context: CallerAttribution;

    /// Retrieves the team as specified by the `id`.
    ///
    /// # Errors
    ///
    /// - If reading the team failed.
    fn get_team_by_id(
        &self,
        id: TeamId,
    ) -> impl Future<Output = Result<Option<Team>, Report<TeamRetrievalError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;

    /// Retrieves the team as specified by the `name`.
    ///
    /// # Errors
    ///
    /// - If reading the team failed.
    fn get_team_by_name(
        &self,
        name: &str,
    ) -> impl Future<Output = Result<Option<Team>, Report<TeamRetrievalError>>> + Send
    where
        Self::Context: ActorAttribution<Actor = ActorId>;
}
