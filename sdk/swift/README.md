# ACP Continuity for Swift

The `ACPContinuity` Swift package implements the home role of [wire draft 0.1](../../spec/PROTOCOL.md). It uses Foundation, URLSession and Swift concurrency without third-party runtime dependencies. The manifest requires Swift tools 5.9+ and targets macOS 13+ and iOS 16+. The recorded tests ran on macOS with Apple Swift 6.4.2. Other platforms have not been verified.

## Add to a Swift package

For a local checkout use `.package(path: "../acp-continuity/sdk/swift")` in the consuming project's package dependencies, adjusting the relative path. Add `.product(name: "ACPContinuity", package: "swift")` to your target. The repository root also provides a library-only manifest for URL-based integration. In that case the package identity follows the repository name, `acp-continuity`.

## Call a specialist

Configure a canonical HTTPS origin such as `https://catalog.example` and a distinct provider-issued account token. Use the repository's test skill only with a fixture service. For a real provider, use its agreed [skill contract](../../docs/CONTRACTS.md).

```swift
import ACPContinuity

func lookup(origin: String, token: String, question: String) async throws -> String {
    let id = "org.example.lookup.v1"
    let peer = try Peer(origin: origin, token: token, skills: [id])
    let home = try Router(peers: [peer])
    let result = try await home.delegate(skill: id, input: ["query": .string(question)])
    guard result.output.count == 1, let value = result.output["value"]?.text else {
        throw ACPError.invalid
    }
    return value
}
```

Reuse a router per authenticated user. Give it 1–64 peers in tie-break order, with different origins and tokens. Each peer has explicit skill and context key allowlists. For public discovery, `await home.discover()` returns allowed skill IDs in peer order, with empty lists for unavailable cards. Delegation always negotiates against fresh cards. The proposal exposes the skill, language, effect, budgets and timing to eligible candidates. The task input goes only to the selected provider.

Default policy requests an English read, zero price, zero retention, an ETA of at most 30 seconds and no memory keys. The router minimizes the number of requested keys, price in millionths of a US dollar, retention seconds, ETA in milliseconds and configured order. A candidate requiring any key outside memory, the peer allowlist or the task allowlist is skipped.

## Review an exact action

Use both `Peer.contextKeys` at construction and `Policy.allowedContext` to authorize the field. Each permission covers its entire nested value. Keep unrelated data outside the input, since the winner receives the **complete input object**. This example assumes a write-capable provider with a matching skill and a trusted UI callback.

```swift
import ACPContinuity

func save(origin: String, token: String, title: String,
          confirm: @escaping @Sendable (Review) async -> Bool) async throws -> Delegation {
    let id = "org.example.notes.save.v1"
    let peer = try Peer(origin: origin, token: token, skills: [id], contextKeys: ["listName"])
    let home = try Router(peers: [peer])
    return try await home.delegate(
        skill: id, input: ["title": .string(title)], memory: ["listName": "Weekend"],
        policy: Policy(effect: .write, allowedContext: ["listName"]),
        approve: confirm
    )
}
```

Present the review's provider, exact offer, input and context to the user. Return true only after explicit approval. Write requests require this callback. It can gate sensitive reads too. The router freezes the acceptance bytes before approval and checks expiry again afterwards.

## Handle results and errors

On success `Delegation` contains the verified offer, receipt and untrusted output. Validate the output against your domain contract. Use `JSON.text`, `fields`, `items` and `integer` for typed projections. A value can also be a boolean, floating-point number or null. Bodies are bounded to 1 MiB, depth 64 and the interoperable number range ±9,007,199,254,740,991. The Swift value type uses binary64 numbers. Encode high-precision decimals as strings in the skill contract. Swift treats canonically equivalent dictionary keys as duplicates.

Catch `ACPError.uncertain(let receipt)` if the acceptance might have been delivered. Preserve `receipt.provider`, `receipt.offerId` and `receipt.messageId`. Reconcile with the provider before any fresh action. Never retry or switch providers automatically. The cases `noRoute`, `approvalRequired`, `invalid`, `expired`, `replay` and `capacity` stop before acceptance. Task cancellation before dispatch may raise `CancellationError`. Cancellation cannot roll back remote work.

## Build and verify

From the repository root run the following commands. The home harness uses Python 3.11+ and disposable local credentials. The executable is a test adapter. Its simulated approval is only for the isolated harness.

```sh
swift build --package-path sdk/swift
swift test --package-path sdk/swift
python3 -B spec/home/check.py --json -- sdk/swift/.build/debug/acp-home-driver
```

The [sanitized report](evidence.json) records 144 passing assertions across 10 scenarios. For the cross-language matrix, build the [Node package](../typescript/README.md) and run `uv run --no-project --with jsonschema==4.25.1 python -B spec/matrix.py --homes swift`.

## Deployment limits

Use a lowercase DNS name, canonical IPv4 address or `[::1]` with no path, default port or trailing slash. For local tests only, `Router(peers: peers, allowLoopback: true)` permits literal HTTP loopback origins. The ephemeral transport rejects redirects and does not use cookie, credential or URL caches. The default timeout is 30 seconds per HTTP request. The router keeps up to 4,096 consumed offers for 120 seconds in memory. Disable infrastructure retries. Applications control account linking, secure token storage and aggregate budgets. Providers enforce permissions, one-shot execution and retention. This package does not host providers, stream tasks or settle payments.
