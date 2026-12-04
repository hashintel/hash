use alloc::string::{String, ToString as _};
use core::{error::Error as _, fmt::Write as _, time::Duration};
use std::time::SystemTime;

use http::{HeaderMap, StatusCode, header::RETRY_AFTER};
use time::UtcDateTime;

/// The longest delay that a `retry-after` header can ask for. A longer one is cut to this, so an
/// endpoint cannot push a time past what the caller can represent.
pub const MAX_RETRY_AFTER: Duration = Duration::from_hours(24);

/// One attempt to deliver a message: the time it was signed with, how long it took, and what came
/// of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attempt {
    /// The time the attempt was signed with, as sent in `webhook-timestamp`.
    pub timestamp: UtcDateTime,
    /// How long the attempt took, until the response's status and headers arrived or the attempt
    /// failed.
    pub duration: Duration,
    pub outcome: Outcome,
}

/// What came of an attempt to deliver a message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The endpoint answered with a `2xx` status.
    Delivered { status: StatusCode },
    /// The endpoint answered `410 Gone`: it wants no more messages, and should be disabled.
    Gone,
    /// The endpoint is overloaded or rate-limits the sender: it answered `429`, `502`, `503` or
    /// `504`. Further attempts should be slowed down.
    ///
    /// Standard Webhooks names `503` only as a status that may carry `retry-after`, and treats it
    /// as a failure otherwise. It counts as throttled here, because it means the endpoint is
    /// overloaded.
    Throttled {
        status: StatusCode,
        /// How long the endpoint asked to wait before the next attempt, from when the response
        /// arrived, at most [`MAX_RETRY_AFTER`].
        retry_after: Option<Duration>,
    },
    /// The endpoint answered with any other status. A redirect is not followed and counts as
    /// rejected, because the webhook URL should be updated instead.
    Rejected {
        status: StatusCode,
        /// How long the endpoint asked to wait before the next attempt, from when the response
        /// arrived, at most [`MAX_RETRY_AFTER`].
        retry_after: Option<Duration>,
    },
    /// The endpoint did not answer within the sender's timeout, after the connection was made.
    /// The endpoint may have received the message.
    TimedOut,
    /// The attempt failed before a response arrived: the name did not resolve, connecting or the
    /// TLS handshake failed or took longer than the connect timeout, or the connection broke. If
    /// it broke after the request was written, the endpoint may have received the message.
    Unreachable {
        /// The cause as the HTTP client reports it, without the URL, such as
        /// `error sending request: client error (Connect): dns error: failed to lookup address
        /// information`.
        cause: String,
    },
}

impl Outcome {
    /// The outcome of a response with `status` and `headers`, received at `now`.
    pub(crate) fn of_response(status: StatusCode, headers: &HeaderMap, now: SystemTime) -> Self {
        if status.is_success() {
            return Self::Delivered { status };
        }

        let retry_after = retry_after(headers, now);
        match status {
            StatusCode::GONE => Self::Gone,
            StatusCode::TOO_MANY_REQUESTS
            | StatusCode::BAD_GATEWAY
            | StatusCode::SERVICE_UNAVAILABLE
            | StatusCode::GATEWAY_TIMEOUT => Self::Throttled {
                status,
                retry_after,
            },
            _ => Self::Rejected {
                status,
                retry_after,
            },
        }
    }

    /// The outcome of a request that failed with `error` before a response arrived.
    pub(crate) fn of_error(error: reqwest::Error) -> Self {
        if error.is_timeout() && !error.is_connect() {
            return Self::TimedOut;
        }

        // The error's `Display` holds the whole URL, whose path or query can hold a token. Its
        // sources do not.
        let error = error.without_url();
        let mut cause = error.to_string();
        let mut source = error.source();
        while let Some(error) = source {
            write!(cause, ": {error}").expect("writing to a `String` should not fail");
            source = error.source();
        }
        Self::Unreachable { cause }
    }
}

/// The delay that the `retry-after` header of `headers` asks for, as seconds or as an HTTP date
/// relative to `now`, at most [`MAX_RETRY_AFTER`]. A date in the past asks for no delay.
fn retry_after(headers: &HeaderMap, now: SystemTime) -> Option<Duration> {
    let value = headers.get(RETRY_AFTER)?.to_str().ok()?.trim();
    let delay = if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()) {
        // Digits that overflow `u64` ask for a delay longer than the maximum.
        Duration::from_secs(value.parse().unwrap_or(u64::MAX))
    } else {
        let date = httpdate::parse_http_date(value).ok()?;
        date.duration_since(now).unwrap_or(Duration::ZERO)
    };
    Some(delay.min(MAX_RETRY_AFTER))
}

#[cfg(test)]
mod tests {
    use core::time::Duration;
    use std::time::SystemTime;

    use http::{HeaderMap, HeaderValue, StatusCode, header::RETRY_AFTER};
    use rstest::rstest;

    use super::{MAX_RETRY_AFTER, Outcome};

    fn now() -> SystemTime {
        httpdate::parse_http_date("Wed, 02 Dec 2026 12:00:00 GMT")
            .expect("the date should be an HTTP date")
    }

    fn headers(retry_after: Option<&'static str>) -> HeaderMap {
        let mut headers = HeaderMap::new();
        if let Some(value) = retry_after {
            headers.insert(RETRY_AFTER, HeaderValue::from_static(value));
        }
        headers
    }

    /// Spec: "Delivery success and failure".
    #[rstest]
    #[case::ok(200, None, Outcome::Delivered { status: StatusCode::OK })]
    #[case::gone(410, Some("60"), Outcome::Gone)]
    #[case::too_many_requests(
        429,
        Some("7"),
        Outcome::Throttled { status: StatusCode::TOO_MANY_REQUESTS, retry_after: Some(Duration::from_secs(7)) }
    )]
    #[case::service_unavailable(
        503,
        Some("Wed, 02 Dec 2026 12:01:30 GMT"),
        Outcome::Throttled { status: StatusCode::SERVICE_UNAVAILABLE, retry_after: Some(Duration::from_secs(90)) }
    )]
    #[case::found(302, None, Outcome::Rejected { status: StatusCode::FOUND, retry_after: None })]
    #[case::internal_server_error(
        500,
        Some("3"),
        Outcome::Rejected { status: StatusCode::INTERNAL_SERVER_ERROR, retry_after: Some(Duration::from_secs(3)) }
    )]
    fn of_response(
        #[case] status: u16,
        #[case] retry_after: Option<&'static str>,
        #[case] expected: Outcome,
    ) {
        let status = StatusCode::from_u16(status).expect("the status should be valid");

        assert_eq!(
            Outcome::of_response(status, &headers(retry_after), now()),
            expected,
            "a response of {status} should give {expected:?}"
        );
    }

    /// Spec: the `retry-after` header, in "Delivery success and failure".
    #[rstest]
    #[case::past_date("Wed, 02 Dec 2026 11:00:00 GMT", Some(Duration::ZERO))]
    #[case::padded_seconds(" 5 ", Some(Duration::from_secs(5)))]
    #[case::signed_seconds("+5", None)]
    #[case::garbage("soon", None)]
    #[case::longer_than_longest("86401", Some(MAX_RETRY_AFTER))]
    #[case::largest_seconds("18446744073709551615", Some(MAX_RETRY_AFTER))]
    #[case::overflowing_seconds("99999999999999999999999", Some(MAX_RETRY_AFTER))]
    #[case::far_date("Fri, 31 Dec 9999 23:59:59 GMT", Some(MAX_RETRY_AFTER))]
    fn retry_after(#[case] value: &'static str, #[case] expected: Option<Duration>) {
        assert_eq!(
            super::retry_after(&headers(Some(value)), now()),
            expected,
            "`retry-after: {value}` should ask for {expected:?}"
        );
    }
}
