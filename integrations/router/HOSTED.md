# Run approved actions in the cloud

A cloud agent can complete a reservation or a one-time payment while the owner's computer is offline. The [operations flow](OPERATIONS.md) stays the same. The hosted router schedules execution when the signed-in owner approves the revision. No local receiver, periodic model invocation or desktop session drives the write.

## Return to the originating chat

The router can respond on the original MCP call. No periodic tool calls or background agent runs are needed. With a parameterized adapter, acp_prepare waits up to 55 seconds by default. Set wait_ms to 0 for an immediate acknowledgment or choose up to 90000 within the client timeout. Announce the approval page before the call. A terminal inline response includes delivery set to inline. If the request times out, keep the same operation ID. Execution is independent of the connection.

For disconnected chats, a home service with a message API can register a signed receipt endpoint. Configure a dedicated trusted route property such as `delivery: {id:"chat-v1",url:"https://home.example/acp/receipt",secret:"HOME_DELIVERY_KEY"}`. Keep at least 32 random bytes in secret storage on both services. Rotate the destination ID when changing destinations. Bind the operation ID to the authenticated account and thread **before** calling acp_prepare. Never take a thread or webhook URL from model text.

Mount [receiveDelivery](delivery.mjs) behind an HTTPS endpoint with a request size limit. Implement resolve(operationId) using that saved binding. Implement appendOnce(thread, revision, event) with a durable uniqueness constraint on revision and render the receipt as untrusted text. Use the same deduplication key for inline and pushed results. The receiver checks the HMAC and five-minute timestamp window. It accepts a signed event only for a known operation. Use an independent delivery secret per tenant. The outbox makes up to seven attempts without repeating the external write. Both delivery paths may be active at once.

Without an open call or a host-supported inbound integration, an offline conversation cannot be updated automatically. The result remains available via acp_status for the ledger retention period. The public examples do not configure an outbound destination.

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
2. The home agent reads input_schema from acp_actions and passes only those input fields as terms to acp_prepare. For a stay, send checkin and checkout as YYYY-MM-DD and total_minor as a positive unitless integer. For PayU send only total_minor, for example 735 for 7.35 PLN. Static adapters continue to accept exact quoted_terms. Use one fresh operation ID per intent. Never substitute a provider when the user pins one.
3. Open /review on any signed-in device, select the provider, verify the terms and approve once. The hosted alarm submits the action and checks its external reference. Return the response to the same chat. A single approval never covers both operations.

## Add a provider

Implement a trusted adapter in the deployment. A binding contains account, connector, action, version and effect. Supply either a static offer or an input schema with a deterministic quote(input) that validates every value, computes the complete approval terms and rejects invalid inputs. Only field names are checked generically. Quotes are recomputed immediately before dispatch. Keep credentials out of inputs, terms and receipts. Bind private destinations and credentials server-side. Change the binding version when account, destination or behavior changes. Never load executable code or endpoints from a model's capabilities report.

- submit(context) performs one write and returns an opaque reference of up to 160 characters. Return false only for a definitive rejection. Throw on ambiguous delivery. Use the revision for provider idempotency. Check expiry and enforce exact terms at commit.
- lookup(context, reference) performs reads only. Verify account, order and terms. Return null while pending, false on confirmed rejection or a sanitized receipt string on success. Throw on transient errors. Never return credentials or checkout links.
- Context contains id, revision, expires (epoch milliseconds), terms and env. Only install trusted adapters with access to the deployment's secrets.

The portable state machine lives in hosted.mjs. For a different scheduler, persist take and nextAlarm atomically before perform, then merge settle into fresh state and schedule the next due time. Serialize transitions per owner. No network call belongs inside a retried transaction. A crash after submission but before saving the reference leaves an uncertain result at expiry. Reconcile with the provider before any new attempt. There is no general exactly-once guarantee across independent services.

Run node --test hosted.test.mjs. The repository's Worker integration test also exercises the real alarm API in Miniflare with duplicate approvals and no remote writes.
