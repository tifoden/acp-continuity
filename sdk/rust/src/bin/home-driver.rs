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
    let home = match Router::new(
        t.peers,
        Options {
            allow_loopback: true,
            ..Options::default()
        },
    ) {
        Ok(home) => home,
        Err(Error::Invalid) => {
            println!("{}", json!({"status":"no-route","reviews":[]}));
            return Ok(());
        }
        Err(e) => return Err(e),
    };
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
        Ok(r) => {
            let mut report = json!({"provider":r.provider,"offerId":r.offer.offer_id,
                "messageId":r.message_id,"reviews":reviews});
            if t.skill == "org.example.lookup.v1"
                && (!t.input["query"].is_string() || r.output != json!({"value":t.input["query"]}))
            {
                report["status"] = json!("uncertain");
            } else {
                report["status"] = json!("ok");
                report["output"] = r.output;
            }
            report
        }
        Err(Error::NoRoute | Error::Expired) => json!({"status":"no-route","reviews":reviews}),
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
