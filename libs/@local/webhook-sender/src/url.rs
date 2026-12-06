use url::Url;

/// Why a URL is not a webhook URL.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum WebhookUrlParseError {
    #[display("the webhook URL does not use `https`")]
    Scheme,
    #[display("the webhook URL has a user name or a password")]
    Credentials,
    #[display("the webhook URL has port 0")]
    Port,
    #[display("the webhook URL cannot be sent in an HTTP request, such as when it is too long")]
    Request,
}

/// The URL that the messages of an endpoint are sent to: `https`, without a user name or
/// password, on a port other than 0, and short enough to send in an HTTP request.
///
/// `Debug` shows the origin only, because the path or the query can hold a token of the consumer.
#[derive(Clone, PartialEq, Eq, derive_more::Debug)]
#[debug("WebhookUrl({:?})", _0.origin().ascii_serialization())]
pub struct WebhookUrl(Url);

impl WebhookUrl {
    #[must_use]
    pub const fn as_url(&self) -> &Url {
        &self.0
    }
}

impl TryFrom<Url> for WebhookUrl {
    type Error = WebhookUrlParseError;

    fn try_from(url: Url) -> Result<Self, Self::Error> {
        // The `url` crate requires a host for `https`, so a URL that passes this has one.
        if url.scheme() != "https" {
            return Err(WebhookUrlParseError::Scheme);
        }
        if !url.username().is_empty() || url.password().is_some() {
            return Err(WebhookUrlParseError::Credentials);
        }
        if url.port() == Some(0) {
            return Err(WebhookUrlParseError::Port);
        }
        if url.as_str().parse::<http::Uri>().is_err() {
            return Err(WebhookUrlParseError::Request);
        }
        Ok(Self(url))
    }
}

#[cfg(test)]
mod tests {
    use alloc::format;
    use core::mem;

    use rstest::rstest;
    use url::Url;

    use super::{WebhookUrl, WebhookUrlParseError};

    fn parse(text: &str) -> Result<WebhookUrl, WebhookUrlParseError> {
        WebhookUrl::try_from(Url::parse(text).expect("the text should be a URL"))
    }

    /// Spec: "Enforcing HTTPS".
    #[rstest]
    #[case::http("http://example.com/hooks", WebhookUrlParseError::Scheme)]
    #[case::user("https://user@example.com/hooks", WebhookUrlParseError::Credentials)]
    #[case::port_zero("https://example.com:0/hooks", WebhookUrlParseError::Port)]
    fn rejects(#[case] url: &str, #[case] expected: WebhookUrlParseError) {
        let error = parse(url).expect_err("the URL should not be a webhook URL");

        assert_eq!(
            mem::discriminant(&error),
            mem::discriminant(&expected),
            "{url} should fail with {expected}, not {error}"
        );
    }

    #[test]
    fn rejects_url_too_long_for_request() {
        let error = parse(&format!(
            "https://example.com/hooks?token={}",
            "a".repeat(70_000)
        ))
        .expect_err("a URL too long for an HTTP request should not be a webhook URL");

        assert!(
            matches!(error, WebhookUrlParseError::Request),
            "the URL should fail as unsendable, not {error}"
        );
    }

    #[test]
    fn debug_shows_origin_only() {
        let url = parse("https://example.com:8443/hooks?token=abc")
            .expect("the URL should be a webhook URL");

        assert_eq!(
            format!("{url:?}"),
            "WebhookUrl(\"https://example.com:8443\")",
            "the debug output should leave out the path and the query"
        );
    }
}
