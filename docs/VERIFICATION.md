# Verification record · kit 0.1.1 · wire 0.1

For the 0.2.0 preview, see the [six-client matrix](../spec/evidence/six-clients.json) and [independent pilot guide](../docs/PILOT.md). The following record covers the previous kit.

Local run on macOS arm64, 2026-12-16. The tests used ephemeral HTTP origins, local subprocesses, synthetic data and disposable credentials. All examples use deterministic handlers. No external agent service, real payment, model account or personal history was accessed.

| Check | Result | Reproduce |
| --- | --- | --- |
| Python core, answer contract and lab | 24 passed on CPython 3.11.14 and 3.15.2 | `PYTHONPATH=src python3 -B -m unittest discover -s tests` |
| TypeScript client and read-only provider | 19 passed on Node 24.2.0 with TypeScript 5.9.3 | `make typescript` |
| TypeScript to Python | Successful discovery, decline, privacy refusal and one authorized execution. Also passed with the installed npm archive and wheel. | [Interop runner](../sdk/typescript/test/interop.py) |
| JSON Schema 2020-12 | 7 golden documents and 42 rejection vectors passed. The independent provider probe verified 15 HTTP exchanges including account isolation. | [Probe instructions](../spec/README.md) |
| OpenAPI 3.1.1 | Validated with openapi-spec-validator 0.8.5 | `make interop` |
| Official A2A Python SDK 1.4.1 | Four HTTP exchanges including strict protobuf decoding and integral floats | [A2A integration](../integrations/a2a/README.md) |
| Official MCP Python SDK 2.3.0 | Three tests passed, covering read-only enforcement and round trips in both wire modes | [MCP integration](MCP.md) |
| Independent MCP Python SDK 1.30.0 host | 2025-11-25 → ACP → 2026-07-28, returned Greenway Park | [Legacy host](../integrations/mcp/legacy_host.py) |
| ASGI | Single Uvicorn 0.58.0 worker, successful delegation and 14 probe exchanges on a one-account fixture. The two-account check ran separately above. | [Provider setup](DEPLOYMENT.md) |
| User interface | Local Chrome, 1,280 and 390 pixel widths. Verified the four combinations of district permission and fast search, plus the payload display. | `make lab` |
| Source typing | mypy 2.4.1 with Python 3.11 target, eight SDK modules passed | `uvx mypy --python-version 3.11 src/acp_continuity` |

## Additional adoption checks

| Exercise | Result | Evidence |
| --- | --- | --- |
| Python and TypeScript in both roles | Four combinations passed a Unicode lookup and refused an unsupported locale. Both providers passed the two-account HTTP probe. | [Matrix](../spec/evidence/matrix.json) |
| Home behavior | 144 checks in ten simulated scenarios per SDK, covering disclosure, write approval and ambiguous results. | [Python](../spec/evidence/python.json) · [TypeScript](../spec/evidence/typescript.json) |
| MCP host and legacy HTTP service | Three MCP gateway tests plus the pilot passed. The three backend call counts were 0, 1, 0. | [Pilot](../integrations/http/pilot.py) |
| Prior kit compatibility | Both original clients contacted the new TypeScript provider. Both new clients contacted the original Python provider. Each pairing passed lookup and locale refusal. The original wire JSON Schema was byte-identical. | Separate local check using the archived 0.1 kit. |

Run `make matrix` to repeat the cross-language and home checks. Run `make pilot` for the gateway and native HTTP pilot. The reports are sanitized examples from this project, without any claim of independent certification.

From the checkout root, `make check` runs the Python, interoperability and TypeScript suites. The full suite uses [uv](https://docs.astral.sh/uv/), Python 3.11+, Node 22+, npm and Make. Dependency retrieval requires internet access on first use. Browser, standalone ASGI and packaging checks were performed separately.

The concurrency test attempts the same offer 64 times with 16 workers. It observed a single handler invocation in one process. The missing-result test checks that a second eligible provider is never called after an ambiguous first execution. The consent test mutates the callback's copy and verifies that the original approved bytes reach the handler. These tests cover the reference implementation. They do not establish cross-organization adoption, production readiness, performance at scale, distributed transaction safety, privacy compliance or quality equivalence with a native product.
