# Which extension header reaches the ADK HTTP client?

A proposal under [ACP Continuity 0.1](../../spec/PROTOCOL.md#3-http-and-message-encoding) needs the same single extension URI in the HTTP header and message body. This local experiment checks how a custom Google ADK `RemoteA2aAgent` interceptor can set those two values. A2A itself permits [several active extensions](https://a2a-protocol.org/latest/topics/extensions/).

## Reproduce

From the repository root, run the [probe](check.py) with [uv](https://docs.astral.sh/uv/). It declares its own direct dependencies. The first run may need network access to install Python and packages. Add `--offline` after `run` once they are cached.

```sh
uv run --python 3.13 integrations/adk/check.py
```

Tested with CPython 3.13.12, `google-adk==2.16.1`, `a2a-sdk[http-server]==1.4.1` and `httpx==0.29.0`. The experiment uses a static [card](../../spec/fixtures/card.json), a synthetic [proposal](../../spec/fixtures/propose.json) and an in-memory HTTPX transport that returns a correlated [decline](../../spec/fixtures/decline.json). It opens no network connection, uses no credential and calls no model. A Python audit hook rejects connection attempts and DNS lookups during the runs.

## Observations

Each row uses a fresh configuration, agent, HTTP client and session. The custom interceptor sets `message.extensions` and puts the same URI into one of two locations on `parameters.client_call_context`. The columns count extension URIs in the final `state["http_kwargs"]["headers"]` entry, the prepared request's `A2A-Extensions` header and the serialized message.

| `use_legacy` | Custom header location | State | HTTP | Message |
| --- | --- | ---: | ---: | ---: |
| True | `state["http_kwargs"]["headers"]` | 1 | 0 | 1 |
| True | `service_parameters` | 0 | 1 | 1 |
| False | `state["http_kwargs"]["headers"]` | 2 | 0 | 1 |
| False | `service_parameters` | 1 | 1 | 1 |

The two `service_parameters` runs produced exactly the requested URI in both places on the prepared request. In the third row, two URIs were present in memory and neither reached the HTTP header. The probe checks the exact values, payload, destination, absence of credentials and request count. A pass means these observations were reproduced, including the two missing headers.

## Why the distinction matters

In ADK 2.16.1, [the nonlegacy path](https://github.com/google/adk-python/blob/v2.16.1/src/google/adk/a2a/agent/_remote_a2a_agent.py#L847-L852) appends an [interceptor](https://github.com/google/adk-python/blob/v2.16.1/src/google/adk/a2a/agent/interceptors/new_integration_extension.py#L41-L49) that adds an ADK extension URI to state. The [A2A 1.4.1 HTTP helper](https://github.com/a2aproject/a2a-python/blob/v1.4.1/src/a2a/client/transports/http_helpers.py#L50-L57) obtains request headers from `service_parameters`. Check the prepared request when adapting this pair of versions. Preserve unrelated service parameters in a real client.

This experiment covers one nonstreaming HTTP+JSON request per configuration. It omits authentication, live discovery, offer acceptance and actual server enforcement. The mock responds even to a missing header. These results provide no evidence of an ADK integration being adopted or of a complete profile implementation. For authenticated loopback traffic using the A2A client directly, see the [A2A example](../a2a/README.md).

## Check receipt over a local HTTP socket

The [loopback experiment](loopback.py) starts a receiver on an ephemeral port at `127.0.0.1`. It records both `A2A-Extensions` and `X-A2A-Extensions` on the receiving side, including repeated and comma-separated values. The receiver returns a synthetic decline. Each run uses a new agent and client, disables environment proxies and omits credentials.

```sh
uv run --python 3.13 integrations/adk/loopback.py --repeat 3
```

With the dependency pins above, both values of `use_legacy` produced this same table. Each cell counts URIs per request. The original ten cases used 30 requests. Two additional cases now apply the SDK helper twice. With three repetitions this totals 36 requests. The control supplies a data part without a custom interceptor. The other cases set the message URI explicitly.

| Custom interceptor | Header supplied | A2A-Extensions received | X-A2A-Extensions received | Message URIs |
| --- | --- | ---: | ---: | ---: |
| None | Neither | 0 | 0 | 0 |
| `state["http_kwargs"]["headers"]` | A2A-Extensions | 0 | 0 | 1 |
| `state["http_kwargs"]["headers"]` | X-A2A-Extensions | 0 | 0 | 1 |
| `service_parameters` | A2A-Extensions | 1 | 0 | 1 |
| `service_parameters` | X-A2A-Extensions | 0 | 1 | 1 |

For this HTTP+JSON setup, use the standard `A2A-Extensions` name in `service_parameters` for the 0.1 profile. The prefixed variant is a receiver control. Its arrival demonstrates that the receiver can detect either name. This test does not establish behavior on other bindings, versions, or production services. See the [ADK discussion](https://github.com/google/adk-python/discussions/8724) for the open API question.

The additional control follows [the independent loopback report](https://github.com/google/adk-python/discussions/8724). Calling the SDK service parameter helper twice with the same URI gave one standard header URI, zero prefixed URIs and one message URI in both modes. The contributor tested header delivery. Neither that report nor this control establishes provider adoption.
