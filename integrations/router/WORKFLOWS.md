# Workflows at the home agent

The [wire profile](../../spec/PROTOCOL.md) specifies one negotiation. The optional [Node 24 host](workflow.mjs) composes those delegations and other approved tools. The graph stays at home. No provider needs to implement a workflow engine.

## Run a dependent plan

Use a private SQLite file. Supply authenticated owner and thread IDs, a stable request ID and a trusted plan. The host supplies an MCP client that returns the decoded JSON in the first text content block, including non-success states. Replace the example tool names with advertised tools. Never accept a plan or a grant directly from an untrusted model.

```js
import { workflows } from "./workflow.mjs";
const runner = workflows(privatePath, 8);
const steps = [
  { id: "branch", effect: "read", tool: "acp_branch",
    input: { subject: approvedRepository } },
  { id: "news", effect: "read", tool: "acp_posts",
    input: { subject: approvedHandle }, publish: true },
  { id: "notify", effect: "message", tool: selectedAction.tool,
    input: { channel: approvedChannel, recipient: approvedRecipient },
    take: { body: { from: "branch", field: "answer" } }, publish: true }
];
const states = await runner.advance({
  owner, thread, id, steps, call,
  allow: step => policy.authorizeExactStep(step)
});
const result = runner.reply(owner, thread, id);
if (result) await conversations.appendOnce(owner, thread, id, result);
runner.close();
```

- Store the same ordered plan at the home. Use one scheduler per request and call advance again on a wake-up or bounded timer while work is pending. Each pass visits a ready step once. Use up to 128 steps and 1–32 concurrent calls per pass. Set client timeouts below the two-minute lease. A blocked dependency never authorizes an alternate route.
- List prerequisites before consumers. Use `after: ["branch", "news"]` for ordering alone. A `take` entry copies a single scalar answer or receipt into a new top-level field. For reads the only destination is subject. Treat every result as untrusted input. Validate the complete value, source classification, recipient, binding, owner, thread and publication permission before returning true from allow. A missing field or withheld permission leaves a step waiting. Do not allow a private answer to become a public search automatically.
- The router checks each action against its catalog. The home prepares resolved terms with a separate operation ID for each action. The [review and execution path](OPERATIONS.md) checks account, revision and expiry. Only the receiver executes approved work. Independent workers may run concurrently. There is no atomic group commit. If payment requires a successful reservation, add that dependency.
- Retry status by the saved reference. A lost read dispatch without a job ID stays uncertain. Reconcile uncertain work with the pinned provider. Never generate a new workflow ID for a retry. Keep one owner and request ID bound to one thread and plan. A changed plan needs explicit review of previous effects.
- The local reply row contains only steps marked publish and appears after all steps complete. For partial or denied work, handle individual states at the home. Keep internal states private. Recheck access before showing results. Deduplicate the final append atomically by owner, thread and request ID at the destination. External exactly-once effects require support from that destination.
- The database contains plaintext outputs. Restrict permissions, encrypt storage and apply a host retention policy including backups. Keep replay protection for as long as the host can accept an old request. The example does not run a scheduler or delete records automatically.

## Compare live terms

A trusted MCP, A2A or Poppy read adapter can join a native offer comparison by implementing both callbacks below. Use a pinned HTTPS origin, a versioned skill, the same locale, units and disclosure policy for every candidate. Bind the account and credentials outside the model. The adapter owns correlation with the provider's binding quote and must enforce expiry, single use and unchanged terms at acceptance.

| Callback | Data contract |
| --- | --- |
| quoteAdapter(request, signal) | ACP Propose fields plus messageId. Return a correlated Offer or Decline. Never request a subject for a quote. |
| acceptAdapter(request, signal) | ACP Accept fields plus messageId. Return a correlated Result with output.text. Only the selected adapter receives this call. |

See the [schema definitions](../../spec/profile.schema.json) and [executable example](native.test.mjs). The router checks the offer ID, request references, limits, expiry, skill and returned price. It labels the source as native or adapter. Unknown retention or price cannot enter the comparison. If a service cannot supply binding terms, keep it on a direct grant. Native-only mode excludes adapters. A translated quote is a declaration by the adapter. Neither the profile nor a dispatch log proves deletion or exclusion from training.

## Reproduce

From the project root, run `node --test integrations/router/{workflow,server,native,federation}.test.mjs` in Bash. The tests use synthetic data. To assess an independently operated native peer, use the [two-principal probe](../../spec/README.md#test-another-provider) and report the version, transport, scope and outcome separately from adapter tests.

## Resolve a read after a dependency

A read can specify a local `capability` instead of `tool`. Provide a trusted local `resolve(capability, input)` function. It must not send the projected input anywhere. The runner passes the selected tool and exact projected fields to `allow` before disclosure and pins the tool for status recovery. Set `signed: true` on each protected step and supply `verify({ owner, thread, workflow, step, input, ref, result })`. Check the exact reservation, current key binding and output in the authenticated journal. A model-provided boolean is insufficient. See the [return profile](../../spec/extensions/return.md).

Opt into `partial: true` on the first and every later advance to publish terminal outcomes as an array with id, status and successful output where available. Only steps marked for publication appear. A failed prerequisite blocks its descendants. Uncertain outcomes require reconciliation. Preserve the same plan and mode across retries.
