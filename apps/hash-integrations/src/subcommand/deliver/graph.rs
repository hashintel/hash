//! Local Graph REST transport. Never forward a service credential to a redirect or proxy.

use core::time::Duration;
use std::env;

use hash_middleware::authentication::{
    request::ACTOR_ID_HEADER, service_secret::SERVICE_AUTH_SCHEME,
};
use reqwest::{
    Client, Method,
    header::{AUTHORIZATION, HeaderMap, HeaderValue},
    redirect::Policy,
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use type_system::principal::actor::ActorEntityUuid;

use super::Result;

pub(super) struct Graph {
    client: Client,
    port: u16,
}

impl Graph {
    pub(super) fn new(port: u16, actor: ActorEntityUuid) -> Result<Self> {
        let secret = env::var("HASH_SERVICE_SECRET")
            .map_err(|err| format!("set HASH_SERVICE_SECRET: {err}"))?;
        let mut auth = HeaderValue::from_str(&format!("{SERVICE_AUTH_SCHEME} {secret}"))?;
        auth.set_sensitive(true);
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, auth);
        headers.insert(
            ACTOR_ID_HEADER.parse::<reqwest::header::HeaderName>()?,
            actor.to_string().parse()?,
        );
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .default_headers(headers)
            .timeout(Duration::from_secs(90))
            .build()?;
        Ok(Self { client, port })
    }

    pub(super) async fn request<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: &(impl Serialize + Sync + ?Sized),
    ) -> Result<T> {
        let response = self
            .client
            .request(method, format!("http://127.0.0.1:{}/{path}", self.port))
            .json(body)
            .send()
            .await?;
        let status = response.status();
        if !status.is_success() {
            let text = response.text().await?;
            return Err(format!(
                "Graph {path}: {status}: {}",
                text.chars().take(500).collect::<String>()
            )
            .into());
        }
        Ok(response.json().await?)
    }
}

pub(super) fn current() -> Value {
    json!({
        "pinned": {"axis":"transactionTime", "timestamp":null},
        "variable": {"axis":"decisionTime", "interval":{"start":null, "end":null}}
    })
}
