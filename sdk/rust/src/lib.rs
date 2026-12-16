//! Blocking home client for ACP Continuity 0.1 over A2A HTTP+JSON.
//!
//! Reuse a Router per home account. An Error::Uncertain must be reconciled
//! before another attempt. Never provide private memory as task input.
mod transport;
mod wire;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const EXTENSION: &str = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9";

/// Use None for unrestricted skill/context permissions, Some(vec![]) to deny all.
/// Peer deliberately has no Debug or Serialize implementation.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Peer {
    pub origin: String,
    token: String,
    pub skills: Option<Vec<String>>,
    pub context_keys: Option<Vec<String>>,
}
impl Peer {
    pub fn new(origin: impl Into<String>, token: impl Into<String>) -> Self {
        Self {
            origin: origin.into(),
            token: token.into(),
            skills: None,
            context_keys: None,
        }
    }
    fn permits(&self, id: &str) -> bool {
        self.skills
            .as_ref()
            .is_none_or(|ids| ids.iter().any(|s| s == id))
    }
}

/// HTTP loopback is disabled except in explicit test mode.
pub struct Options {
    pub allow_loopback: bool,
    pub timeout: Duration,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            allow_loopback: false,
            timeout: Duration::from_secs(30),
        }
    }
}

/// Local limits and memory permissions for one delegation.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    pub locale: String,
    pub effect: String,
    pub max_price_micros: u32,
    pub max_retention_seconds: u32,
    pub max_eta_ms: u32,
    pub allowed_context: Vec<String>,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            locale: "en".into(),
            effect: "read".into(),
            max_price_micros: 0,
            max_retention_seconds: 0,
            max_eta_ms: 30000,
            allowed_context: vec![],
        }
    }
}

impl Policy {
    fn valid(&self) -> bool {
        wire::locale(&self.locale)
            && matches!(self.effect.as_str(), "read" | "write")
            && [
                self.max_price_micros,
                self.max_retention_seconds,
                self.max_eta_ms,
            ]
            .iter()
            .all(|n| *n <= i32::MAX as u32)
            && wire::keys(&self.allowed_context)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Offer {
    pub op: String,
    pub in_reply_to: String,
    pub offer_id: String,
    pub skill: String,
    pub locale: String,
    pub effect: String,
    pub price_micros: u32,
    pub retention_seconds: u32,
    pub eta_ms: u32,
    pub required_context: Vec<String>,
    pub expires_at: u64,
}

/// Borrowed, immutable view of the exact action to approve.
#[derive(Serialize)]
pub struct Review<'a> {
    pub provider: &'a str,
    pub offer: &'a Offer,
    pub input: &'a Value,
    pub context: &'a Value,
}

pub struct Receipt {
    pub provider: String,
    pub message_id: String,
    pub offer: Offer,
    pub output: Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    Invalid,
    NoRoute,
    ApprovalRequired,
    Expired,
    Replay,
    Capacity,
    /// The provider may have acted. Do not retry or fail over.
    Uncertain {
        provider: String,
        offer_id: String,
        message_id: String,
    },
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Invalid => "invalid client configuration or request",
            Self::NoRoute => "no eligible offer",
            Self::ApprovalRequired => "approval missing or denied",
            Self::Expired => "expired offer",
            Self::Replay => "offer already attempted",
            Self::Capacity => "offer replay cache unavailable",
            Self::Uncertain { .. } => "unconfirmed delegation, do not retry automatically",
        })
    }
}
impl std::error::Error for Error {}

pub struct Discovery {
    pub provider: String,
    /// None if the card was unavailable or incompatible.
    pub skills: Option<Vec<String>>,
}

/// A reusable blocking client. Call from a synchronous worker.
pub struct Router {
    peers: Vec<Peer>,
    client: reqwest::blocking::Client,
    spent: Mutex<HashMap<(String, String), Instant>>,
}

impl Router {
    pub fn new(peers: Vec<Peer>, options: Options) -> Result<Self, Error> {
        let mut origins = HashSet::new();
        let mut tokens = HashSet::new();
        if !(1..=64).contains(&peers.len())
            || !(Duration::from_millis(1)..=Duration::from_secs(120)).contains(&options.timeout)
            || peers.iter().any(|p| {
                !transport::valid_peer(p, options.allow_loopback)
                    || !origins.insert(&p.origin)
                    || !tokens.insert(&p.token)
            })
        {
            return Err(Error::Invalid);
        }
        let client = transport::client(options.timeout).ok_or(Error::Invalid)?;
        Ok(Self {
            peers,
            client,
            spent: Mutex::new(HashMap::new()),
        })
    }

    // Scope ends only after all candidates have responded or timed out.
    fn parallel<T: Send>(&self, f: impl Fn(&Peer) -> Option<T> + Sync) -> Vec<Option<T>> {
        std::thread::scope(|scope| {
            let workers: Vec<_> = self
                .peers
                .iter()
                .map(|peer| {
                    let f = &f;
                    std::thread::Builder::new()
                        .spawn_scoped(scope, move || f(peer))
                        .ok()
                })
                .collect();
            workers.into_iter().map(|h| h?.join().ok()?).collect()
        })
    }

    fn skills(&self, p: &Peer) -> Option<Vec<String>> {
        let card = transport::exchange(&self.client, p, None)?;
        wire::card(&card, p)
    }

    /// Public, anonymous discovery in configured peer order.
    pub fn discover(&self) -> Vec<Discovery> {
        self.peers
            .iter()
            .zip(self.parallel(|p| self.skills(p)))
            .map(|(p, skills)| Discovery {
                provider: p.origin.clone(),
                skills,
            })
            .collect()
    }

    fn quote(&self, peer: &Peer, id: &str, policy: &Policy, memory: &Value) -> Option<Offer> {
        if !peer.permits(id) || !self.skills(peer)?.iter().any(|k| k == id) {
            return None;
        }
        let (mid, body) = wire::envelope(json!({
            "op":"propose","skill":id,"locale":policy.locale,"effect":policy.effect,
            "maxPriceMicros":policy.max_price_micros,
            "maxRetentionSeconds":policy.max_retention_seconds,
            "maxEtaMs":policy.max_eta_ms
        }))?;
        let response = transport::exchange(&self.client, peer, Some(body))?;
        let data = wire::reply(response, &mid)?;
        // Declines, malformed replies and nonmatching terms are ineligible.
        let offer = wire::offer(data, id, policy)?;
        let eligible = offer.required_context.iter().all(|k| {
            memory.get(k).is_some()
                && policy.allowed_context.contains(k)
                && peer
                    .context_keys
                    .as_ref()
                    .is_none_or(|keys| keys.contains(k))
        });
        eligible.then_some(offer)
    }

    fn claim(&self, peer: &Peer, q: &Offer) -> Result<(), Error> {
        let mut spent = self.spent.lock().map_err(|_| Error::Capacity)?;
        let now = Instant::now();
        if !wire::fresh(q.expires_at) {
            return Err(Error::Expired);
        }
        let key = (peer.origin.clone(), q.offer_id.clone());
        spent.retain(|_, v| *v > now);
        if spent.contains_key(&key) {
            return Err(Error::Replay);
        }
        if spent.len() >= 4096 {
            return Err(Error::Capacity);
        }
        spent.insert(key, now + Duration::from_secs(120));
        Ok(())
    }

    /// Disclose the full input to one selected provider. Memory must be an object.
    /// Writes require a positive decision from a trusted, local approval callback.
    pub fn delegate(
        &self,
        skill: &str,
        input: &Value,
        memory: &Value,
        policy: &Policy,
        approve: Option<&mut dyn FnMut(&Review<'_>) -> bool>,
    ) -> Result<Receipt, Error> {
        if !wire::skill(skill)
            || !policy.valid()
            || !input.is_object()
            || !memory.is_object()
            || !wire::bounded(input, 0)
            || serde_json::to_vec(input).map_err(|_| Error::Invalid)?.len() > wire::LIMIT
        {
            return Err(Error::Invalid);
        }
        if policy.effect == "write" && approve.is_none() {
            return Err(Error::ApprovalRequired);
        }
        let offers = self.parallel(|p| self.quote(p, skill, policy, memory));
        let (i, q) = offers
            .into_iter()
            .enumerate()
            .filter_map(|(i, q)| Some((i, q?)))
            .filter(|(_, q)| wire::fresh(q.expires_at))
            .min_by_key(|(i, q)| {
                (
                    q.required_context.len(),
                    q.price_micros,
                    q.retention_seconds,
                    q.eta_ms,
                    *i,
                )
            })
            .ok_or(Error::NoRoute)?;
        let peer = &self.peers[i];
        let mut shared = Map::new();
        for k in &q.required_context {
            let value = &memory[k];
            if !wire::bounded(value, 0) {
                return Err(Error::Invalid);
            }
            shared.insert(k.clone(), value.clone());
        }
        let context = Value::Object(shared);
        let (mid, body) = wire::envelope(json!({
            "op":"accept","offerId":q.offer_id,"input":input,"context":context
        }))
        .ok_or(Error::Invalid)?;
        if let Some(decide) = approve {
            if !decide(&Review {
                provider: &peer.origin,
                offer: &q,
                input,
                context: &context,
            }) {
                return Err(Error::ApprovalRequired);
            }
        }
        self.claim(peer, &q)?;
        let output = transport::exchange(&self.client, peer, Some(body))
            .and_then(|doc| wire::reply(doc, &mid))
            .and_then(|data| wire::result(data, &q))
            .ok_or_else(|| Error::Uncertain {
                provider: peer.origin.clone(),
                offer_id: q.offer_id.clone(),
                message_id: mid.clone(),
            })?;
        Ok(Receipt {
            provider: peer.origin.clone(),
            message_id: mid,
            offer: q,
            output,
        })
    }
}

#[cfg(test)]
mod tests;
