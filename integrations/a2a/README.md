# Try ACP Continuity with the official A2A Python client

This optional check uses the [official A2A Python SDK](https://github.com/a2aproject/a2a-python) as the client and the local ACP Continuity reference implementation as the provider. The client builds the extension messages independently. The ACP router and wire helpers are never called on the client side.

Run from the repository root with [a2a-sdk 1.4.1](https://pypi.org/project/a2a-sdk/1.4.1/) in an isolated environment.

```sh
uv run --no-project --python 3.13 --with a2a-sdk==1.4.1 python -B integrations/a2a/check.py
```

Expected output

```text
PASS  Official A2A client • HTTP+JSON 1.0 • card, decline, offer, result
```

[check.py](check.py) generates a disposable token and starts a loopback service. It performs four real HTTP requests with redirects and environment proxies disabled.

1. `A2ACardResolver` discovers the public card without credentials. The test checks the origin, protocol version, required extension, bearer scheme and advertised skill.
2. `ClientFactory` selects the HTTP+JSON binding with streaming disabled. A proposal with a zero-millisecond budget produces a latency decline.
3. A second proposal allows 30 seconds and receives a free, read-only offer requiring only the district. Neither proposal carries the query or the district value.
4. The client checks terms, accepts the offer with sample input and verifies the correlated result `Old Town Cedar Park`.

The SDK handles HTTP transport and protobuf serialization. The test sends the extension URI through `with_a2a_extensions`, uses per-call headers for authorization and media types, and requires one data part in each reply. HTTP hooks also parse each JSON body with strict `AgentCard`, `SendMessageRequest` or `SendMessageResponse` protobuf types. The test confirms that an integer term represented by protobuf as `0.0` survives negotiation.

## Scope

This exercises the [direct-message profile](../../spec/PROTOCOL.md) over A2A 1.0. An existing A2A application still needs to implement ACP Continuity's proposal, disclosure and acceptance rules. The fixture performs a string operation locally. It neither contacts an external bot nor exercises streaming, task management, alternate bindings, delegated writes or production authentication. For independent provider checks, see the [interoperability kit](../../spec/README.md).
