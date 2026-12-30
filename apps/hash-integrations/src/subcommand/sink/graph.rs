//! Local Graph REST transport. Never forward a service credential to a redirect or proxy.

use core::time::Duration;

use hash_crypto::Secret;
use hash_middleware::authentication::{
    request::ACTOR_ID_HEADER, service_secret::SERVICE_AUTH_SCHEME,
};
use reqwest::{
    Client, Method,
    header::{AUTHORIZATION, HeaderMap, HeaderValue},
    redirect::Policy,
};
use serde::Serialize;
use type_system::principal::actor::ActorEntityUuid;

use crate::subcommand::config::{self, GraphConfig};

#[derive(Clone)]
pub(super) struct Graph {
    client: Client,
    port: u16,
}

impl Graph {
    pub(super) fn new(
        port: u16,
        actor: ActorEntityUuid,
    ) -> Result<Self, Box<dyn core::error::Error + Send + Sync>> {
        let settings = config::from_env::<GraphConfig>()
            .filter(|settings| !settings.secret.is_empty())
            .ok_or("set HASH_SERVICE_SECRET")?;
        let credential = Secret::from_string(format!(
            "{SERVICE_AUTH_SCHEME} {}",
            settings.secret.expose()
        ));
        let mut auth = HeaderValue::from_str(credential.expose())?;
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

    pub(super) fn post_json(
        &self,
        method: Method,
        path: &str,
        body: &(impl Serialize + Sync + ?Sized),
    ) -> reqwest::RequestBuilder {
        self.client
            .request(method, format!("http://127.0.0.1:{}/{path}", self.port))
            .json(body)
    }
}
