//! Adapter for the local, synthetic home conformance suite only.
use acp_continuity::{Error, Options, Peer, Policy, Review, Router};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Task {
    version: Option<String>,
    peers: Vec<Peer>,
    policy: Policy,
    skill: String,
    input: Value,
    memory: Value,
    approval: String,
}

fn main() -> Result<(), Error> {
    let t: Task = serde_json::from_reader(std::io::stdin().lock()).map_err(|_| Error::Invalid)?;
    if t.version.as_deref().is_some_and(|v| v != "0.1") {
        return Err(Error::Invalid);
    }
    let home = Router::new(
        t.peers,
        Options {
            allow_loopback: true,
            ..Options::default()
        },
    )?;
    let mut reviews = vec![];
    let mut decide = |v: &Review<'_>| {
        reviews.push(json!(v));
        t.approval == "allow"
    };
    let r = home.delegate(
        &t.skill,
        &t.input,
        &t.memory,
        &t.policy,
        if t.approval == "omit" {
            None
        } else {
            Some(&mut decide)
        },
    );
    let report = match r {
        Ok(r) => json!({"status":"ok","provider":r.provider,"offerId":r.offer.offer_id,
            "messageId":r.message_id,"output":r.output,"reviews":reviews}),
        Err(Error::NoRoute) => json!({"status":"no-route","reviews":reviews}),
        Err(Error::ApprovalRequired) => json!({"status":"approval-required","reviews":reviews}),
        Err(Error::Uncertain {
            provider,
            offer_id,
            message_id,
        }) => json!({"status":"uncertain",
             "provider":provider,"offerId":offer_id,"messageId":message_id,"reviews":reviews}),
        Err(e) => return Err(e),
    };
    println!("{report}");
    Ok(())
}
