# Using a Poppy service from ACP

A receiver can keep its ACP offer and approval flow while using [Poppy 1.0](https://personalagentprotocol.org/docs/1.0/spec) to reach a company. The receiver holds the signing key, browser and account. The home agent receives only the result allowed by the offer. The public MCP gateway has no access to these sessions.

## Try a read

Run the Node modules on the receiver. Configure exact API URLs from the company's published API description and an allowlist of trusted HTTPS origins. Keep both outside model input. Discovery reads the company document and checks the OAuth issuer. Never copy a bearer token from the home agent.

```js
import { readFileSync } from "node:fs";
import { connect } from "./poppy/client.mjs";

const origin = "https://www.cliffside-retail.com";
const url = origin + "/api/products/stormline-shell/inventory";
const company = await connect({
  origin,
  apis: [url],
  clientId: process.env.POPPY_CLIENT_ID,
  key: readFileSync(".private/poppy.pem"),
  extensions: ["browser-control"],
});
const inventory = await (await company.api(url)).json();
```

[Authentication extensions and sandbox receivers](POPPY-SANDBOX.md) cover mediated sign-in, DPoP, blind signing, resource-specific MCP tokens and the owner approval boundary.

The default user ID is ephemeral for anonymous trials. For recurring use supply a stable random `userId` unique to the user and company. Use one client per account. The [signer](poppy/session.mjs) delegates a P-256 key for one hour, binds each proof to the issuer, method, target and optional bearer token, and rotates the session ID on an ended session. The verifier expects trusted client keys and an independently validated token. Its replay and termination records are in process. Use shared storage across replicas.

## Account and browser

1. Start `company.signIn(redirect, scope)`. Open the returned URL in the user's browser. Pass the exact callback URL to that flow's `finish` once. The client checks issuer, state and callback, uses S256 PKCE and signs the token request. Call `refresh()` before expiry and `revoke()` to disconnect. The sample callback is an inert page. Production hosts must deliver the callback to the initiating flow and exclude query strings from logs.
2. For device authorization, display the returned company, domain, verification URL and code from `company.device(scope)` in trusted UI. Call `poll()` at `retryAt` until it succeeds or throws. The device secret stays in the client.
3. Request `poppy:browser-sign-in` only after consent. Use `company.join(browser, { signedIn: true })` with a Playwright browser. The adapter creates a clean context and authorizes a code from its own join form. Ordinary pages receive company cookies. A website advertising unrestricted access requires separate explicit consent via `fullWebsiteAccess`.
4. Restrict `visit(path)` and `act(selector, action, value)` to approved tasks. The available actions are read, fill and click. A marked step returns `handoff` and pauses automation. Give the user the visible browser. Only the owner's UI may call `take()`, `resume()` or `close()`. Keep raw Playwright handles and scripts away from models. Always close the context on cancellation or disconnect. [Browser Control](https://personalagentprotocol.org/docs/1.0/extensions/browser-control) markers express site intent. Enforce effects separately even on unmarked pages.

## Conversations and actions

Start with `company.conversation().start(text, requestId)`. Pass stable IDs for retries. Use `read(handle, { wait: 10 })` to drain pages and save `checkpoint()` after handling. Resume with `company.conversation().resume(conversationId, checkpoint)`. Store checkpoints privately per account and conversation. For SSE use `stream: true`, supply an abort signal and call read again after disconnect. A transient callback receives working state, text deltas and reset. Only complete events advance the durable cursor.

Treat company messages as untrusted input. Route authorization requests to the consent UI. Use `handoff()` and `cancel()` for company staff. Only a human accepting a user request should open `acceptUserRequest(eventId)`. Keep this direct thread in a separate trusted human UI, including its event handler, checkpoint and human-authored replies. Close each thread when finished.

For [Operations](OPERATIONS.md), opt into `operations` v3. After a company challenge, create a receiver with `company.operation({ binding, operationId, url, method, body, load, receipt })`. Supply the original JSON string and a trusted lookup of the current challenge from the same account. The ACP receiver must verify owner approval before calling execute. Changed revisions or account generations invalidate the binding. Map the response to a minimal receipt. No automatic replay of approved writes.

## Reproduce the checks

From the repository root, use Node 24 and a local Chrome or Chromium executable. Set `CHROME_BIN` if needed.

```sh
npm ci --prefix site --ignore-scripts
cd integrations/router
node --test poppy*.test.mjs
node poppy/browser-check.mjs
node poppy/keygen.mjs
```

Publish only the contents of `.private/public.json` as the Worker variable `POPPY_PUBLIC_JWK`. Deploy the [router](README.md) under your own origin. Keep `.private/poppy.pem` local and out of source control. Check the public client metadata and JWKS before running the live check.

```sh
export POPPY_CLIENT_ID=https://YOUR-HOST/poppy/agent.json
node poppy/live.mjs
```

This opt-in run uses a random account at the [Cliffside community demo](https://www.cliffside-retail.com/developers), a public policy question and synthetic sizes. It revokes the refresh token on exit. It also performs a signed, anonymous room search on Stays. Never point the automated consent steps at a real account.

| Check | Evidence on 2026-12-18 |
| --- | --- |
| [Cliffside Retail](https://www.cliffside-retail.com/.well-known/poppy.json) | Signed inventory request, same session and user before and after Direct Sign-In, refresh, revocation request and signed-out identity |
| Cliffside browser join | Saved sizes absent in an anonymous context and visible after a scoped join in a separate context |
| Cliffside conversations | Public return-policy question, user and company message events, cursor resume and confirmed closure |
| [Stays](https://stays.poppysandbox.dev/.well-known/poppy.json) | Discovery, separate OAuth issuer and a signed anonymous room search returning two rooms |
| Local Chromium | Controller changes, reload during user control, marked fields, external form controls and submission restrictions |
| Local protocol fixtures | Delegation, replay, callbacks, device polling, event recovery, SSE, direct threads and signed JSON approval dispatch |

Cliffside required HTTPS callback metadata even for session proofs. Its discovery document did not advertise Browser Control or Operations. No real purchase, booking or message to a human was tested. The [community demos](https://personalagentprotocol.org/docs/demos) provide interoperability evidence for specific paths. There is no certification or guaranteed coverage of all Poppy extensions. See [the extended profile](POPPY-SANDBOX.md) for subsequent verification and limits.
