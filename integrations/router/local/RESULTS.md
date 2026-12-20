# A deployment documentation check across three MCP services

We checked where to configure the Workers compatibility date, how to configure the Azure Functions timeout, and whether the TypeScript MCP SDK documentation covers both client and server integration. The inputs were public. No account tokens, user repositories or model calls were used. This is an ACP project run against independently operated public endpoints. It does not establish adoption of the ACP wire profile.

## Results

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
