# Run approved actions in the cloud

A cloud agent can complete a reservation or a one-time payment while the owner's computer is offline. The [operations flow](OPERATIONS.md) stays the same. The hosted router schedules execution when the signed-in owner approves the revision. No local receiver, periodic model invocation or desktop session drives the write.

The agent must be able to run in the background and read status. A client that disconnects can recover the result with the same tool and operation ID within the ledger's 24-hour retention period. This integration uses polling. It cannot wake an offline chat client.

## Install a hosted route

Use a single-owner Worker with [owner sign-in](GATEWAY.md) and the existing Inbox binding. In routes.mjs, add a dedicated route with a unique receiver hash. Reserve that hash for routing isolation and keep the corresponding token private. Do not also register a local receiver under that identity.

```js
import { hostedRoute } from "./hosted.mjs";
import { booker, payu } from "./hosted-sandboxes.mjs";

grants.push(hostedRoute({
  provider: "sandbox", receiver: "SANDBOX_HASH", personal: true,
  transport: "inbox", enabled: true, effect: "read",
  namespace: "travel", pattern: "text", discover: "restricted-reads",
  validate: "plain"
}, [booker, payu]));
```

The outer read grant identifies the inbox. Each operation has its own effect and requires approval. Set PAYU_TEST_POS_SECRET to the [public PLN sandbox POS 300746 credential](https://developers.payu.com/europe/docs/testing/sandbox/) as a Worker secret or omit the payment adapter. Deploy the Worker. These fixtures deliberately restrict the catalog to two synthetic offers. Never use a real buyer, a real payment method or private data on a public test server.

1. Ask the home agent for one night for ACP Example on January 15, 2027 at test price 160, or one ACP test item for 10.00 PLN. The booking fixture uses XXX for a unitless integer and sends no currency. The payment fixture uses [simulated BLIK](https://developers.payu.com/europe/docs/payment-solutions/blik/testing/).
2. The home agent selects the offer via acp_actions and proposes its exact quoted_terms via acp_prepare. Use one fresh operation ID per intent. Never substitute a provider when the user pins one.
3. Open /review on any signed-in device, select the provider, verify the terms and approve once. The hosted alarm submits the action and checks its external reference. The agent polls acp_status and returns the receipt. A single approval never covers both operations.

## Add a provider

Implement a trusted adapter in the deployment. A binding contains account, connector, action, version and effect. Its offer must contain only shareable terms. Bind private destinations and credentials server-side. Change the binding version when account, destination or behavior changes. Never load executable code or endpoints from a model's capabilities report.

- submit(context) performs one write and returns an opaque reference of up to 160 characters. Return false only for a definitive rejection. Throw on ambiguous delivery. Use the revision for provider idempotency. Check expiry and enforce exact terms at commit.
- lookup(context, reference) performs reads only. Verify account, order and terms. Return null while pending, false on confirmed rejection or a sanitized receipt string on success. Throw on transient errors. Never return credentials or checkout links.
- Context contains id, revision, expires (epoch milliseconds), terms and env. Only install trusted adapters with access to the deployment's secrets.

The portable state machine lives in hosted.mjs. For a different scheduler, persist take and nextAlarm atomically before perform, then merge settle into fresh state and schedule the next due time. Serialize transitions per owner. No network call belongs inside a retried transaction. A crash after submission but before saving the reference leaves an uncertain result at expiry. Reconcile with the provider before any new attempt. There is no general exactly-once guarantee across independent services.

Run node --test hosted.test.mjs. The repository's Worker integration test also exercises the real alarm API in Miniflare with duplicate approvals and no remote writes.
