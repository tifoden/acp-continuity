# Existing-agent integration trials

Four fresh AI coding agent sessions used the public [guide](../site/guides/bridge.md) in separate temporary directories. They could install the pinned package, use CLI help and implement their own upstream. They were instructed to avoid the ACP source, examples, tests and workspace. No shared agent transcript was provided. These are project-run usability checks, not third-party adoption or a benchmark for human developers.

## Elapsed seconds

| Upstream | Guide revision | First verified read | Separate client | Result |
| --- | --- | ---: | ---: | --- |
| MCP stdio | [632f88a](https://github.com/tifoden/acp-continuity/blob/632f88a/site/guides/bridge.md) | 22 | 29 | Server import initially failed in the bridge environment |
| A2A HTTP+JSON | [632f88a](https://github.com/tifoden/acp-continuity/blob/632f88a/site/guides/bridge.md) | 124 | 139 | HTTP 200 at 19 seconds. The initial client rejected application/json |
| FastMCP stdio, SDK 1.30.0 | [b24e5d8](https://github.com/tifoden/acp-continuity/blob/b24e5d8/site/guides/bridge.md) | 17 | 23 | Both calls succeeded on the first attempt |
| A2A HTTP+JSON, application/json response | [b24e5d8](https://github.com/tifoden/acp-continuity/blob/b24e5d8/site/guides/bridge.md) | 24 | 24 | Both calls succeeded on the first attempt |

Each session measured Unix time in whole seconds starting before setup and ending after its own checks. Numbers include reading the guide, creating the local server, installation and verification. The host already had Git and uv, with shared dependency caches. The sessions used different servers and inputs. No statistical inference is intended.

The first A2A session counted 14 upstream attempts during manual troubleshooting, including two reader probes. The updated bridge accepts either JSON media type while checking the direct-message shape. The updated MCP instructions keep the server interpreter separate and describe legacy negotiation. Both follow-up sessions observed exactly two upstream calls for two different requests. The MCP check returned only the selected title field. The A2A check used separate synthetic bearer credentials, with only the downstream credential reaching the specialist.

## Reproduce

Use the [guide](../site/guides/bridge.md) and a clean directory. Record the time before installation. Connect an existing isolated tool or direct-message endpoint, run one check, then use a separate client with a different value. Compare upstream invocation counts and credential scope. Never replay an uncertain operation just to measure time.

Run `make bridge-check` in a checkout for automated transport, authorization and disclosure tests using local processes. This includes Streamable HTTP, which was not part of the timed trials. No vendor account is required.
