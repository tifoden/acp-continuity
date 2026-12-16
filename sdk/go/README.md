# ACP Continuity for Go

A standard-library home client for the [0.1 direct-message profile](../../spec/PROTOCOL.md). The module is `github.com/tifoden/acp-continuity/sdk/go`. Its package name is `continuity`. The example below imports it as `acp`.

## Build and verify

From `sdk/go`, use Go 1.23 or newer. The recorded run used Go 1.27.5 and Python 3.13 or newer for the independent HTTP harness.

```sh
go test ./...
go vet ./...
go build -o ./home-driver ./cmd/home-driver
python3 -B ../../spec/home/check.py --json -- ./home-driver
```

The [recorded report](evidence.json) contains 144 passing assertions across ten scenarios. The driver uses synthetic loopback providers and simulated approval decisions. Never deploy that driver as a service. To run the race detector where supported, use `go test -race ./...`.

To develop in a different Go module with this checkout, substitute its absolute directory in these commands.

```sh
go mod edit -replace=github.com/tifoden/acp-continuity/sdk/go=/path/to/acp-continuity/sdk/go
go get github.com/tifoden/acp-continuity/sdk/go
```

## Call a provider

This example expects a previously authorized origin and a token issued for that provider. The read-only [fixture contract](../../spec/README.md) echoes its query. Check the domain result in your application before using it.

```go
package example

import (
    "context"
    "fmt"
    "os"

    acp "github.com/tifoden/acp-continuity/sdk/go"
)

func lookup(ctx context.Context) (string, error) {
    const skill = "org.example.lookup.v1"
    peer := acp.Peer{
        Origin: os.Getenv("ACP_ORIGIN"), Token: os.Getenv("ACP_TOKEN"),
        Skills: []string{skill}, ContextKeys: []string{},
    }
    home, err := acp.NewRouter([]acp.Peer{peer}, acp.Options{})
    if err != nil { return "", err }
    result, err := home.Delegate(ctx, acp.Request{
        Skill: skill, Input: acp.Object{"query": "Cedar Park"},
    })
    if err != nil { return "", err }
    if len(result.Output) != 1 || result.Output["value"] != "Cedar Park" {
        return "", fmt.Errorf("unexpected result")
    }
    return result.Output["value"].(string), nil
}
```

[examples/basic/main.go](examples/basic/main.go) is the complete executable. Set `ACP_ORIGIN` and `ACP_TOKEN` in the process environment, then run `go run ./examples/basic`. For a disposable HTTP fixture on literal loopback, also set `ACP_TEST_LOOPBACK=1`. Keep that variable unset in production.

## Make a delegation decision

Reuse a router per authenticated home account. `Discover(ctx)` reads public cards anonymously. `Delegate` checks fresh cards and negotiates with up to 64 configured peers concurrently. Assign every origin its own token. Credentials are never sent to destinations supplied through the card. A nil peer allowlist imposes no additional restriction. A non-nil empty slice denies everything in its category.

A nil request policy defaults to an English read, zero cost, zero retention, 30 seconds of quoted processing time and no memory keys. To allow a specific field, start with `policy := acp.DefaultPolicy()`, set `policy.AllowedContext = []string{"district"}`, then pass `Policy: &policy` and `Memory: acp.Object{"district": "Riverside"}` in the request. The peer must permit that key too. The winner receives only requested keys plus the **entire input**. Use ordinary JSON data. JSON numbers decode as `float64`.

Check `result.Decisions` after success or `acp.ErrNoRoute`. Write requests require a trusted `Approve func(acp.Review) bool` callback. Display the exact provider, offer, input and context to the user. Return true only for their explicit approval. The router freezes the request bytes before invoking the callback. Treat every output as untrusted data.

## Failure boundaries

Use `errors.As` with `*acp.UncertainError` to identify an unconfirmed execution. Preserve its `Provider`, `OfferID` and `MessageID` for reconciliation. A cancellation observed after an accept starts can also be uncertain. Never retry or switch providers automatically. `Options.Timeout` covers each HTTP exchange separately, defaulting to 30 seconds. Redirects, environment proxies and response compression are disabled.

The 4,096-entry replay guard retains accepted IDs for 120 seconds per router in memory. Providers must enforce one-use execution atomically. The module implements only the home role, with no provider, payment, credential renewal, streaming, task recovery, domain validation or verification of remote deletion. Use canonical HTTPS origins outside isolated tests.
