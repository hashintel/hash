//! Authentication of requests with API tokens.

use alloc::sync::Arc;
use core::{ops::ControlFlow, str::FromStr as _};

use error_stack::{Report, ResultExt as _};
use hash_graph_audit::ClientRequest;
use hash_graph_store::{
    api_token::{
        ApiTokenAuthenticationError, ApiTokenCredential, ApiTokenId, ApiTokenStore as _,
        ApiTokenVerificationError,
    },
    pool::StorePool,
};
use hash_middleware::authentication::{
    provider::{AuthenticationProvider, Caller},
    request::AuthenticationError,
    service_secret::service_credential,
};
use http::{HeaderMap, header::AUTHORIZATION, request::Parts};
use type_system::principal::actor::{ActorId, UserId};

use super::{ApiTokenIssuer, HashedApiToken, PREFIX};

/// The `Authorization` scheme carrying an API token.
const API_TOKEN_SCHEME: &str = "Bearer";

/// An API token in the `Authorization` header.
#[cfg_attr(test, derive(Debug, PartialEq, Eq))]
enum PresentedApiToken<'h> {
    /// A token sent with the `Bearer` scheme.
    Bearer(&'h str),
    /// A token sent without a scheme or with another one.
    NonBearer,
}

/// Returns how the first `Authorization` header presents an API token.
///
/// Returns [`None`] when the header is absent, not visible ASCII, carries the service credential,
/// or carries no credential that starts with `hsh_`. The scheme is matched case-insensitively.
fn presented_api_token(headers: &HeaderMap) -> Option<PresentedApiToken<'_>> {
    if service_credential(headers).is_some() {
        return None;
    }

    let credentials = headers.get(AUTHORIZATION)?.to_str().ok()?.trim_ascii();
    if credentials.starts_with(PREFIX) {
        return Some(PresentedApiToken::NonBearer);
    }

    let (scheme, token) = credentials.split_once(' ')?;
    let token = token.trim_ascii();
    token.starts_with(PREFIX).then(|| {
        if scheme.eq_ignore_ascii_case(API_TOKEN_SCHEME) {
            PresentedApiToken::Bearer(token)
        } else {
            PresentedApiToken::NonBearer
        }
    })
}

/// Authenticates API tokens against the tokens a store records.
///
/// Indirection over [`ApiTokenStore::authenticate_api_token`].
///
/// [`ApiTokenStore::authenticate_api_token`]: hash_graph_store::api_token::ApiTokenStore::authenticate_api_token
pub trait AuthenticateApiToken: Send + Sync {
    /// Authenticates the API token `token_id`, with `request` as the origin of the store's work,
    /// and returns the user it acts as.
    ///
    /// # Errors
    ///
    /// - [`Invalid`] if no user has a token `token_id` that is neither revoked nor expired
    /// - [`Invalid`] or [`Unverifiable`] if `verify` fails, converted [`From`] its
    ///   [`ApiTokenVerificationError`], which stays in the report
    /// - [`Store`] if no store can be acquired, the token cannot be read, or its use cannot be
    ///   recorded
    ///
    /// [`Invalid`]: ApiTokenAuthenticationError::Invalid
    /// [`Unverifiable`]: ApiTokenAuthenticationError::Unverifiable
    /// [`Store`]: ApiTokenAuthenticationError::Store
    fn authenticate_api_token<F>(
        &self,
        token_id: ApiTokenId,
        request: &ClientRequest,
        verify: F,
    ) -> impl Future<Output = Result<UserId, Report<ApiTokenAuthenticationError>>> + Send
    where
        F: FnOnce(&ApiTokenCredential) -> Result<(), ApiTokenVerificationError> + Send;
}

/// [`AuthenticateApiToken`] implementation backed by a [`StorePool`].
pub struct StorePoolApiTokenAuthenticator<S> {
    pool: Arc<S>,
}

impl<S> StorePoolApiTokenAuthenticator<S> {
    #[must_use]
    pub const fn new(pool: Arc<S>) -> Self {
        Self { pool }
    }
}

impl<S> AuthenticateApiToken for StorePoolApiTokenAuthenticator<S>
where
    S: StorePool + Send + Sync,
{
    async fn authenticate_api_token<F>(
        &self,
        token_id: ApiTokenId,
        request: &ClientRequest,
        verify: F,
    ) -> Result<UserId, Report<ApiTokenAuthenticationError>>
    where
        F: FnOnce(&ApiTokenCredential) -> Result<(), ApiTokenVerificationError> + Send,
    {
        self.pool
            .acquire()
            .origin(request.clone())
            .await
            .change_context(ApiTokenAuthenticationError::Store)?
            .authenticate_api_token(token_id, verify)
            .await
    }
}

/// The error a request fails with when the store does not authenticate its API token.
const fn authentication_error(error: &ApiTokenAuthenticationError) -> AuthenticationError {
    match error {
        ApiTokenAuthenticationError::Invalid => AuthenticationError::invalid_api_token(),
        ApiTokenAuthenticationError::Unverifiable => AuthenticationError::unverifiable_api_token(),
        ApiTokenAuthenticationError::Store => AuthenticationError::store_error(),
    }
}

/// Authenticates requests with the API token in the `Authorization` header.
///
/// Recognizes a credential that starts with `hsh_`. A token sent without the `Bearer` scheme is
/// rejected first. A `Bearer` token on a request without a captured [`ClientRequest`] then fails as
/// [`ClientNotCaptured`] before it is parsed. A token that does not parse, one of an environment
/// other than the issuer's, and every token without an issuer are rejected. None of these reaches
/// the store. Otherwise the store
/// reads the token, the issuer verifies it, and the token acts as the user it belongs to. A
/// rejection of a token that parses carries its token ID.
///
/// [`ClientNotCaptured`]: hash_middleware::authentication::request::AuthenticationErrorKind::ClientNotCaptured
pub struct ApiTokenProvider<A> {
    authenticator: A,
    issuer: Option<Arc<ApiTokenIssuer>>,
}

impl<A> ApiTokenProvider<A> {
    #[must_use]
    pub const fn new(authenticator: A, issuer: Option<Arc<ApiTokenIssuer>>) -> Self {
        Self {
            authenticator,
            issuer,
        }
    }
}

impl<A> ApiTokenProvider<A>
where
    A: AuthenticateApiToken,
{
    async fn authenticate_token(
        &self,
        token: &str,
        request: &ClientRequest,
    ) -> Result<UserId, Report<AuthenticationError>> {
        let token = HashedApiToken::from_str(token)
            .change_context(AuthenticationError::invalid_api_token())?;
        self.verify_token(&token, request)
            .await
            .attach_with(|| format!("API token {}", token.token_id()))
    }

    async fn verify_token(
        &self,
        token: &HashedApiToken,
        request: &ClientRequest,
    ) -> Result<UserId, Report<AuthenticationError>> {
        let Some(issuer) = &self.issuer else {
            return Err(Report::new(AuthenticationError::unverifiable_api_token())
                .attach("API tokens are not configured"));
        };
        if token.environment() != issuer.environment() {
            return Err(Report::new(
                AuthenticationError::api_token_other_environment(),
            ));
        }

        self.authenticator
            .authenticate_api_token(token.token_id(), request, |credential| {
                issuer.verify(token, credential)
            })
            .await
            .map_err(|report| {
                let error = authentication_error(report.current_context());
                report.change_context(error)
            })
    }
}

impl<C, A> AuthenticationProvider<C> for ApiTokenProvider<A>
where
    C: Caller,
    A: AuthenticateApiToken,
{
    async fn authenticate(
        &self,
        request: &Parts,
    ) -> ControlFlow<Result<C, Arc<Report<AuthenticationError>>>> {
        match presented_api_token(&request.headers) {
            None => ControlFlow::Continue(()),
            Some(PresentedApiToken::NonBearer) => ControlFlow::Break(Err(Arc::new(Report::new(
                AuthenticationError::non_bearer_api_token(),
            )))),
            Some(PresentedApiToken::Bearer(token)) => {
                // The store authenticates the token with the captured request as the origin of its
                // work.
                let Some(client) = request.extensions.get::<ClientRequest>() else {
                    tracing::error!(
                        "an API token is presented on a route that does not capture the client"
                    );
                    return ControlFlow::Break(Err(Arc::new(Report::new(
                        AuthenticationError::client_not_captured(),
                    ))));
                };
                ControlFlow::Break(
                    self.authenticate_token(token, client)
                        .await
                        .map(|user_id| C::from_actor(ActorId::User(user_id)))
                        .map_err(Arc::new),
                )
            }
        }
    }
}

/// Rejects every API token without verifying it.
///
/// Recognizes the same credentials as [`ApiTokenProvider`] and answers them with
/// [`ApiTokenNotAccepted`]; other requests pass on.
///
/// [`ApiTokenNotAccepted`]: hash_middleware::authentication::request::AuthenticationErrorKind::ApiTokenNotAccepted
pub struct ApiTokenRejection;

impl<C> AuthenticationProvider<C> for ApiTokenRejection
where
    C: Caller,
{
    fn authenticate(
        &self,
        request: &Parts,
    ) -> impl Future<Output = ControlFlow<Result<C, Arc<Report<AuthenticationError>>>>> + Send {
        let headers = &request.headers;
        core::future::ready(match presented_api_token(headers) {
            Some(_) => ControlFlow::Break(Err(Arc::new(Report::new(
                AuthenticationError::api_token_not_accepted(),
            )))),
            None => ControlFlow::Continue(()),
        })
    }
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use core::{
        pin::pin,
        sync::atomic::{AtomicUsize, Ordering},
    };

    use error_stack::Report;
    use hash_crypto::Secret;
    use hash_graph_audit::{ClientRequest, RequestId};
    use hash_graph_store::api_token::{
        ApiTokenAuthenticationError, ApiTokenCredential, ApiTokenEncryptionKeyId, ApiTokenId,
        ApiTokenName, ApiTokenVerificationError,
    };
    use hash_middleware::authentication::{
        provider::{AuthenticationProvider, expect_rejection, request_parts},
        request::{AuthenticationError, AuthenticationErrorKind},
    };
    use http::{HeaderMap, HeaderValue, header::AUTHORIZATION, request::Parts};
    use rstest::rstest;
    use type_system::principal::actor::{ActorId, UserId};
    use uuid::Uuid;

    use super::{ApiTokenProvider, AuthenticateApiToken, PresentedApiToken, presented_api_token};
    use crate::api_token::{ApiTokenEncryptionKey, ApiTokenIssuer, Environment, HashedApiToken};

    /// Answers every lookup with [`Invalid`] and counts the lookups.
    ///
    /// [`Invalid`]: ApiTokenAuthenticationError::Invalid
    #[derive(Default)]
    struct NoTokens {
        lookups: AtomicUsize,
    }

    impl AuthenticateApiToken for NoTokens {
        fn authenticate_api_token<F>(
            &self,
            _token_id: ApiTokenId,
            _request: &ClientRequest,
            _verify: F,
        ) -> impl Future<Output = Result<UserId, Report<ApiTokenAuthenticationError>>> + Send
        where
            F: FnOnce(&ApiTokenCredential) -> Result<(), ApiTokenVerificationError> + Send,
        {
            self.lookups.fetch_add(1, Ordering::Relaxed);
            core::future::ready(Err(Report::new(ApiTokenAuthenticationError::Invalid)))
        }
    }

    fn issuer(environment: Environment) -> Arc<ApiTokenIssuer> {
        let mut key = pin!(Secret::<[u8; 32]>::zeroed());
        key.as_mut().expose_mut().fill(7);
        Arc::new(ApiTokenIssuer::new(
            ApiTokenEncryptionKey::new(ApiTokenEncryptionKeyId::new(Uuid::nil()), &key),
            environment,
        ))
    }

    /// The string of a token `issuer` issues.
    fn token(issuer: &ApiTokenIssuer) -> String {
        issuer
            .issue(
                UserId::new(Uuid::now_v7()),
                ApiTokenName::new("ci".to_owned()).expect("the name should be valid"),
                None,
            )
            .expect("the API token should be issued")
            .token
            .to_secret()
            .expose()
            .to_owned()
    }

    fn authorization(credentials: &str) -> HeaderMap {
        HeaderMap::from_iter([(
            AUTHORIZATION,
            HeaderValue::from_str(credentials).expect("the header value should be valid"),
        )])
    }

    /// A captured request presenting `credentials`.
    fn captured(credentials: &str) -> Parts {
        let mut request = request_parts(&authorization(credentials));
        request.extensions.insert(ClientRequest {
            id: RequestId::new(Uuid::now_v7()),
            client_ip: None,
            user_agent: None,
        });
        request
    }

    /// Authenticates `request` with `provider`, and returns the rejection and whether the token
    /// was looked up.
    async fn reject_request(
        provider: &ApiTokenProvider<NoTokens>,
        request: &Parts,
    ) -> (Arc<Report<AuthenticationError>>, bool) {
        let report = expect_rejection(
            AuthenticationProvider::<ActorId>::authenticate(provider, request).await,
        );
        (
            report,
            provider.authenticator.lookups.load(Ordering::Relaxed) > 0,
        )
    }

    /// Authenticates `credentials` in a captured request with `provider`, and returns the rejection
    /// and whether the token was looked up.
    async fn reject(
        provider: &ApiTokenProvider<NoTokens>,
        credentials: &str,
    ) -> (Arc<Report<AuthenticationError>>, bool) {
        reject_request(provider, &captured(credentials)).await
    }

    /// Whether `report` carries the token ID of `token`.
    fn names_token(report: &Report<AuthenticationError>, token: &str) -> bool {
        let token_id = token
            .parse::<HashedApiToken>()
            .expect("the token should parse")
            .token_id();
        format!("{report:?}").contains(&token_id.to_string())
    }

    #[rstest]
    #[case::bearer("Bearer hsh_token", Some(PresentedApiToken::Bearer("hsh_token")))]
    #[case::bearer_lowercase("bearer hsh_token", Some(PresentedApiToken::Bearer("hsh_token")))]
    #[case::bearer_padded(" Bearer  hsh_token ", Some(PresentedApiToken::Bearer("hsh_token")))]
    #[case::other_scheme("Basic hsh_token", Some(PresentedApiToken::NonBearer))]
    #[case::no_scheme("hsh_token", Some(PresentedApiToken::NonBearer))]
    #[case::no_scheme_trailing("hsh_token x", Some(PresentedApiToken::NonBearer))]
    #[case::other_no_scheme("eyJhbGciOiJIUzI1NiJ9", None)]
    #[case::other_bearer("Bearer eyJhbGciOiJIUzI1NiJ9", None)]
    #[case::other_credentials("Basic dXNlcjpwYXNz", None)]
    #[case::service_credential("HASH-Service secret", None)]
    #[case::service_credential_prefixed("HASH-Service hsh_secret", None)]
    fn presented(#[case] credentials: &str, #[case] expected: Option<PresentedApiToken<'_>>) {
        assert_eq!(
            presented_api_token(&authorization(credentials)),
            expected,
            "`{credentials}` should be recognized as {expected:?}"
        );
    }

    #[rstest]
    #[case::malformed(
        |token: &str| {
            let mut token = token.to_owned();
            token.pop();
            format!("Bearer {token}")
        },
        AuthenticationErrorKind::InvalidApiToken
    )]
    #[case::no_scheme(|token: &str| token.to_owned(), AuthenticationErrorKind::NonBearerApiToken)]
    #[tokio::test]
    async fn authenticate_without_lookup(
        #[case] credentials: fn(&str) -> String,
        #[case] expected: AuthenticationErrorKind,
    ) {
        let issuer = issuer(Environment::Local);
        let provider = ApiTokenProvider::new(NoTokens::default(), Some(Arc::clone(&issuer)));

        let (report, looked_up) = reject(&provider, &credentials(&token(&issuer))).await;

        assert_eq!(
            report.current_context().kind(),
            &expected,
            "the token should be rejected as {expected:?}"
        );
        assert!(!looked_up, "the token should not be looked up");
    }

    #[tokio::test]
    async fn authenticate_other_environment() {
        let provider =
            ApiTokenProvider::new(NoTokens::default(), Some(issuer(Environment::Production)));

        let token = token(&issuer(Environment::Staging));

        let (report, looked_up) = reject(&provider, &format!("Bearer {token}")).await;

        assert_eq!(
            report.current_context().kind(),
            &AuthenticationErrorKind::ApiTokenOtherEnvironment,
            "a token of another environment should be rejected as such"
        );
        assert!(
            !looked_up,
            "a token of another environment should not be looked up"
        );
        assert!(
            names_token(&report, &token),
            "the rejection should name the token ID"
        );
    }

    #[tokio::test]
    async fn authenticate_unconfigured() {
        let provider = ApiTokenProvider::new(NoTokens::default(), None);

        let token = token(&issuer(Environment::Local));

        let (report, looked_up) = reject(&provider, &format!("Bearer {token}")).await;

        assert_eq!(
            report.current_context().kind(),
            &AuthenticationErrorKind::UnverifiableApiToken,
            "a token should be unverifiable without an issuer"
        );
        assert!(
            !looked_up,
            "a token should not be looked up without an issuer"
        );
        assert!(
            names_token(&report, &token),
            "the rejection should name the token ID"
        );
    }

    #[tokio::test]
    async fn authenticate_uncaptured() {
        let issuer = issuer(Environment::Local);
        let provider = ApiTokenProvider::new(NoTokens::default(), Some(Arc::clone(&issuer)));
        let token = token(&issuer);

        let (report, looked_up) = reject_request(
            &provider,
            &request_parts(&authorization(&format!("Bearer {token}"))),
        )
        .await;

        assert_eq!(
            report.current_context().kind(),
            &AuthenticationErrorKind::ClientNotCaptured,
            "a token on a route that does not capture the client should fail as such"
        );
        assert!(
            !looked_up,
            "a token should not be looked up without the client it is used by"
        );
    }

    #[tokio::test]
    async fn authenticate_unknown() {
        let issuer = issuer(Environment::Local);
        let provider = ApiTokenProvider::new(NoTokens::default(), Some(Arc::clone(&issuer)));
        let token = token(&issuer);

        let (report, looked_up) = reject(&provider, &format!("Bearer {token}")).await;

        assert_eq!(
            report.current_context().kind(),
            &AuthenticationErrorKind::InvalidApiToken,
            "an unknown token should be invalid"
        );
        assert!(looked_up, "a well-formed token should be looked up");
        assert!(
            names_token(&report, &token),
            "the rejection should name the token ID"
        );
    }
}
