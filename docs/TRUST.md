# What the evidence establishes

**ACP Continuity v0.2.0-draft.1 · wire 0.1 · 16 December 2026.** The [release](https://github.com/tifoden/acp-continuity/releases/tag/v0.2.0-draft.1) records twelve successful home and provider combinations on loopback. The same project maintains all six clients and both providers. **The release contains no independently operated pairing, external audit or production deployment evidence.**

## Who maintains the evidence

[@tifoden](https://github.com/tifoden) maintains the proposal, SDKs, test harnesses, sample providers, published reports and developer site. The project controls which fixtures count as passing. The [governance process](../GOVERNANCE.md) describes how independent organizations can review changes. Participation, package availability and passing CI confer no standards status or vendor endorsement.

Use [commit bed847aed531075f6585fc8829ae93f7740cbb37](https://github.com/tifoden/acp-continuity/tree/bed847aed531075f6585fc8829ae93f7740cbb37) and its [English specification](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/spec/PROTOCOL.md) for this release. The live site follows the development branch. Later fixes there can be absent from installed packages. The [earlier verification record](VERIFICATION.md) covers kit 0.1.1.

## What ran

Each linked home report records 144 passing assertions across ten simulated scenarios. These cover discovery, disclosure limits, selection, write approval and stopping after an uncertain result. The home harness uses disposable HTTP endpoints. Its simulated write creates no resource.

| Home report | Runtime | Provider supplied by this SDK |
| --- | --- | --- |
| [Python](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/spec/evidence/python.json) | Python 3.11+ | Reads and explicitly granted writes |
| [TypeScript](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/spec/evidence/typescript.json) | Node.js 22+ | Reads only |
| [Go](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/sdk/go/evidence.json) | Go 1.23+ | None |
| [Rust](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/sdk/rust/evidence.json) | Stable Rust, blocking client | None |
| [Java](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/sdk/java/evidence.json) | JDK 17+ | None |
| [Swift](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/sdk/swift/evidence.json) | Swift tools 5.9+, tested on macOS | None |

The [matrix](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/spec/evidence/six-clients.json) uses a single free, read-only skill, `org.example.lookup.v1`, with empty context. The [runner](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/spec/matrix.py) checks an exact Unicode echo for `en` and the home's `no-route` result for `en-US`. The latter can occur locally. The field `localeRefusal` alone cannot establish that the provider sent a decline.

The runner also probes each provider with two synthetic principals. The [15-exchange report](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/spec/evidence/provider.json) records Python. The matrix records the TypeScript probe at suite level only. The runner stops on failure, so a successful matrix omits prior attempts and failure rates. Inspect the successful [core and adapter run](https://github.com/tifoden/acp-continuity/actions/runs/49809446357), [additional home SDK run](https://github.com/tifoden/acp-continuity/actions/runs/49809446239) and [site run](https://github.com/tifoden/acp-continuity/actions/runs/49809446240) for this commit. CI logs can expire.

## Verify the downloads before installing

The [release checksum file](https://github.com/tifoden/acp-continuity/releases/download/v0.2.0-draft.1/SHA256SUMS) covers six assets. Run this with Python 3.11+ and curl. It downloads the bytes in memory, checks the manifest against the recorded digest, checks all six assets and compares the two package archives to their registry copies. It installs nothing.

```sh
python3 - <<'PY'
import hashlib, json, subprocess

base = "https://github.com/tifoden/acp-continuity/releases/download/v0.2.0-draft.1/"
def get(url):
    return subprocess.check_output([
        "curl", "-fsSL", "--proto", "=https", "--max-time", "60", url
    ])

def verify(data, digest, name):
    if hashlib.sha256(data).hexdigest() != digest:
        raise SystemExit("Digest mismatch for " + name)
    print("Verified", name)

manifest = get(base + "SHA256SUMS")
verify(manifest, "37a8af3bf932e4b22882968b56a638b12a8d7c348faacf97970ad22be74b1e5c", "SHA256SUMS")
hashes = {}
for line in manifest.decode("ascii").splitlines():
    digest, name = line.split("  ")
    verify(get(base + name), digest, name)
    hashes[name] = digest

pypi = json.loads(get("https://pypi.org/pypi/acp-continuity/0.2.0a1/json"))
wheel = "acp_continuity-0.2.0a1-py3-none-any.whl"
url = next(x["url"] for x in pypi["urls"] if x["filename"] == wheel)
verify(get(url), hashes[wheel], "PyPI wheel")
npm = json.loads(get("https://registry.npmjs.org/acp-continuity-client/0.2.0-draft.1"))
verify(get(npm["dist"]["tarball"]), hashes["acp-continuity-client-0.2.0-draft.1.tgz"], "npm archive")
PY
```

A matching digest establishes byte equality. Obtain a trusted revision or digest through a separate channel before relying on this record. A compromised publisher could replace files and checksums together. [PyPI provenance](https://pypi.org/project/acp-continuity/0.2.0a1/#files) identifies the publishing workflow. That [workflow](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/.github/workflows/publish.yml) checks existing release archives. It does not rebuild them from source. This record makes no reproducible-build claim. Pin the reviewed source revision for source-based dependencies and retain your dependency locks.

## Read the site conservatively

The [workbench](https://tifoden.github.io/acp-continuity/interop/) checks individual message shapes and compares imported assertions to a project baseline. It cannot authenticate a report, observe a real exchange or verify consent. A `custom` driver can be another invocation of a project SDK. The [registry snapshot](https://github.com/tifoden/acp-continuity/blob/bed847aed531075f6585fc8829ae93f7740cbb37/registry/catalog.json) contains three simulated providers. Domain proof for a future listing establishes publication at review time. It grants no access and cannot enforce retention terms.

The selected provider receives the complete explicit input. Candidates can observe authenticated proposal metadata. Test account isolation, consent, downstream permissions, deletion, retries across infrastructure and recovery before handling real data. An uncertain outcome requires reconciliation. The fixtures cannot establish answer quality, equivalent access to a vendor's native product or exactly-once effects across failures. See the [deployment boundaries](DEPLOYMENT.md).

## Specification-only trials

The [December 17 experiment](../experiments/spec-only/README.md) records two AI-authored homes and one AI-authored provider in addition to the published SDKs. One home was corrected after integration. The other was frozen from a revised document packet before testing. The authors used separate conversation contexts with an instruction-level file boundary. They shared a project operator and host. Review the [first failed controls](../experiments/spec-only/first-extended.json) alongside the [retest](../spec/evidence/spec-only.json). These observations are separate from package release evidence and from the open independent pilot.

## Reproduce independently and disclose failures

1. Follow the [pilot](PILOT.md) on an isolated system with disposable credentials. Record the full revision, runtime, command, operator affiliations, shared code and exact skill. Repeating a reference run checks reproducibility. Wrapping an SDK tests integration with that SDK.
2. Replace one role with a separately implemented client or provider. A harness pass covers that role. For a direct independent pairing, have unrelated operators connect their own implementations and compare both observations, including where refusal occurred and how many handlers ran.
3. Preserve the first failure, exit status, skipped cases and sanitized report digest alongside each retest. A one-account provider run can exit successfully with 14 exchanges. Mark principal isolation untested. Mark every case after an early abort unobserved. Keep unsupported features and setup failures distinct from protocol mismatches.
4. Use the [public interoperability form](https://github.com/tifoden/acp-continuity/issues/new?template=interop.yml) for reproducible successes and ordinary failures. Include the expected behavior, first divergence and revision of any fix. Link the rerun to the original report. Remove credentials, private origins and personal data. Route suspected vulnerabilities through [private disclosure](../SECURITY.md) and coordinate publication with affected parties.
