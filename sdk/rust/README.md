# ACP Continuity for Rust

A blocking Rust home client for the [0.1 direct-message profile](../../spec/PROTOCOL.md). It uses reqwest with rustls, serde, serde_json and UUIDv4 identifiers. Use it on a synchronous worker. Inside an async application, create, use and drop the client outside the async executor.

## Build and verify

Run from `sdk/rust` with a current stable Rust toolchain, Cargo and Python 3.11+. The recorded build used Rust and Cargo 1.100.1. The first Cargo run fetches locked dependencies.

```sh
cargo test --locked
cargo build --locked --bin home-driver
python3 -B ../../spec/home/check.py --json -- "${CARGO_TARGET_DIR:-target}/debug/home-driver"
```

The [recorded report](evidence.json) contains 144 passing assertions across ten scenarios. The driver only exercises disposable loopback services and test approval callbacks. Never deploy that driver as an application.

## Add the local crate

In your application's Cargo.toml, point the dependency at this checkout.

```toml
[dependencies]
acp-continuity = { path = "/path/to/acp-continuity/sdk/rust" }
serde_json = "1"
```

The example assumes an authorized HTTPS provider implementing the [read-only lookup fixture](../../spec/README.md). Supply its canonical origin and per-user bearer credential through your application's secret management.

```rust
use acp_continuity::{Options, Peer, Policy, Router};
use serde_json::json;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let skill = "org.example.lookup.v1";
    let mut peer = Peer::new(std::env::var("ACP_ORIGIN")?, std::env::var("ACP_TOKEN")?);
    peer.skills = Some(vec![skill.into()]);
    peer.context_keys = Some(vec![]);
    let home = Router::new(vec![peer], Options::default())?;
    let receipt = home.delegate(
        skill, &json!({"query": "Cedar Park"}), &json!({}),
        &Policy::default(), None,
    )?;
    if receipt.output != json!({"value": "Cedar Park"}) {
        return Err("unexpected result".into());
    }
    println!("Cedar Park");
    Ok(())
}
```

Run [examples/basic.rs](examples/basic.rs) with `cargo run --locked --example basic`. It also supports the explicit `ACP_TEST_LOOPBACK=1` option for testing against an isolated HTTP fixture on literal loopback. Leave this variable unset in production.

## Choose permissions

Reuse one router per authenticated home account. Each of up to 64 configured peers needs a distinct token and pinned origin. `discover()` fetches public cards anonymously. `delegate` checks fresh cards in parallel, sends the declared limits and ranks offers by field count, cost, retention, estimated processing time and configured order. It combines unavailable, invalid, declined and policy-ineligible offers into a single `Error::NoRoute` when none remain.

`None` on a peer's permission list adds no restriction. `Some(vec![])` grants nothing. The default policy requests an English read, no cost, zero retention, a 30-second quote ceiling and no context fields. To share a district, both `policy.allowed_context` and any peer restriction must permit it. Only required fields from the memory object are sent. Every field in the input object goes to the winner.

For writes set `policy.effect` to `"write"` and pass `Some(&mut decide)` as the last argument. The local callback receives an immutable `&Review` with provider, exact terms, input and context. Return true only after obtaining explicit approval. Payload bytes are frozen before the callback. Recheck the domain shape and provenance of results before taking any further action.

## Failure boundaries

If `Error::Uncertain { provider, offer_id, message_id }` is returned, execution may have happened. Reconcile these identifiers with the provider before a new attempt. The router does not retry, follow redirects, use environment proxies or switch providers after accepting. Its timeout defaults to 30 seconds per HTTP exchange.

The in-memory replay guard holds up to 4,096 accepted offer IDs for 120 seconds per router. Providers must enforce one-use execution independently. The crate implements the home role only. Account linking, payment, streaming, task recovery, domain validation and verification of provider retention remain outside its scope.
