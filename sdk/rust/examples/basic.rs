//! Invokes the read-only conformance fixture. Use only a test account.
use acp_continuity::{Error, Options, Peer, Policy, Router};
use serde_json::json;
use std::env;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let id = "org.example.lookup.v1";
    let mut peer = Peer::new(env::var("ACP_ORIGIN")?, env::var("ACP_TOKEN")?);
    peer.skills = Some(vec![id.into()]);
    peer.context_keys = Some(vec![]);
    let home = Router::new(
        vec![peer],
        Options {
            allow_loopback: env::var("ACP_TEST_LOOPBACK").as_deref() == Ok("1"),
            ..Options::default()
        },
    )?;
    let receipt = home.delegate(
        id,
        &json!({"query":"Cedar Park"}),
        &json!({}),
        &Policy::default(),
        None,
    );
    if let Err(Error::Uncertain {
        provider,
        offer_id,
        message_id,
    }) = &receipt
    {
        eprintln!("Reconcile with {provider} using offer {offer_id} and message {message_id}");
    }
    let output = receipt?.output;
    if output != json!({"value":"Cedar Park"}) {
        return Err("unexpected result".into());
    }
    println!("{}", output["value"].as_str().unwrap());
    Ok(())
}
