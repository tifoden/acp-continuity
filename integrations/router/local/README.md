# ACP Router for existing MCP hosts

Give one MCP host a reviewed subset of tools from several servers. Node.js 22.13+ runs the router. A local upstream still needs its own runtime. No daemon, model key or shared account is required.

## Start

```sh
npm install acp-continuity-router@0.5.0
npx acp-router init
```

Choose trusted server numbers in preference order, then the read tools to expose. Type `save` and add the printed entry to your host's MCP configuration. Restart the host. Disable overlapping direct tools there to avoid duplicate entries, keeping the source definitions available to the router. Use a separate source file if necessary. Install in a stable directory. Run `npx acp-router config` after moving it.

`scan` only reads local settings. It never executes commands, contacts servers or prints arguments, headers or secrets. It checks user configurations for Claude Code, Claude Desktop, Cursor, VS Code, Gemini CLI, Windsurf and Codex. Use `--from PATH` repeatedly for explicit JSON, JSONC or TOML sources. Project files require an explicit path. Supported maps are mcpServers, servers and mcp_servers. Inspect every selected definition first. Selecting a server can run arbitrary code with your permissions.

## Try a public lookup

```sh
npx acp-router demo --mapped --config demo.json
npx acp-router list --config demo.json
```

This connects to the three public documentation endpoints in [example.json](example.json) and saves one read per endpoint. Use public queries only. Copy the printed host entry and ask for the Workers compatibility date setting and the Azure Functions timeout setting. The host chooses the matching tools and combines responses. No account or private document is involved. The demo stores a reference to the installed example file.

## Review routes locally

```sh
npx acp-router manage --config demo.json
```

Open the private loopback link on the same machine within 15 minutes. Review grants, remove unneeded tools, map compatible reads and set limits. Policy-only edits apply on the next request. Changed bindings or history settings block the old session until restart. To disconnect completely, stop the host and remove the entry and file.

Map only interchangeable reads. For example, add these properties to a generated grant for a documentation search tool that takes a single string called `q`. Map another equivalent search using its own argument name. The host sends `{"query":"..."}` and receives text. An optional `map.field` selects one string from structured content. The demo keeps unrelated documentation domains separate.

```json
{
  "map": {"skill":"org.example.docs.v1","argument":"q"},
  "terms": {"priceMicros":100,"etaMs":500,"retentionSeconds":0}
}
```

Only enter independently reviewed terms. Unknown values should stay blank. Add the following optional top-level properties beside `grants` to compare a trusted native provider with mapped MCP reads. Replace the example origin and supply the named environment variable to the host. Each provider needs its own credential.

```json
{
  "native": [{"provider":"guide","url":"https://guide.example","secret":"GUIDE_TOKEN","skill":"org.example.docs.v1","argument":"query"}],
  "policy": {
    "maxPriceMicros":100,"maxRetentionSeconds":0,"maxEtaMs":3000,
    "history":true,"blockContactInfo":true,
    "weights":{"cost":0.2,"quality":0.5,"latency":0.15,"reliability":0.15}
  }
}
```

Caps exclude unknown terms. Native candidates exchange discovery and proposal metadata before selection. Only the winner receives the query. If all matching native proposals fail, the mixed route stops. Set `requireOffer` to true to exclude static routes, or set `pins` to a skill-to-provider map to restrict candidates before negotiation. Without weights, native offers take precedence and MCP grants follow owner order. The proposal window defaults to 3000 ms (`quoteMs`, maximum 15000). Static terms and provider promises do not prove billing or deletion. Contact filtering only catches some phone and email patterns.

History is off by default. Enabling it creates a private SQLite file alongside the configuration. It records route identifiers, timing, field count, stated price, outcome and optional feedback without query or response bodies. Inspect with `acp-router history` and rate with `acp-router rate EVENT_ID up` or `down` using the same `--config`. Quality and reliability start neutral. Past dispatch times replace declared latency when available. For trusted stable tools, `cacheMs` can reuse the tool list for up to 30000 ms. A change notification invalidates it early. Unannounced changes may be missed during this window. Leave it at zero for strict checks.

## Deployment and scope

Use `serve --config FILE` over stdio, or import `scan`, `snapshot`, `grant`, `connect` and `open` from core.mjs. The host sees the input schema and description. Identical tool names, descriptions and schemas share one route in selection order. Different contracts stay separate unless explicitly mapped. Each request rechecks the file and, by default, the live tool signature. No automatic retry or silent second provider. Re-run init after changes. Stop the host and remove its entry and grants to disconnect.

The owner approves ongoing reads, not writes. Only connect providers independently restricted to reads. Tool hints and descriptions are untrusted. Missing hints require your review. Do not send private arguments on a shell command line. Responses can contain malicious instructions. Use the separate consent-gated bridge for actions. Direct MCP routes carry no live ACP offer. Credentials are never imported from a browser.

The default grant file is ~/.acp/router.json. Protect it and the original settings. Credentials remain at the source. Standard JSON env, headers, Codex http_headers, env_http_headers, bearer_token_env_var and simple `${env:NAME}` or `${NAME}` substitutions are supported. Secrets are read at startup. Restart after rotation. Browser sessions, custom launchers, SSE-only endpoints and dynamic IDE inputs may need a separate connector. Relative commands run from the source directory. Only use HTTPS or literal loopback HTTP.

## Container

From this directory build the image and keep its private volume. The example uses only public HTTP servers.

```sh
docker build -t acp-router:0.5.0 .
docker volume create acp-config
docker run --rm -v acp-config:/home/node acp-router:0.5.0 demo --config /home/node/router.json
docker run --rm -i --read-only -v acp-config:/home/node:ro acp-router:0.5.0 serve --config /home/node/router.json
```

Use the last command as the host's executable and arguments. For your own HTTP definitions mount a dedicated file read-only at the same path on both runs, replace demo with `init --from /settings.json` and use `-it` during setup. Host-local binaries are unavailable inside the container unless installed there. Never mount a home directory or the Docker socket.

## Inspect a decision before dispatch

```sh
npx acp-router demo --skills --config public.json
npx acp-router doctor --config public.json
npx acp-router explain docs.lookup.v1 --config public.json
```

Use public inputs only. This optional preset contacts the four servers in skills.json. The default demo and `--mapped` keep their previous behavior. The new preset publishes three local read contracts, each with a single query string and a text result.

| Skill | Input and scope |
| --- | --- |
| docs.lookup.v1 | General web platform documentation shared by two cloud documentation collections. Pin a provider for vendor-specific questions or use the domain-specific demo. |
| repository.read.v1 | Public owner/repository identifier. Returns the documentation outline, never repository file contents. |
| web.search.v1 | Public search terms. The adapter supplies a fixed search objective to the [search endpoint](https://exa.ai/docs/get-started/exa-mcp). |

A grant may add a `fixed` object of reviewed string constants to its map for additional required parameters. Never store secrets there. Doctor starts approved connections, reports unreachable grants, unavailable pins and missing credential variables, and exits with status 2 for degraded configurations. It does not check whether a remote token works.

Explain uses a sample query. It may start approved processes, refresh catalogs and negotiate live offers. It neither accepts an offer nor calls an upstream tool. Use session.explain(skill, {query}) in Node to check a particular input locally. Changing terms, inputs or availability can change the next decision. Scores are weighted sums, not probabilities. Lower ranked catalogs are checked only if needed. Failed preflight can move to another candidate. An attempted tool call is never replayed. A previously connected transport that closes can reconnect on a later request. Serve retries missing approved sources with backoff from 2 to 60 seconds. This may relaunch an approved local command. Recovered tools trigger a catalog notification. Changed signatures require fresh review.

## Control disclosure

Add only the settings you need to the policy object. These controls are opt-in.

```json
{
  "blockIdentifiers": true,
  "denyTerms": ["example-codename"],
  "profiles": {
    "docs.lookup.v1": {"minSamples": 5, "priceMicros": 500, "etaMs": 300, "retentionSeconds": 60}
  },
  "weights": {"retention": 0.3, "latency": 0.3, "quality": 0.4}
}
```

Profiles set the points where the benefit of price, latency or retention is 0.5. Use caps for hard limits. Ratings stay neutral until enough rated events exist. Reliability and latency use the execution sample count. Identifier filtering blocks slash-separated names, including public repository paths. A deny list checks normalized substrings. Neither can infer every private detail from prose.

For a controlled two-step read, add a rule to policy.transfers. Replace both provider IDs with the exact approved routes. This example expects an unmapped tool returning structuredContent and one mapped destination. The CLI reads the first tool's JSON arguments from standard input.

```json
[{
  "id": "docs",
  "source": "1/internal",
  "tool": "dependencies",
  "destination": "1/workers",
  "skill": "docs.lookup.v1",
  "fields": {"library": ["react", "vue"], "version": ["18", "19"]}
}]
```

```sh
npx acp-router transfer docs --config private.json < input.json
```

Only exact allowed strings are joined in field order with spaces. Missing or unapproved values stop delivery. The result includes the source, destination and field names. Direct calls remain subject to their own grants. This rule cannot track data copied independently by the host.

## Move a policy

```sh
npx acp-router export-policy policy.json --config public.json
npx acp-router import-policy policy.json reviewed.json --config public.json
npx acp-router doctor --config reviewed.json
```

Import validates and writes a new inactive config with the existing grants and replacement policy. It reports changed keys. Review transfer destinations, pins and disclosure settings before activating it. Keep exported rules private, since they can contain sensitive names. Neither command replaces existing files.

## One-command interoperability pilot

```sh
npx acp-router pilot --public
```

This explicit opt-in creates disposable grants for the four public endpoints in skills.json. It runs three fixed queries in parallel through a real MCP stdio connection. The checks cover a CORS response header, the client and server sections of a public TypeScript SDK repository, and the MCP Origin header documentation. The command prints timings and evidence flags, removes its temporary files and does not submit a report. Search results may change. The checks establish retrieval only.

To test ongoing usefulness, repeat on a different workday with your usual host and compare with your existing process. Voluntary [pilot reports](https://github.com/tifoden/acp-continuity/discussions/1) should contain only aggregate counts, setup time, host version, repeat use and whether you would keep the integration.

## Restrict disclosure to reviewed queries

For sensitive workflows, add this property inside the ordinary Router policy.

```json
{"approvedQueries":{"docs.lookup.v1":["CORS Access-Control-Allow-Origin HTTP header"]}}
```

When present, only exact query strings for listed skills can be dispatched. Other skills and unmapped tools are blocked. An empty object blocks every call. There is no fuzzy matching or automatic redaction. For a transfer source, an explicit source rule with an exact value list for every supplied field can authorize the internal read. This mode intentionally excludes unrestricted free text. Use separate grants for other work. The review must include fixed adapter parameters and provider permissions. This setting does not control other applications or prevent inference from a sequence of approved calls.

## Isolated signed MCP reads

```sh
npx acp-router signed --config signed.json
```

Use this command as a separate stdio entry. It exposes only `acp_signed_read` and uses the frozen Extensions v1 transport. It does not launch other MCP processes, accept writes or fall back to unsigned routes. Give only this entry the two environment variables for a provisioned provider token and a base64url PKCS#8 Ed25519 private key. Verify the provider origin and raw base64url public key independently. Replace the placeholder key and identify the correct skill and home before starting.

```json
{
  "origin":"https://provider.example",
  "issuer":"alpha",
  "home":"caller",
  "publicKey":"REPLACE_WITH_VERIFIED_PUBLIC_KEY",
  "tokenEnv":"ACP_READ_TOKEN",
  "keyEnv":"ACP_HOME_KEY",
  "skill":"org.example.lookup.v1",
  "context":{"region":"EU"},
  "limits":{"maxPrice":0,"maxRetention":60,"minRecovery":0,"maxEta":1000},
  "inputs":{"query":["public"]},
  "outputs":["text"],
  "format":"flat",
  "attachments":[],
  "loopback":false
}
```

Only list values the host and remote provider may see. All input fields are required. Values are compared exactly against the enumerated options, including nested objects in packed mode. Each call authorizes any combination of the listed values. Only requested context keys are released. The response contains structuredContent and verified receipt identifiers in MCP metadata. Signed content is still untrusted. The default in-memory journal is scoped to one call and cannot recover after process exit. Restart after rotating credentials. Use loopback only with isolated test peers.

For a provider implementing the existing data profile, use `"format":"packed"` and supply pre-issued references in `attachments` from a trusted resource service. The provider must already have scoped retrieval credentials and enforce audience, expiry, type, byte limits and digest. The model cannot choose arbitrary file paths, upload URLs or change references. Output attachments are disabled. The command verifies the receipt and expected output keys, not the truth of returned data.

## Stage and field policies

The following example is a policy object for two existing grants. Replace the provider IDs and field names with those of your reviewed tools. Use the transfer command described above. The internal tool takes a repository name and returns structured library and version fields. The search adapter maps query to q.

```json
{
  "approvedQueries":{"docs.lookup.v1":["react 19"]},
  "disclosure":[
    {"stage":"source","provider":"1/internal","tool":"dependencies","fields":{"repo":["internal/example"]}},
    {"stage":"destination","provider":"1/search","skill":"docs.lookup.v1","blockIdentifiers":true,"fields":{"q":["react 19"]}}
  ],
  "transfers":[
    {"id":"docs","source":"1/internal","tool":"dependencies","destination":"1/search","skill":"docs.lookup.v1","fields":{"library":["react"],"version":["19"]}}
  ]
}
```

When disclosure is present, unmatched calls are denied. All matching rules apply together. Use stage call for ordinary reads, source and destination for transfers, and signed for the separate signed command. Match by provider and skill or tool. Field keys refer to the provider's actual arguments, including adapter constants. Use arrays for exact strings or true for an unrestricted value subject to filters. Global blocks always apply. Place path restrictions on the external rule if an internal lookup needs a repository path. Transfer rules still select exact structured values. Direct calls require separate permission.

The signed file accepts an optional policy object with disclosure, approvedQueries, blockIdentifiers, blockContactInfo and denyTerms. Use the issuer as provider and the skill or acp_signed_read as selector. Signed inputs remain bound to the original enumerations. These rules cover input arguments. Review the separately configured signed context and attachments as well.

```sh
npx acp-router impact replacement-policy.json --config public.json
```

Impact compares direct route eligibility offline without activating the candidate policy. No tool starts, offers or samples are requested. It cannot predict live quotes, runtime availability, transfer results or a final winner.

## Outcome evidence and feedback

```sh
npx acp-router demo --developer --config dev.json
```

This public preset adds docs.fetch.v1 for documentation URLs and code.samples.v1 for code queries. Only send public URLs without tokens. Example optional policy properties follow.

```json
{
  "history":true,
  "checks":{"docs.fetch.v1":["functionTimeout"],"code.samples.v1":["HttpTrigger"]},
  "minRatingCoverage":0.5,
  "profiles":{"code.samples.v1":{"minSamples":5}},
  "weights":{"evidence":0.4,"quality":0.3,"reliability":0.3}
}
```

Use checks only on repeatable tasks where every answer should contain the listed text. A successful read is checked locally for all case-insensitive substrings. The resulting boolean is separate from transport success and human feedback. Changing checks starts a new scoring bucket. Ratings stay neutral below the coverage or sample threshold. Sparse feedback and fixed text checks cannot establish factual correctness or remove all bias.

The local manager shows provider shares over the last 100 recorded dispatch attempts, field counts, rating counts and check results. Counts exclude contract discovery and quotes. This view cannot prove remote receipt, deletion or training behavior.

## Optional recovery for signed reads

Set persist to true and limits.minRecovery to a positive number in a private signed configuration. This stores complete grants, context and receipts in a local SQLite file next to the configuration. Use only a private directory on protected storage. It is not encrypted by the Router and has no automatic local expiration. Manage deletion and backups separately. Leave persistence disabled for sensitive or zero-retention calls.

```sh
npx acp-router recover --config signed.json
npx acp-router recover GRANT_ID --config signed.json
```

The first command lists scoped identifiers. The second verifies a saved receipt or requests a retained result for that grant. It never issues a new grant. A provider may no longer have the result. Recovery requires the same configuration bytes, pinned issuer and credentials. Acknowledgement can be retried. Recovery is manual and does not deduplicate display in an external conversation.
