use alloc::borrow::Cow;
use core::{mem, num::NonZeroU64, pin::Pin, str::FromStr, time::Duration};

use base64::{DecodeSliceError, Engine as _, engine::general_purpose::STANDARD};
use bytes::Bytes;
use error_stack::{Report, ResultExt as _};
use hash_crypto::Secret;
use hash_queue::queues::webhook_delivery::WebhookSignatureScheme;
use hash_webhook_sender::Signer;
use hash_webhooks::{
    AsymmetricSignature, SigningKey, SigningKeys, SymmetricKey, SymmetricSecret, WebhookMessage,
};
use http::{HeaderMap, HeaderValue, StatusCode};
use reqwest::{Client, redirect::Policy};
use serde::Deserialize;
use type_system::knowledge::entity::EntityId;
use url::Url;
use vaultrs::{
    api::transit::KeyType,
    client::{VaultClient, VaultClientSettings, VaultClientSettingsBuilder},
    error::ClientError,
};
use zeroize::Zeroize as _;

/// Where the worker finds its keys in Vault, and how it signs in.
#[derive(Debug)]
pub struct VaultConfig {
    pub address: Url,
    pub token: Pin<Box<Secret<str>>>,
    /// How long a request to Vault may take.
    pub timeout: Duration,
    /// The mount of the key-value engine, version 2, that holds the secrets of `v1`.
    pub secret_mount: String,
    /// The mount of the Transit engine that holds the key of `v2a`.
    pub transit_mount: String,
    /// The Transit key that makes `v2a` signatures, of type `ed25519`.
    pub transit_key: String,
}

/// Why the worker could not connect to Vault.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum VaultError {
    #[display("the Vault client could not be set up")]
    Setup,
    #[display("the Transit key cannot make `v2a` signatures")]
    TransitKey,
}

/// Why Vault did not sign a message.
#[derive(Debug, Copy, Clone, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum VaultSignError {
    #[display("a secret could not be read from Vault")]
    ReadSecret,
    #[display("the current secret is not in Vault")]
    MissingSecret,
    #[display("a secret in Vault is not a `whsec_` secret under `value`")]
    InvalidSecret,
    #[display("a secret path is not under the prefix of the job's subscription")]
    ForeignSecret,
    #[display("the job names more previous secrets than a rotation keeps")]
    TooManySecrets,
    #[display("a secret path is longer than a request to Vault can carry")]
    LongSecretPath,
    #[display("Transit did not sign the message")]
    Transit,
}

/// The HTTP status of Vault's answer, whether or not its body lists errors.
const fn status(error: &ClientError) -> Option<u16> {
    if let ClientError::APIError { code, .. }
    | ClientError::RestClientError {
        source: rustify::errors::ClientError::ServerResponseError { code, .. },
    } = error
    {
        Some(*code)
    } else {
        None
    }
}

/// `error` under `context`, with the status and the errors of Vault's answer, which the
/// `Display` of [`ClientError`] leaves out.
fn vault_report<C>(error: ClientError, context: C) -> Report<C>
where
    C: core::error::Error + Send + Sync + 'static,
{
    let answer = match (&error, status(&error)) {
        (ClientError::APIError { errors, .. }, Some(code)) => {
            // Escaped, so that the text Vault sends cannot change what the log shows.
            Some(format!("Vault answered {code}: {errors:?}"))
        }
        (_, Some(code)) => Some(format!("Vault answered {code}")),
        (_, None) => None,
    };
    let report = Report::new(error).change_context(context);
    match answer {
        Some(answer) => report.attach(answer),
        None => report,
    }
}

/// The longest secret path, far above any `webhooks/<webId>/<entityUuid>/<name>`. `vaultrs` panics
/// on a path that makes the request URL too long, so a longer one is rejected before.
const MAX_SECRET_PATH_LENGTH: usize = 512;

/// A path in the key-value engine under the prefix of one subscription,
/// `webhooks/<webId>/<entityUuid>/`, so a job can only sign with the secrets of its own
/// subscription.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SecretPath(String);

impl SecretPath {
    /// `path` as a secret path of the subscription `subscription_id`.
    ///
    /// # Errors
    ///
    /// - [`VaultSignError::LongSecretPath`] if `path` is longer than [`MAX_SECRET_PATH_LENGTH`]
    ///   bytes
    /// - [`VaultSignError::ForeignSecret`] if `path` is not under the subscription's prefix, or a
    ///   segment after it is empty, `.` or `..`, or holds a character other than an ASCII letter,
    ///   digit, `-`, `_` or `.`
    fn of(subscription_id: EntityId, path: &str) -> Result<Self, Report<VaultSignError>> {
        if path.len() > MAX_SECRET_PATH_LENGTH {
            return Err(Report::new(VaultSignError::LongSecretPath).attach(format!(
                "{} bytes, at most {MAX_SECRET_PATH_LENGTH}",
                path.len()
            )));
        }

        // The path can be anything a job holds, even a secret pasted in by mistake, so a report
        // says why it was rejected but leaves the path out.
        let rejected = |reason: &'static str| {
            Report::new(VaultSignError::ForeignSecret)
                .attach(reason)
                .attach(format!("path length: {} bytes", path.len()))
                .attach(format!("subscription: {subscription_id}"))
        };
        let prefix = format!(
            "webhooks/{}/{}/",
            subscription_id.web_id, subscription_id.entity_uuid
        );
        let Some(name) = path.strip_prefix(&prefix) else {
            return Err(rejected("the path is not under the subscription's prefix"));
        };
        // The path goes into the request URL segment by segment, and the URL parser drops tabs
        // and newlines and resolves `..`, so only plain names are allowed.
        let plain = name.split('/').all(|segment| {
            segment != "."
                && segment != ".."
                && !segment.is_empty()
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        });
        if !plain {
            return Err(rejected(
                "a segment after the prefix is empty, `.` or `..`, or holds a character other \
                 than an ASCII letter, digit, `-`, `_` or `.`",
            ));
        }
        Ok(Self(path.to_owned()))
    }
}

/// The HTTP client of both the Transit requests and the key-value reads, with the settings that
/// `vaultrs` resolved: the CA certificates, the client certificate and the proxy.
///
/// Configured CA certificates replace the platform's roots, as in Vault's own client, so that no
/// other issuer is trusted for Vault. The client does not follow redirects, and ignores proxies
/// from the environment, either of which would hand the token to another host.
fn http_client(
    settings: &VaultClientSettings,
    timeout: Duration,
) -> Result<Client, Report<VaultError>> {
    let mut builder = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .timeout(timeout);
    let mut certificates = Vec::new();
    for path in &settings.ca_certs {
        let pem = std::fs::read(path)
            .change_context(VaultError::Setup)
            .attach_with(|| format!("CA certificate: {path}"))?;
        certificates.extend(
            reqwest::Certificate::from_pem_bundle(&pem)
                .change_context(VaultError::Setup)
                .attach_with(|| format!("CA certificate: {path}"))?,
        );
    }
    if settings.address.scheme() != "https" || !certificates.is_empty() {
        // Plain HTTP needs no roots, which `vaultrs` handles the same way.
        builder = builder.tls_certs_only(certificates);
    }
    if let Some(identity) = &settings.identity {
        builder = builder.identity(identity.clone());
    }
    if let Some(proxy) = &settings.proxy {
        builder =
            builder.proxy(reqwest::Proxy::all(proxy.as_str()).change_context(VaultError::Setup)?);
    }
    builder.build().change_context(VaultError::Setup)
}

/// The body of a key-value read, zeroed when dropped.
///
/// Zeroing is best effort: `hyper` may hand over a buffer that it still shares, which is then freed
/// without being zeroed, and copies inside `hyper` are out of reach.
struct ResponseBody(Bytes);

impl Drop for ResponseBody {
    fn drop(&mut self) {
        if let Ok(mut bytes) = mem::take(&mut self.0).try_into_mut() {
            bytes.zeroize();
        }
    }
}

/// A read from the key-value engine, version 2: the secret is under `data.data`.
#[derive(Deserialize)]
struct KvResponse<'body> {
    #[serde(borrow)]
    data: KvData<'body>,
}

#[derive(Deserialize)]
struct KvData<'body> {
    #[serde(borrow)]
    data: StoredSecret<'body>,
}

/// A `v1` secret in the key-value engine, which the HASH API stores under `value`. It borrows from
/// the response unless JSON escapes force a copy.
#[derive(Deserialize)]
struct StoredSecret<'body> {
    #[serde(borrow)]
    value: Cow<'body, str>,
}

/// The Vault that holds the keys that sign webhooks.
#[derive(derive_more::Debug)]
pub struct Vault {
    #[debug(skip)]
    client: VaultClient,
    /// Reads `v1` secrets itself, because `client` would copy them into buffers that are never
    /// zeroed. `client` sends its Transit requests through it as well.
    #[debug(skip)]
    http: Client,
    address: Url,
    token: Pin<Box<Secret<str>>>,
    secret_mount: String,
    transit_mount: String,
    transit_key: String,
}

impl Vault {
    /// Connects to the Vault that `config` names and checks that its Transit key can make `v2a`
    /// signatures.
    ///
    /// `vaultrs` keeps the token as a `String` that is not zeroed.
    ///
    /// # Errors
    ///
    /// - [`VaultError::Setup`] if the HTTP client cannot be set up
    /// - [`VaultError::TransitKey`] if the Transit key cannot be read, such as when Vault is
    ///   unreachable or the token may not read it, or is not an `ed25519` key that signs without a
    ///   derivation context and that Vault never hands out
    pub async fn connect(config: VaultConfig) -> Result<Self, Report<VaultError>> {
        let settings = VaultClientSettingsBuilder::default()
            .address(config.address.as_str())
            .token(config.token.expose())
            .timeout(Some(config.timeout))
            // `vaultrs` skips verifying Vault's certificate when `VAULT_SKIP_VERIFY` is set.
            .verify(true)
            .build()
            .change_context(VaultError::Setup)?;
        let mut client = VaultClient::new(settings).change_context(VaultError::Setup)?;
        let http = http_client(&client.settings, config.timeout)?;
        client.http =
            rustify::clients::reqwest::Client::new(client.settings.address.as_str(), http.clone());
        let vault = Self {
            client,
            http,
            address: config.address,
            token: config.token,
            secret_mount: config.secret_mount,
            transit_mount: config.transit_mount,
            transit_key: config.transit_key,
        };

        let key =
            vaultrs::transit::key::read(&vault.client, &vault.transit_mount, &vault.transit_key)
                .await
                .map_err(|error| vault_report(error, VaultError::TransitKey))
                .attach_with(|| vault.transit_key_name())?;
        // A derived key signs only with a context, which `v2a` has none of.
        if !matches!(key.key_type, KeyType::Ed25519) || !key.supports_signing || key.derived {
            return Err(Report::new(VaultError::TransitKey)
                .attach(format!(
                    "key type: {:?}, derived: {}",
                    key.key_type, key.derived
                ))
                .attach(vault.transit_key_name()));
        }
        // The key signs for every subscription of the environment, so it must not leave Vault.
        if key.exportable || key.allow_plaintext_backup {
            return Err(Report::new(VaultError::TransitKey)
                .attach("the Transit key may be exported or backed up in plaintext")
                .attach(vault.transit_key_name()));
        }
        Ok(vault)
    }

    /// Signs the deliveries of the subscription `subscription_id` with the keys that `scheme`
    /// names.
    ///
    /// # Errors
    ///
    /// - [`VaultSignError::ForeignSecret`] if a secret path of `scheme` is not under the
    ///   subscription's prefix
    /// - [`VaultSignError::TooManySecrets`] if `scheme` names more than three different previous
    ///   secrets
    pub fn signer(
        &self,
        subscription_id: EntityId,
        scheme: &WebhookSignatureScheme,
    ) -> Result<VaultSigner<'_>, Report<VaultSignError>> {
        Ok(VaultSigner {
            vault: self,
            keys: Keys::of(subscription_id, scheme)?,
        })
    }

    fn transit_key_name(&self) -> String {
        format!("Transit key: {}/{}", self.transit_mount, self.transit_key)
    }

    fn secret_name(&self, path: &SecretPath) -> String {
        format!("secret: {}/{}", self.secret_mount, path.0)
    }

    /// The `v1` key whose secret is at `path` in the key-value engine, or `None` if no secret is
    /// there, such as when its latest version is deleted.
    ///
    /// The secret is zeroed once it is parsed. The response body that `vaultrs` reads is freed
    /// without being zeroed.
    async fn symmetric_key(
        &self,
        path: &SecretPath,
    ) -> Result<Option<SigningKey>, Report<VaultSignError>> {
        let mut url = self.address.clone();
        url.path_segments_mut()
            .map_err(|()| {
                Report::new(VaultSignError::ReadSecret)
                    .attach("the Vault address cannot have a path")
            })?
            .pop_if_empty()
            .extend(["v1", self.secret_mount.as_str(), "data"])
            .extend(path.0.split('/'));
        let mut token = HeaderValue::from_str(self.token.expose())
            .change_context(VaultSignError::ReadSecret)?;
        token.set_sensitive(true);

        let response = self
            .http
            .get(url)
            .header("x-vault-token", token)
            // Vault Proxy can require this header, as protection against forged requests.
            .header("x-vault-request", "true")
            .send()
            .await
            .map_err(reqwest::Error::without_url)
            .change_context(VaultSignError::ReadSecret)
            .attach_with(|| self.secret_name(path))?;
        match response.status() {
            StatusCode::OK => {}
            // A deleted secret answers 404 as well, with its metadata.
            StatusCode::NOT_FOUND => return Ok(None),
            status => {
                return Err(Report::new(VaultSignError::ReadSecret)
                    .attach(format!("Vault answered {status}"))
                    .attach(self.secret_name(path)));
            }
        }
        let body = ResponseBody(
            response
                .bytes()
                .await
                .map_err(reqwest::Error::without_url)
                .change_context(VaultSignError::ReadSecret)
                .attach_with(|| self.secret_name(path))?,
        );

        let stored: KvResponse<'_> = serde_json::from_slice(&body.0).map_err(|error| {
            // The error message can echo the rejected value, so only its position is kept.
            let context = if error.is_data() {
                VaultSignError::InvalidSecret
            } else {
                VaultSignError::ReadSecret
            };
            Report::new(context)
                .attach(format!(
                    "the response does not hold a `value` string, at line {} column {}",
                    error.line(),
                    error.column()
                ))
                .attach(self.secret_name(path))
        })?;
        let secret = Secret::from_string(stored.data.data.value.into_owned())
            .expose()
            .parse::<SymmetricSecret>()
            .change_context(VaultSignError::InvalidSecret)
            .attach_with(|| self.secret_name(path))?;
        Ok(Some(SigningKey::from(SymmetricKey::from(secret))))
    }

    /// The `v2a` signature of `digest` by the Transit key.
    async fn sign_digest(
        &self,
        digest: &[u8; 32],
    ) -> Result<AsymmetricSignature, Report<VaultSignError>> {
        let response = vaultrs::transit::data::sign(
            &self.client,
            &self.transit_mount,
            &self.transit_key,
            &STANDARD.encode(digest),
            None,
        )
        .await
        .map_err(|error| vault_report(error, VaultSignError::Transit))
        .attach_with(|| self.transit_key_name())?;
        let signature = response
            .signature
            .parse::<TransitSignature>()
            .change_context(VaultSignError::Transit)
            .attach_with(|| self.transit_key_name())?;
        tracing::debug!(key_version = %signature.version, "Transit signed the digest");
        Ok(signature.signature)
    }
}

/// Why a Transit signature could not be read.
#[derive(Debug, Copy, Clone, PartialEq, Eq, derive_more::Display, derive_more::Error)]
enum TransitSignatureError {
    #[display("the Transit signature is not `vault:v<version>:<base64>`")]
    Format,
    #[display("the key version of the Transit signature is not a positive number")]
    Version,
    #[display("the Transit signature is not padded standard base64")]
    Encoding,
    #[display("the Transit signature is not 64 bytes")]
    Length,
}

/// A signature that Transit made, which it returns as `vault:v<version>:<base64>`.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
struct TransitSignature {
    /// The version of the Transit key that signed.
    version: NonZeroU64,
    signature: AsymmetricSignature,
}

impl FromStr for TransitSignature {
    type Err = TransitSignatureError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let (version, encoded) = text
            .strip_prefix("vault:v")
            .and_then(|rest| rest.split_once(':'))
            .ok_or(TransitSignatureError::Format)?;
        let version = version
            .parse::<NonZeroU64>()
            .map_err(|_error| TransitSignatureError::Version)?;

        let mut signature = [0; 64];
        let length =
            STANDARD
                .decode_slice(encoded, &mut signature)
                .map_err(|error| match error {
                    DecodeSliceError::OutputSliceTooSmall => TransitSignatureError::Length,
                    DecodeSliceError::DecodeError(_) => TransitSignatureError::Encoding,
                })?;
        if length != signature.len() {
            return Err(TransitSignatureError::Length);
        }
        Ok(Self {
            version,
            signature: AsymmetricSignature::from(signature),
        })
    }
}

/// Signs the messages of one delivery with the keys in Vault that its scheme names.
///
/// `v1` reads the endpoint's secrets from the key-value engine and signs in this process. It reads
/// only paths under the subscription's prefix, `webhooks/<webId>/<entityUuid>/`. `v2a` sends the
/// digest of the message to Transit, so the key never leaves Vault.
#[derive(Debug)]
pub struct VaultSigner<'vault> {
    vault: &'vault Vault,
    keys: Keys,
}

/// The most previous secrets that a `v1` delivery is signed with. Each one is a read from Vault
/// before the attempt, and a rotation keeps one at a time.
const MAX_PREVIOUS_SECRETS: usize = 3;

/// The keys of a delivery: the paths of its `v1` secrets, or the Transit key of `v2a`.
#[derive(Debug, PartialEq, Eq)]
enum Keys {
    V1 {
        current: SecretPath,
        /// Different from each other and from `current`.
        previous: Vec<SecretPath>,
    },
    V2a,
}

impl Keys {
    /// The keys that `scheme` names for the subscription `subscription_id`, each path once.
    fn of(
        subscription_id: EntityId,
        scheme: &WebhookSignatureScheme,
    ) -> Result<Self, Report<VaultSignError>> {
        let WebhookSignatureScheme::V1 {
            secret_path,
            previous_secret_paths,
        } = scheme
        else {
            return Ok(Self::V2a);
        };

        let current = SecretPath::of(subscription_id, secret_path)?;
        let mut previous = Vec::new();
        for path in previous_secret_paths {
            let path = SecretPath::of(subscription_id, path)?;
            if path == current || previous.contains(&path) {
                continue;
            }
            // Fails on the first path over the limit, so `previous` never outgrows it.
            if previous.len() == MAX_PREVIOUS_SECRETS {
                return Err(Report::new(VaultSignError::TooManySecrets)
                    .attach(format!("more than {MAX_PREVIOUS_SECRETS} previous secrets")));
            }
            previous.push(path);
        }
        Ok(Self::V1 { current, previous })
    }
}

impl Signer for VaultSigner<'_> {
    type Error = VaultSignError;

    async fn sign(
        &self,
        message: &WebhookMessage<'_>,
    ) -> Result<HeaderMap, Report<VaultSignError>> {
        match &self.keys {
            Keys::V1 { current, previous } => {
                let current_key = self.vault.symmetric_key(current).await?.ok_or_else(|| {
                    Report::new(VaultSignError::MissingSecret)
                        .attach(self.vault.secret_name(current))
                })?;
                let mut keys = SigningKeys::new(current_key);
                for path in previous {
                    // A rotation that is over can remove a previous secret before every job that
                    // names it is sent.
                    if let Some(key) = self.vault.symmetric_key(path).await? {
                        keys = keys.with_previous(key);
                    } else {
                        tracing::warn!(
                            secret = self.vault.secret_name(path),
                            "a previous secret is not in Vault, so it is skipped"
                        );
                    }
                }
                Ok(keys.sign(message))
            }
            Keys::V2a => {
                let signature = self.vault.sign_digest(&message.asymmetric_digest()).await?;
                Ok(message.headers(signature))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use hash_queue::queues::webhook_delivery::WebhookSignatureScheme;
    use rstest::rstest;
    use type_system::{
        knowledge::entity::{EntityId, id::EntityUuid},
        principal::actor_group::WebId,
    };
    use uuid::Uuid;

    use super::{
        Keys, MAX_PREVIOUS_SECRETS, MAX_SECRET_PATH_LENGTH, SecretPath, TransitSignature,
        TransitSignatureError, VaultSignError,
    };

    const SUBSCRIPTION: &str =
        "00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002";

    fn subscription_id() -> EntityId {
        EntityId {
            web_id: WebId::new(Uuid::from_u128(1)),
            entity_uuid: EntityUuid::new(Uuid::from_u128(2)),
            draft_id: None,
        }
    }

    #[test]
    fn secret_path_of_subscription() {
        let path = format!("webhooks/{SUBSCRIPTION}/rotations/2026-12");

        assert_eq!(
            SecretPath::of(subscription_id(), &path)
                .expect("a path under the subscription's prefix should be its secret path")
                .0,
            path
        );
    }

    #[rstest]
    #[case::other_subscription(
        "webhooks/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000003/\
         current"
    )]
    #[case::other_web(
        "webhooks/00000000-0000-0000-0000-000000000009/00000000-0000-0000-0000-000000000002/\
         current"
    )]
    #[case::outside_webhooks("users/00000000-0000-0000-0000-000000000001/github/token")]
    #[case::prefix_alone(&format!("webhooks/{SUBSCRIPTION}/"))]
    #[case::parent(&format!("webhooks/{SUBSCRIPTION}/../00000000-0000-0000-0000-000000000003/current"))]
    #[case::empty_segment(&format!("webhooks/{SUBSCRIPTION}//current"))]
    #[case::parent_with_tab(&format!(
        "webhooks/{SUBSCRIPTION}/.\t./.\t./00000000-0000-0000-0000-000000000003/current"
    ))]
    fn secret_path_outside_subscription(#[case] path: &str) {
        let report = SecretPath::of(subscription_id(), path)
            .expect_err("a path outside the subscription's prefix should be rejected");

        assert_eq!(
            *report.current_context(),
            VaultSignError::ForeignSecret,
            "{path}"
        );
    }

    #[test]
    fn secret_path_too_long_for_vault() {
        let path = format!(
            "webhooks/{SUBSCRIPTION}/{}",
            "a".repeat(MAX_SECRET_PATH_LENGTH)
        );

        let report = SecretPath::of(subscription_id(), &path)
            .expect_err("a path too long for a request to Vault should be rejected");

        assert_eq!(*report.current_context(), VaultSignError::LongSecretPath);
    }

    fn v1(current: &str, previous: &[&str]) -> WebhookSignatureScheme {
        WebhookSignatureScheme::V1 {
            secret_path: format!("webhooks/{SUBSCRIPTION}/{current}"),
            previous_secret_paths: previous
                .iter()
                .map(|name| format!("webhooks/{SUBSCRIPTION}/{name}"))
                .collect(),
        }
    }

    #[test]
    fn keys_read_each_secret_once() {
        let keys = Keys::of(subscription_id(), &v1("b", &["a", "b", "a", "c"]))
            .expect("the scheme should name secrets of the subscription");

        assert_eq!(
            keys,
            Keys::V1 {
                current: SecretPath(format!("webhooks/{SUBSCRIPTION}/b")),
                previous: vec![
                    SecretPath(format!("webhooks/{SUBSCRIPTION}/a")),
                    SecretPath(format!("webhooks/{SUBSCRIPTION}/c")),
                ],
            },
            "a repeated path, or the current one among the previous, should be read once"
        );
    }

    #[test]
    fn keys_reject_more_previous_secrets_than_a_rotation_keeps() {
        let previous: Vec<_> = (0..=MAX_PREVIOUS_SECRETS)
            .map(|index| format!("previous-{index}"))
            .collect();
        let previous: Vec<_> = previous.iter().map(String::as_str).collect();

        let report = Keys::of(subscription_id(), &v1("current", &previous))
            .expect_err("more previous secrets than a rotation keeps should be rejected");

        assert_eq!(*report.current_context(), VaultSignError::TooManySecrets);
    }

    #[test]
    fn parse_transit_signature() {
        let signature = format!("vault:v12:{}==", "A".repeat(86))
            .parse::<TransitSignature>()
            .expect("the signature should parse");

        assert_eq!(
            signature.version.get(),
            12,
            "a rotated key should keep its version"
        );
        assert_eq!(signature.signature.as_bytes(), &[0; 64]);
    }

    #[rstest]
    #[case::no_prefix("AAAA", TransitSignatureError::Format)]
    #[case::version_zero("vault:v0:AAAA", TransitSignatureError::Version)]
    #[case::not_base64("vault:v1:not base64", TransitSignatureError::Encoding)]
    #[case::short("vault:v1:AAAA", TransitSignatureError::Length)]
    fn parse_transit_signature_rejects(
        #[case] text: &str,
        #[case] expected: TransitSignatureError,
    ) {
        assert_eq!(
            text.parse::<TransitSignature>()
                .expect_err("the text should not be a Transit signature"),
            expected,
            "{text}"
        );
    }
}
