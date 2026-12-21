# A deployment documentation check across three MCP services

We checked where to configure the Workers compatibility date, how to configure the Azure Functions timeout, and whether the TypeScript MCP SDK documentation covers both client and server integration. The inputs were public. No account tokens, user repositories or model calls were used. This is an ACP project run against independently operated public endpoints. It does not establish adoption of the ACP wire profile.

## Router 0.5.0

The [developer check](developer-report.json) ran two public reads concurrently. The host.json reference contained functionTimeout and the C# examples included HttpTrigger. The batch took 938 ms after connection setup. The policy allowed only the two reviewed arguments. Requests with an extra private path suffix were refused and only two dispatch events were recorded. The markers check the presence of text, not code correctness.

```sh
npm ci --ignore-scripts
node router.mjs demo --developer --config dev.json
node developer-check.mjs dev.json
npm test
```

The [session test](recovery.test.mjs) reviewed ten synthetic upstreams before taking one offline. Nine tools were usable at startup. The pinned tenth returned in the same session with a catalog notification. The other nine received no additional initialization or duplicate call. Adding and removing a deny term changed the next call without restarting the host. The same test ran with the installed tarball.

The [policy tests](policy.test.mjs) gave the internal stage a synthetic private repository identifier and the external stage only two exact structured values. Attempts to use another repository or call the destination directly were denied. The history test checked separate transport, evidence and user signals. One rating across two samples stayed neutral under a 75 percent coverage requirement.

The [signed check](verified-check.mjs) persisted a receipt from a local Python provider, closed the MCP process, opened a new process, verified the receipt again and rejected access after a configuration change. This is a completed-receipt restart test. It does not prove recovery after every possible crash. No independent audit, production team deployment or long-term retention result is claimed.

## Router 0.4.0

We installed the release archive into a temporary Node project and checked an MCP integration handoff. The public phase used disposable grants and three concurrent lookups. It checked a CORS response header and documentation domain, client and server entries in the TypeScript SDK index, and Origin header references on the protocol site. Startup took 3610 ms. The parallel batch took 2716 ms. All three returned the expected text. This single observation cannot establish speed or answer quality.

The next step ran only after all three checks passed. The Node host forwarded their three skill IDs, approved labels and two scoped resource references through the installed signed MCP command. A local Python provider retrieved and checked a 196-byte PNG and a 2247-byte MP4, returned a structured manifest and received a verified acknowledgement. The files were synthetic format fixtures. This verifies transport and integrity, not media comprehension. No public search response body was forwarded. A changed digest, different issuer key, unexpected field, extra prose and modified configuration were rejected in separate checks.

The four public endpoints implement MCP. The signed provider ran locally. Neither result constitutes an independent organization's adoption. Run the public portion with `acp-router pilot --public`. To include the signed media phase, from the repository root with FFmpeg, Node 24 and uv installed, run the following. This contacts the same public servers and uses loopback for the file and signature checks.

```sh
export ACP_MEDIA_TEST="$(mktemp -d)"
ffmpeg -loglevel error -f lavfi -i color=c=gray:s=80x80 -frames:v 1 "$ACP_MEDIA_TEST/still.png"
ffmpeg -loglevel error -loop 1 -i "$ACP_MEDIA_TEST/still.png" -t 1 -pix_fmt yuv420p "$ACP_MEDIA_TEST/clip.mp4"
make signed-check
unset ACP_MEDIA_TEST
```

## Router 0.3.0

We ran the same local latency script on [0.2.0](latency-before.json) and [0.3.0](latency-after.json). Each mode uses 20 calls after startup. The two tools wait 40 ms and 1 ms per operation.

| Median per call | Before | After |
| --- | ---: | ---: |
| Direct, one slow tool | 41.65 ms | 41.87 ms |
| Strict, one slow tool | 84.31 ms | 84.93 ms |
| Cached, one slow tool | 42.36 ms | 42.52 ms |
| Strict, two tools ranked by latency | 43.78 ms | 2.82 ms |

Ranking now precedes tool refresh. Both ranked runs sent all 20 calls to the fast tool. Its signature was still checked 20 times. The slow tool received zero refreshes in the new run, down from 20. With an unhealthy first choice, checking the next candidate sequentially can take longer. The improvement applies to this particular workload. It says nothing about model generation speed or savings on real invoices.

We also used the installed demo to create grants for four public endpoints. The [three live reads](skills-report.json) matched the preview and contained the expected header, SDK keyword and documentation domain. Repeat from this directory after installing dependencies.

```sh
node router.mjs demo --skills --config public.json
node skills-check.mjs public.json
node latency.mjs
```

The identifier regression cases cover five synthetic patterns with six suffixes each. The structured transfer fixture checks that a disallowed value stops the second tool call and an allowed pair arrives without a private field. Both are local tests. They do not establish that arbitrary confidential prose will be recognized.

## Router 0.2.0 with mapped reads

The [packaged run](mapped-report.json) used the same public inputs and three rotating rounds. The host sent one string named `query` to each domain-specific skill, including the repository tool that takes `repoName`. The three sources answer different questions. They were not treated as interchangeable.

| Warm batch | Evidence checks | Batch times in ms | Median in ms |
| --- | ---: | --- | ---: |
| Single connector | 3/9 | 4218, 1595, 1694 | 1694 |
| Three direct clients | 9/9 | 1777, 2240, 1632 | 1777 |
| Router with strict checks | 9/9 | 1853, 2463, 1440 | 1853 |

Router startup took 1792 ms. The median difference was 76 ms. All routed and direct responses included the reference sections, with the Workers page third in each search. These runs do not measure billing, generated answer quality or external adoption. Repeat with `node bench.mjs --mapped` or pass the installed router.mjs path as another argument.

### Same question, different destinations

In a separate [live check](shared-read.json) using the package downloaded from npm, two public search tools shared one skill for a general CORS question. With no prior ratings, the configured first tool handled the query. A synthetic negative rating moved the next call to the other source. An explicit pin then returned the third call to the first source. Each result included the expected documentation domain and response header name. This verifies policy behavior. The synthetic rating says nothing about the relative quality of either service.

Run `node shared-read.mjs` after installing dependencies, or pass an installed router.mjs path. The probe uses temporary grants and history, sends only the fixed public question and removes its files on exit.

### Tool catalog overhead

In a separate [local fixture](latency.json), two interchangeable tools waited 40 ms and 1 ms per request. Twenty warm calls per mode produced these medians.

| Mode | Median in ms | Catalog requests during calls | Calls to slow / fast |
| --- | ---: | ---: | ---: |
| Direct to slow tool | 42.60 | 0 | 20 / 0 |
| Strict with slow tool | 85.81 | 20 | 20 / 0 |
| Ten-second cache with slow tool | 43.11 | 0 | 20 / 0 |
| Strict with latency preference | 45.35 | 40 | 0 / 20 |

Strict selection waited for both catalog checks in parallel. Reusing a list can miss unannounced changes until expiry. The default remains strict. Run `node latency.mjs` to repeat. The mixed ACP and MCP test in `policy.test.mjs` uses a simulated native HTTP transport and a real local stdio process.

## Earlier unmapped results

Three rounds rotated the order of each path. The tools ran concurrently on warm connections. Numbers are wall time for the entire batch. Each check required two case-insensitive matches in returned text. We checked presence of documentation evidence, not factual accuracy of a generated answer.

| Path | Checks met | Batch times (ms) | Median (ms) | Connections configured at the host |
| --- | ---: | --- | ---: | ---: |
| One documentation connector | 3/9 | 4572, 1565, 1899 | 1899 | 1 |
| Three direct MCP clients | 9/9 | 2793, 1636, 1573 | 1636 | 3 |
| Installed Router over MCP stdio | 9/9 | 3811, 1511, 3341 | 3341 | 1 |

The single connector had no matching tools for six checks. Those entries were skipped. A host with three direct connections matched the Router's coverage. Both multi-provider paths made nine upstream tool calls. The Router also refreshed the catalog before each call, with at least nine extra list requests. The Router's initial connection and listing took 1754 ms, outside the table. The host needed one configuration entry, with three upstream definitions still required at the Router.

These measurements do not show a speed or cost advantage. No billing data was available. Remote variation, caching and three rounds limit timing conclusions. Seven of nine paired direct and routed responses had identical text digests. The other two met both checks but differed in text. The first [in-process trial](core-report.json) measured 1781 ms direct and 1721 ms routed at the median. It used the routing core before the final schema guard and excluded the host's stdio transport. Use [the packaged run](report.json) to evaluate deployment.

## Repeat

Run from this directory with Node 22.13+. Review [the exact destinations](example.json) and [queries](bench.mjs) before executing. Expect 21 public tool calls plus discovery. Run once per trial. No credentials required.

```sh
npm ci --ignore-scripts
node bench.mjs > my-report.json
```

Supply the installed router.mjs path as the first argument to measure an unpacked release with its dependencies. The host selects named tools deterministically. This test does not assess model planning, native offer negotiation or provider retention.

## Independent pilot

Try one real read in an isolated account using your own approved server. Record your existing workflow and repeat through a single Router entry. If useful, repeat on your next working day. Please share an aggregate result in [the pilot discussion](https://github.com/tifoden/acp-continuity/discussions/1) with the client version, setup time, task completion, number of calls, whether you chose to use it again and why. Omit configuration, answers, paths and credentials. A failed setup or a decision to stay with direct MCP is useful evidence. No telemetry is collected by the Router.

## Follow-up on the npm release

The first checks could pass on a page mentioning a term incidentally. After inspecting sample responses we added a separate [reference check](reference-check.json) and repeated the same rotation through the public npm package. This is a post-hoc retrieval check. The scoring logic in bench.mjs now emits referenceRank. Zero means absent, and one for the index means both implementation headings are present.

| Evidence sought | Direct, three rounds | Router, three rounds |
| --- | --- | --- |
| Workers compatibility dates reference | rank 3 each | rank 3 each |
| Functions host.json functionTimeout reference | rank 1 each | rank 1 each |
| TypeScript SDK server and client implementation sections | both each time | both each time |

Direct batch times were 1589, 1800 and 1272 ms. Routed times were 1851, 1772 and 1530 ms. Both found the intended evidence in 9 of 9 checks. The Router added 183 ms at the median in this follow-up. The first Workers result was not the target page. A host that considers only the first hit can miss it. Neither run tests an independently operated ACP provider or demonstrates ongoing use.
