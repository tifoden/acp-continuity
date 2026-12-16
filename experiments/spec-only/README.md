# Can someone implement the draft from the specification alone?

**17 December 2026, Korea · wire 0.1 · project-run experiment**

Two AI agents in separate sessions built a Ruby home and a Go provider. Their first programs exchanged messages. The original kit passed, but two extra checks failed. We published those failures, clarified the rules and gave a third fresh agent just the [revised specification packet](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip). Its standalone Python home passed both checks on the first run.

This is evidence about implementability within one project. All three authors were AI sessions with the same operator, model family and machine. Each had a fresh context, a dedicated directory and instructions limiting access to the provided files and language standard library. Those were process controls. No OS sandbox, independent witness or third-party operator attested to isolation. The test coordinator had access to the full project. No vendor participated.

## Start your own trial

1. Give a new implementer only the [offline ZIP](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip) and [digest](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256). Record the packet hash and role. No SDK, test runner or solution is included.
2. Use synthetic data and disposable principals. Freeze the implementation, assumptions and source digest **before** revealing executable tests, comparison code or results. Record the first run unchanged.
3. After the freeze, use the [provider probe](../../spec/README.md) or [home tests](../../spec/home/README.md). Then exercise the additional checks below. Publish only sanitized outcomes with the operator's consent. The [pilot](../../docs/PILOT.md) explains how to connect separately maintained implementations.

For the extra home checks, use Python 3.11+ with `jsonschema==4.25.1`. Replace the command after `--check-home` with your trusted local adapter. The runner starts real HTTP listeners on literal loopback addresses. The adapter runs with your local privileges. Omit `--answer` for a lookup-only adapter.

```sh
python3 -B experiments/spec-only/run.py --answer --check-home ruby experiments/spec-only/home/home.rb
```

## What was supplied

The first two agents received identical copies of 14 files taken from [the original public revision](https://github.com/tifoden/acp-continuity/tree/bcf7481ee2fa5273f513e8d967d8c919357d64ca/spec). This included the normative text, profile and answer schemas, OpenAPI, seven message examples, and verbatim excerpts defining the lookup fixture, answer contract and local stdio interface. No negative vectors, SDKs, prior conversation, executable probes, test drivers or peer code were supplied. The test coordinator specified the runtime, role, local process entry points, two provider accounts, execution counter and deterministic regional fixture. No credentials from live services were used.

| Stage | Immutable source or record | Observation |
| --- | --- | --- |
| First freeze | [Inputs](inputs.sha256) · [Source before contact](https://github.com/tifoden/acp-continuity/tree/d2dda0d3eaac8af9c06b3cd60c4716b96aba4e36/experiments/spec-only) | The first Ruby and Go programs used only standard libraries. |
| Baseline | [First report](first.json) | 9 pairings passed the lookup and unsupported-locale outcome. Ruby passed 153 assertions in 10 scenarios. Go passed 15 HTTP exchanges with two principals. |
| Extra controls | [Original failures](first-extended.json) · [Failing revision](https://github.com/tifoden/acp-continuity/tree/f02e3574ebf29530f287d935b02ebdf5c9a20b52/experiments/spec-only) | Ruby treated a wrong echo as success. It also accepted two origins with the same credential and allowed one execution. The extended runner exited 1. |
| New author | [Packet hash](repeat-input.sha256) · [Python freeze](https://github.com/tifoden/acp-continuity/tree/21551dc87870bf56e8ab5cb1aeb1c606240c5015/experiments/spec-only/repeat) | The new agent received only the unpacked revised packet, role, runtime and local invocation instructions. The Python program passed 144 assertions and both extra controls without changes. |
| Retest | [Full report](../../spec/evidence/spec-only.json) · [Existing pairings](../../spec/evidence/six-clients.json) | The corrected Ruby home passed 153 assertions. The Go provider was unchanged. All 12 additional pairings and all 12 existing pairings passed. |

The nine extra Ruby assertions check the proposal phase when approval is missing. Stopping before discovery is also permitted. The two counts cover the same ten scenarios. The versioned fixture IDs changed between baseline and retest. The second client uses `python-clean` in the report. `python` denotes the existing Python SDK.

## Where the original test missed problems

- The old home simulation reused a read-only echo ID for a ticket response and mock writes. A strict echo checker would have rejected correct simulation responses. Separate [fixture contracts](../../spec/contracts/fixtures.md) now describe lookup, read routing and write routing. Lookup output must exactly equal the caller's string, including its Unicode representation. A mismatched result retains the origin, offer ID and acceptance message ID as **uncertain**. It cannot trigger a fallback.
- Reject duplicate origins and credentials before discovery. The updated Ruby client and new Python client sent zero requests to the two instrumented endpoints. The six existing SDK constructors already rejected duplicate credentials. Their test adapters now expose consistent refusal and invalid-echo outcomes. Applications using the generic routers still validate their own skill contracts.
- The provider probe now checks a fresh random query, exact terms, HTTP errors, effective expiry, ID reuse and framing. The home simulation rejects reflected IDs, repeated context keys, boolean prices, task envelopes and extra terms. The Python answer wrapper preserves reconciliation IDs when a remote provider returns an invalid skill output.
- During additional testing, Java intermittently missed an offer when a short-lived HTTP/1.0 test connection was reused. The fixture and Python loopback server now explicitly send `Connection: close`. The invalid-offers scenario passed 20 consecutive local runs after that change, half with socket cleanup delayed by 80 ms.

## What crossed the network

The regional trial gives one provider a lower time estimate but requires two memory fields. The other asks only for `regionHint`. With permission withheld, neither executes. When both keys are permitted, the home selects the one-field provider. In each block a standalone home and the Python SDK each run both policies. The nonselected Python endpoint saw four proposals, no acceptance and no exact marker for the question, private memory values or winning token. The Go fixture counted two executions. The output is deterministic and carries no claim of factual quality.

A separate exercise dispatched 16 HTTP acceptances with fresh message IDs against **one** Go offer. There was one successful result and 15 HTTP 404 responses. The counter at the Go consumption point increased once. This is a single-process test. It cannot establish delivery guarantees across crashes, persistent stores or external tools. The pairing matrix checks `no-route` for an unsupported locale. That status alone cannot distinguish local refusal from a remote decline.

## Reproduce

Use a full checkout on macOS or Linux with Python 3.13, uv, Node 22+, npm, Go 1.23+ and Ruby 4.0.6. From the repository root, the following runs the eight combinations available without the additional language drivers.

```sh
python3 -B experiments/spec-only/audit.py
python3 -B spec/bundle.py
(cd build && shasum -a 256 -c ../experiments/spec-only/repeat-input.sha256)
make spec-only
```

For the complete 12 additional pairings, build the Go, Rust, Java and Swift drivers as in [client CI](../../.github/workflows/clients.yml) and run the following commands. The second command covers the 12 existing pairings.

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B experiments/spec-only/run.py --also go java rust swift
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/matrix.py --homes python typescript go rust java swift
```

To reproduce the initial failures, export the failing revision to a disposable directory. The default run omits four optional language drivers. Expect exit 1 with `badLookup` and `duplicateCredential` both reported as `ok`. The historical failure is intentional.

```sh
trial=$(mktemp -d)
git archive f02e3574ebf29530f287d935b02ebdf5c9a20b52 | tar -xf - -C "$trial"
(
  cd "$trial" || exit 2
  npm --prefix sdk/typescript ci --ignore-scripts &&
  npm --prefix sdk/typescript run build &&
  uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B experiments/spec-only/run.py
)
```

The local run used macOS arm64, Ruby 4.0.6, Go 1.27.5, Python 3.13.12 and Node 24.2.0. Hashes identify inputs and sources. They cannot attest to how code was authored. This work does not test a production account, prove deletion, certify an A2A implementation or count as an external pairing.
