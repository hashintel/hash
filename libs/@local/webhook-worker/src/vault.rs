use core::{pin::Pin, time::Duration};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use error_stack::{Report, ResultExt as _};
use hash_crypto::Secret;
use hash_queue::queues::webhook_delivery::WebhookSignatureScheme;
use hash_webhook_sender::Signer;
use hash_webhooks::{
    AsymmetricSignature, SigningKey, SigningKeys, SymmetricKey, SymmetricSecret, WebhookMessage,
};
use http::HeaderMap;
use serde::Deserialize;
use url::Url;
use vaultrs::{
    api::transit::KeyType,
    client::{VaultClient, VaultClientSettingsBuilder},
    error::ClientError,
};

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
            Some(format!("Vault answered {code}: {}", errors.join("; ")))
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

/// A `v1` secret in the key-value engine, which the HASH API stores under `value`.
#[derive(Deserialize)]
struct StoredSecret {
    value: String,
}

/// The Vault that holds the keys that sign webhooks.
#[derive(derive_more::Debug)]
pub struct Vault {
    #[debug(skip)]
    client: VaultClient,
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
    ///   derivation context
    pub async fn connect(config: VaultConfig) -> Result<Self, Report<VaultError>> {
        let settings = VaultClientSettingsBuilder::default()
            .address(config.address)
            .token(config.token.expose())
            .timeout(Some(config.timeout))
            .build()
            .change_context(VaultError::Setup)?;
        let vault = Self {
            client: VaultClient::new(settings).change_context(VaultError::Setup)?,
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
        Ok(vault)
    }

    /// Signs with the keys that `scheme` names.
    #[must_use]
    pub const fn signer<'vault>(
        &'vault self,
        scheme: &'vault WebhookSignatureScheme,
    ) -> VaultSigner<'vault> {
        VaultSigner {
            vault: self,
            scheme,
        }
    }

    fn transit_key_name(&self) -> String {
        format!("Transit key: {}/{}", self.transit_mount, self.transit_key)
    }

    fn secret_name(&self, path: &str) -> String {
        format!("secret: {}/{path}", self.secret_mount)
    }

    /// The `v1` key whose secret is at `path` in the key-value engine, or `None` if no secret is
    /// there, such as when its latest version is deleted.
    ///
    /// The secret is zeroed once it is parsed. The response body that `vaultrs` reads is freed
    /// without being zeroed.
    async fn symmetric_key(
        &self,
        path: &str,
    ) -> Result<Option<SigningKey>, Report<VaultSignError>> {
        let stored: StoredSecret =
            match vaultrs::kv2::read(&self.client, &self.secret_mount, path).await {
                Ok(stored) => stored,
                Err(error) if status(&error) == Some(404) => return Ok(None),
                Err(error) => {
                    // A secret without a `value` string fails to deserialize.
                    let context = if matches!(error, ClientError::JsonParseError { .. }) {
                        VaultSignError::InvalidSecret
                    } else {
                        VaultSignError::ReadSecret
                    };
                    return Err(vault_report(error, context).attach(self.secret_name(path)));
                }
            };
        let secret = Secret::from_string(stored.value)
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
        parse_transit_signature(&response.signature)
            .change_context(VaultSignError::Transit)
            .attach_with(|| self.transit_key_name())
    }
}

/// Why a Transit signature could not be read.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the Transit signature is not `vault:v<version>:` and 64 bytes of base64")]
struct TransitSignatureError;

/// The Ed25519 signature in `vault:v<version>:<base64>`, which Transit returns.
fn parse_transit_signature(
    text: &str,
) -> Result<AsymmetricSignature, Report<TransitSignatureError>> {
    let encoded = text
        .strip_prefix("vault:v")
        .and_then(|rest| rest.split_once(':'))
        .map(|(_version, encoded)| encoded)
        .ok_or(TransitSignatureError)?;
    let mut signature = [0; 64];
    let length = STANDARD
        .decode_slice(encoded, &mut signature)
        .change_context(TransitSignatureError)?;
    if length != signature.len() {
        return Err(Report::new(TransitSignatureError));
    }
    Ok(AsymmetricSignature::from(signature))
}

/// Signs the messages of one delivery with the keys in Vault that its scheme names.
///
/// `v1` reads the endpoint's secrets from the key-value engine and signs in this process. `v2a`
/// sends the digest of the message to Transit, so the key never leaves Vault.
#[derive(Debug, Copy, Clone)]
pub struct VaultSigner<'vault> {
    vault: &'vault Vault,
    scheme: &'vault WebhookSignatureScheme,
}

impl Signer for VaultSigner<'_> {
    type Error = VaultSignError;

    async fn sign(
        &self,
        message: &WebhookMessage<'_>,
    ) -> Result<HeaderMap, Report<VaultSignError>> {
        match self.scheme {
            WebhookSignatureScheme::V1 {
                secret_path,
                previous_secret_paths,
            } => {
                let current = self
                    .vault
                    .symmetric_key(secret_path)
                    .await?
                    .ok_or_else(|| {
                        Report::new(VaultSignError::MissingSecret)
                            .attach(self.vault.secret_name(secret_path))
                    })?;
                let mut keys = SigningKeys::new(current);
                for path in previous_secret_paths {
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
            WebhookSignatureScheme::V2a => {
                let signature = self.vault.sign_digest(&message.asymmetric_digest()).await?;
                Ok(message.headers(signature))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_transit_signature;

    #[test]
    fn parse_transit_signature_of_any_key_version() {
        let signature = parse_transit_signature(&format!("vault:v12:{}==", "A".repeat(86)))
            .expect("the signature should parse");

        assert_eq!(signature.as_bytes(), &[0; 64]);
    }

    #[test]
    fn parse_transit_signature_rejects_other_length() {
        let _report = parse_transit_signature("vault:v1:AAAA")
            .expect_err("a signature that is not 64 bytes should not parse");
    }
}
