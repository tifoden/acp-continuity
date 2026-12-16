//! Strict wire parsing. Keep the extension closed and A2A metadata open.
use crate::{Offer, Peer, Policy, EXTENSION};
use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{json, Map, Value};
use std::fmt;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub(crate) const LIMIT: usize = 1 << 20;
const MAX_SAFE: u64 = (1 << 53) - 1;

// serde_json::Value normally keeps the last duplicate key. Reject duplicates,
// including escaped spellings of a key, before making any policy decision.
struct Unique(Value);
struct UniqueVisitor;

impl<'de> Deserialize<'de> for Unique {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_any(UniqueVisitor)
    }
}

impl<'de> Visitor<'de> for UniqueVisitor {
    type Value = Unique;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("JSON with unique keys")
    }
    fn visit_bool<E: de::Error>(self, x: bool) -> Result<Unique, E> {
        Ok(Unique(x.into()))
    }
    fn visit_i64<E: de::Error>(self, x: i64) -> Result<Unique, E> {
        Ok(Unique(x.into()))
    }
    fn visit_u64<E: de::Error>(self, x: u64) -> Result<Unique, E> {
        Ok(Unique(x.into()))
    }
    fn visit_f64<E: de::Error>(self, x: f64) -> Result<Unique, E> {
        if !x.is_finite() {
            return Err(E::custom("non-finite number"));
        }
        Ok(Unique(x.into()))
    }
    fn visit_str<E: de::Error>(self, x: &str) -> Result<Unique, E> {
        Ok(Unique(x.into()))
    }
    fn visit_unit<E: de::Error>(self) -> Result<Unique, E> {
        Ok(Unique(Value::Null))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Unique, A::Error> {
        let mut a = Vec::new();
        while let Some(Unique(v)) = seq.next_element()? {
            a.push(v);
        }
        Ok(Unique(Value::Array(a)))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Unique, A::Error> {
        let mut out = Map::new();
        while let Some((k, Unique(v))) = map.next_entry::<String, Unique>()? {
            if out.insert(k, v).is_some() {
                return Err(de::Error::custom("duplicate key"));
            }
        }
        Ok(Unique(Value::Object(out)))
    }
}

pub(crate) fn bounded(value: &Value, depth: usize) -> bool {
    depth <= 64
        && match value {
            Value::Array(a) => a.iter().all(|v| bounded(v, depth + 1)),
            Value::Object(m) => m.values().all(|v| bounded(v, depth + 1)),
            Value::Number(n) => n.as_f64().is_some_and(|n| n.abs() <= MAX_SAFE as f64),
            _ => true,
        }
}

pub(crate) fn decode(raw: &[u8]) -> Option<Value> {
    if raw.len() > LIMIT {
        return None;
    }
    let Unique(value) = serde_json::from_slice(raw).ok()?;
    (value.is_object() && bounded(&value, 0)).then_some(value)
}

pub(crate) fn skill(id: &str) -> bool {
    if id.len() > 128 {
        return false;
    }
    let Some((prefix, v)) = id.rsplit_once(".v") else {
        return false;
    };
    prefix.contains('.')
        && !v.is_empty()
        && !v.starts_with('0')
        && v.bytes().all(|c| c.is_ascii_digit())
        && prefix.split('.').all(|s| {
            s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
                && s.bytes().all(|c| {
                    c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'-')
                })
        })
}

pub(crate) fn locale(value: &str) -> bool {
    let (lang, region) = value
        .split_once('-')
        .map_or((value, None), |(a, b)| (a, Some(b)));
    (2..=3).contains(&lang.len())
        && lang.bytes().all(|c| c.is_ascii_lowercase())
        && region.is_none_or(|r| r.len() == 2 && r.bytes().all(|c| c.is_ascii_uppercase()))
}

pub(crate) fn keys(names: &[String]) -> bool {
    names.len() <= 32
        && names.iter().enumerate().all(|(i, s)| {
            s.len() <= 64
                && s.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
                && !names[..i].contains(s)
        })
}

pub(crate) fn valid_id(s: &str) -> bool {
    Uuid::parse_str(s).is_ok_and(|v| {
        v.get_version_num() == 4 && v.get_variant() == uuid::Variant::RFC4122 && v.to_string() == s
    })
}

pub(crate) fn fresh(expires: u64) -> bool {
    let Ok(time) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return false;
    };
    time.as_secs() < expires && expires <= time.as_secs() + 120
}

pub(crate) fn card(doc: &Value, peer: &Peer) -> Option<Vec<String>> {
    let url = format!("{}/acp", peer.origin);
    if !doc["supportedInterfaces"].as_array()?.iter().any(|entry| {
        entry["url"] == url
            && entry["protocolVersion"] == "1.0"
            && entry["protocolBinding"] == "HTTP+JSON"
    }) {
        return None;
    }
    let mut found = false;
    for item in doc["capabilities"]["extensions"].as_array()? {
        let uri = item["uri"].as_str()?;
        if uri == EXTENSION {
            if found || item["required"] != true || item["params"]["version"] != "0.1" {
                return None;
            }
            found = true;
        } else if uri.is_empty() || item.get("required").is_some_and(|v| v != false) {
            return None;
        }
    }
    if !found {
        return None;
    }
    let mut ids = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for entry in doc["skills"].as_array()? {
        let id = entry["id"].as_str()?;
        if id.is_empty() || !seen.insert(id) {
            return None;
        }
        if skill(id) && peer.permits(id) {
            ids.push(id.to_owned())
        }
    }
    Some(ids)
}

pub(crate) fn envelope(payload: Value) -> Option<(String, Vec<u8>)> {
    let id = Uuid::new_v4().to_string();
    let doc = json!({"message":{"role":"ROLE_USER","messageId":id,"extensions":[EXTENSION],
        "parts":[{"mediaType":"application/json","data":payload}]}});
    if !bounded(&doc, 0) {
        return None;
    }
    let bytes = serde_json::to_vec(&doc).ok()?;
    (bytes.len() <= LIMIT).then_some((id, bytes))
}

pub(crate) fn reply(mut doc: Value, request: &str) -> Option<Value> {
    if doc.get("task").is_some() {
        return None;
    }
    let msg = doc.get_mut("message")?;
    let id = msg["messageId"].as_str()?;
    if !valid_id(id)
        || id == request
        || msg["role"] != "ROLE_AGENT"
        || msg["extensions"] != json!([EXTENSION])
    {
        return None;
    }
    let [part] = msg.get_mut("parts")?.as_array_mut()?.as_mut_slice() else {
        return None;
    };
    if part["mediaType"] != "application/json"
        || ["text", "raw", "url"].iter().any(|k| part.get(k).is_some())
    {
        return None;
    }
    let data = part.get_mut("data")?.take();
    (data["inReplyTo"] == request).then_some(data)
}

// Protobuf Value may render integer fields as doubles.
fn integer(v: &Value) -> Option<u64> {
    let x = v.as_f64()?;
    (x >= 0.0 && x <= MAX_SAFE as f64 && x.fract() == 0.0).then_some(x as u64)
}

pub(crate) fn offer(mut data: Value, id: &str, policy: &Policy) -> Option<Offer> {
    for k in ["priceMicros", "retentionSeconds", "etaMs", "expiresAt"] {
        data[k] = integer(&data[k])?.into();
    }
    let q: Offer = serde_json::from_value(data).ok()?;
    (q.op == "offer"
        && valid_id(&q.offer_id)
        && q.skill == id
        && q.locale == policy.locale
        && q.effect == policy.effect
        && q.price_micros <= policy.max_price_micros
        && q.retention_seconds <= policy.max_retention_seconds
        && q.eta_ms <= policy.max_eta_ms
        && keys(&q.required_context)
        && fresh(q.expires_at))
    .then_some(q)
}

pub(crate) fn result(mut data: Value, q: &Offer) -> Option<Value> {
    if data.as_object()?.len() != 6
        || data["op"] != "result"
        || data["offerId"] != q.offer_id
        || data["skill"] != q.skill
        || integer(&data["priceMicros"])? != u64::from(q.price_micros)
        || !data["output"].is_object()
    {
        return None;
    }
    Some(data["output"].take())
}
