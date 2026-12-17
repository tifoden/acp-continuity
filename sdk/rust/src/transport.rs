use crate::{wire, Peer};
use reqwest::{blocking::Client, header, Url};
use serde_json::Value;
use std::io::Read;
use std::time::Duration;

pub(crate) fn valid_peer(p: &Peer, allow_loopback: bool) -> bool {
    let Ok(url) = Url::parse(&p.origin) else {
        return false;
    };
    if url.origin().ascii_serialization() != p.origin || url.port() == Some(0) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    if !(url.scheme() == "https"
        || allow_loopback && url.scheme() == "http" && matches!(host, "127.0.0.1" | "[::1]"))
    {
        return false;
    }
    if !host.starts_with('[')
        && (host.len() > 253
            || host.split('.').any(|s| {
                s.is_empty()
                    || s.len() > 63
                    || s.starts_with('-')
                    || s.ends_with('-')
                    || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
            }))
    {
        return false;
    }
    let token = p.token.trim_end_matches('=');
    (16..=4096).contains(&p.token.len())
        && p.token.len() - token.len() <= 2
        && token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._~+/-".contains(&c))
        && p.skills
            .as_ref()
            .is_none_or(|s| s.iter().all(|id| wire::skill(id)))
        && p.context_keys.as_ref().is_none_or(|s| wire::keys(s))
}

pub(crate) fn client(timeout: Duration) -> Option<Client> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .retry(reqwest::retry::never())
        .pool_max_idle_per_host(0)
        .http1_only()
        .timeout(timeout)
        .build()
        .ok()
}

fn valid_content_type(headers: &header::HeaderMap, expected: &str) -> bool {
    let mut values = headers.get_all(header::CONTENT_TYPE).iter();
    let Some(value) = values.next().and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let mut parts = value.split(';').map(str::trim_ascii);
    if values.next().is_some()
        || !parts
            .next()
            .is_some_and(|s| s.eq_ignore_ascii_case(expected))
    {
        return false;
    }
    let Some(param) = parts.next() else {
        return true;
    };
    let Some((name, charset)) = param.split_once('=') else {
        return false;
    };
    let charset = charset.trim_ascii();
    parts.next().is_none()
        && name.trim_ascii().eq_ignore_ascii_case("charset")
        && (charset.eq_ignore_ascii_case("utf-8") || charset.eq_ignore_ascii_case("\"utf-8\""))
}

pub(crate) fn exchange(client: &Client, peer: &Peer, body: Option<Vec<u8>>) -> Option<Value> {
    let (request, mime) = match body {
        None => (
            client.get(format!("{}/.well-known/agent-card.json", peer.origin)),
            "application/json",
        ),
        Some(bytes) => {
            let mime = "application/a2a+json";
            let req = client
                .post(format!("{}/acp/message:send", peer.origin))
                .bearer_auth(&peer.token)
                .header(header::CONTENT_TYPE, mime)
                .header("A2A-Version", "1.0")
                .header("A2A-Extensions", crate::EXTENSION)
                .body(bytes);
            (req, mime)
        }
    };
    let res = request.header(header::ACCEPT, mime).send().ok()?;
    let h = res.headers();
    if res.status() != reqwest::StatusCode::OK
        || !valid_content_type(h, mime)
        || h.contains_key(header::CONTENT_ENCODING)
        || res.content_length().is_some_and(|n| n > wire::LIMIT as u64)
    {
        return None;
    }
    let mut buf = Vec::new();
    res.take(wire::LIMIT as u64 + 1)
        .read_to_end(&mut buf)
        .ok()?;
    wire::decode(&buf)
}
