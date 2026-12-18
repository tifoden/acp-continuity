import test from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  verify,
  createPublicKey,
  constants,
} from "node:crypto";
import { RSABSSA } from "@cloudflare/blindrsa-ts";
import { blindRoot, blindService } from "./blind.mjs";
import { signer, verifier, hash } from "./session.mjs";
import { connect } from "./client.mjs";
const origin = "https://test.example",
  clientId = "https://agent.example/agent",
  key = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
const decode = (x) => JSON.parse(Buffer.from(x, "base64url"));
test("Blind signatures verify against an independent PS384 implementation and consume permits", async () => {
  const keys = await RSABSSA.SHA384.generateKey({
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  });
  let permits = 2;
  const root = await blindRoot(
    keys.publicKey,
    blindService(keys.privateKey, () => permits-- > 0),
  );
  const s = signer(root, clientId, origin);
  const v = verifier({ clientId, issuer: origin, keys: [root.jwk] });
  assert.equal(
    v.verify(await s.proof("GET", origin), { method: "GET", url: origin }).aud,
    origin,
  );
  const [a, b, c] = (await s.assertion()).split(".");
  assert.equal(decode(a).alg, "PS384");
  assert.ok(
    verify(
      "sha384",
      Buffer.from(a + "." + b),
      {
        key: createPublicKey({ key: root.jwk, format: "jwk" }),
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 48,
      },
      Buffer.from(c, "base64url"),
    ),
  );
  await assert.rejects(s.assertion(), /denied/);
});
test("PAR binds DPoP thumbprint, token and resource nonces stay separate through refresh", async (t) => {
  let jkt,
    state,
    tokenCalls = 0,
    apiCalls = 0;
  const ids = new Set();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("poppy.json"))
      return Response.json({
        organization: { domain: "test.example" },
        protocol_version: "1.0",
        auth: { issuer: origin },
      });
    if (url.endsWith("oauth-authorization-server"))
      return Response.json({
        issuer: origin,
        token_endpoint: origin + "/token",
        require_pushed_authorization_requests: true,
        pushed_authorization_request_endpoint: origin + "/par",
        authorization_endpoint: origin + "/authorize",
        dpop_signing_alg_values_supported: ["ES256"],
      });
    if (url.endsWith("/par")) {
      jkt = init.body.get("dpop_jkt");
      state = init.body.get("state");
      return Response.json({ request_uri: "urn:abc", expires_in: 90 });
    }
    const [a, b, c] = init.headers.DPoP.split("."),
      head = decode(a),
      payload = decode(b);
    assert.equal(hash(JSON.stringify(head.jwk)), jkt);
    assert.equal(head.typ, "dpop+jwt");
    assert.ok(
      verify(
        "sha256",
        Buffer.from(a + "." + b),
        {
          key: createPublicKey({ key: head.jwk, format: "jwk" }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(c, "base64url"),
      ),
    );
    assert.equal(payload.htm, init.method);
    assert.equal(payload.htu, url.split("?")[0]);
    assert.ok(!ids.has(payload.jti));
    ids.add(payload.jti);
    if (url.endsWith("/token")) {
      assert.ok(!payload.ath);
      if (!tokenCalls++)
        return Response.json(
          { error: "use_dpop_nonce" },
          { status: 400, headers: { "DPoP-Nonce": "token-nonce" } },
        );
      assert.equal(payload.nonce, "token-nonce");
      return Response.json({
        access_token: "test",
        token_type: "DPoP",
        refresh_token: "refresh",
      });
    }
    assert.equal(init.headers.Authorization, "DPoP test");
    assert.equal(payload.ath, hash("test"));
    if (!apiCalls++) {
      assert.ok(!payload.nonce);
      return new Response(null, {
        status: 401,
        headers: {
          "WWW-Authenticate": 'DPoP error="use_dpop_nonce"',
          "DPoP-Nonce": "api-nonce",
        },
      });
    }
    assert.equal(payload.nonce, "api-nonce");
    return Response.json({ ok: true });
  });
  const api = origin + "/api?x=y",
    c = await connect({ origin, key, clientId, dpop: true, apis: [api] });
  const cb = "https://agent.example/callback";
  assert.throws(() => c.signIn(cb, "read"));
  const f = await c.signIn(cb, "read", { pushed: true });
  assert.equal(new URL(f.url).searchParams.get("request_uri"), "urn:abc");
  await f.finish(cb + "?code=a&state=" + state + "&iss=" + origin);
  assert.ok((await c.api(api)).ok);
  await c.refresh();
  assert.equal(tokenCalls, 3);
  assert.equal(apiCalls, 2);
});
test("Mediated sign-in validates advertised fields and isolates single-use challenges", async (t) => {
  let n = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("poppy.json"))
      return Response.json({
        organization: { domain: "test.example" },
        protocol_version: "1.0",
        auth: { issuer: origin },
        extensions: {
          "mediated-sign-in": [
            { version: "1", fields: [{ name: "email" }], scopes: ["read"] },
          ],
        },
      });
    if (url.endsWith("oauth-authorization-server"))
      return Response.json({
        issuer: origin,
        token_endpoint: origin + "/token",
        grant_types_supported: [
          "https://personalagentprotocol.org/grant/mediated-sign-in",
        ],
      });
    if (!n++)
      return Response.json(
        { error: "code_required", sign_in_id: "opaque", expires_in: 120 },
        { status: 400 },
      );
    assert.ok(!init.body.has("email"));
    assert.equal(init.body.get("sign_in_id"), "opaque");
    return Response.json({ access_token: "a", token_type: "bearer" });
  });
  const c = await connect({ origin, key, clientId });
  await assert.rejects(c.mediated("write", { email: "a" }));
  await assert.rejects(c.mediated("read", { email: "a", client_id: "bad" }));
  const f = await c.mediated("read", { email: "a" });
  assert.ok(!JSON.stringify(f).includes("opaque"));
  assert.equal((await f.finish("example")).scope, "read");
  assert.throws(() => f.finish("example"));
});
import {
  browserReference,
  browserOperation,
  companyNotices,
} from "./extensions.mjs";
test("Website approvals require a joined session and immutable terms", async () => {
  const res = {
    status: () => 403,
    url: () => origin,
    headers: () => ({ "poppy-operation": 'ref="a.123", sid="123"' }),
  };
  assert.equal(browserReference(res, origin, "123"), "a.123");
  assert.equal(browserReference(res, origin, "other"), undefined);
  assert.equal(browserReference(res, clientId, "123"), undefined);
  const operation = {
    operation_id: "a",
    revision: "r",
    expires_at: new Date(Date.now() + 60000).toISOString(),
    terms: { amount: 2 },
  };
  const o = await browserOperation(
    "a.123",
    origin,
    async (u, { headers }) =>
      headers
        ? new Response(null, { status: 204 })
        : Response.json(
            { error: "approval_required", operation },
            { status: 403 },
          ),
    () => true,
  );
  o.offer.terms.amount = 3;
  const approval = {
    terms: operation.terms,
    approved_at: Date.now(),
    reference: "ok",
  };
  await assert.rejects(o.record({ ...approval, terms: o.offer.terms }));
  assert.equal((await o.record(approval)).status, "recorded");
  await assert.rejects(o.record(approval));
  assert.deepEqual(
    companyNotices({
      role: "company",
      extensions: {
        links: { items: [{ url: "javascript:alert(1)" }, { url: origin }] },
        disclosures: { items: [{ text: "notice" }] },
      },
    }),
    {
      links: [{ url: origin + "/", host: "test.example", title: origin + "/" }],
      disclosures: ["notice"],
    },
  );
});
import { operations, newProposal } from "../operations.mjs";
import { dispatchSandbox, publishSandbox } from "./sandbox.mjs";
import { inventory } from "./discovery.mjs";
test("Use trusted OpenAPI policy, reject ambiguous operations and drop ungranted methods", async (t) => {
  const description = origin + "/openapi.json";
  const grant = {
    account: "demo",
    connector: "store",
    effect: "payment",
    path: "/pay",
    method: "post",
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(
      url === description
        ? {
            openapi: "3.1.0",
            paths: {
              "/pay": {
                post: { operationId: "simulatePayment" },
                get: { operationId: "getPayment" },
              },
              "/other": { post: { operationId: "send" } },
            },
          }
        : {
            protocol_version: "1.0",
            organization: { domain: "test.example" },
            apis: [{ type: "openapi", url: description }],
          },
    ),
  );
  const p = { origin, description, grants: [grant] };
  assert.equal((await inventory(p))[0].binding.action, "simulate_payment");
  assert.deepEqual(await inventory({ ...p, grants: [grant, grant] }), []);
  await assert.rejects(inventory({ ...p, description: clientId }));
});
test("Only publish approved offer summaries, block price substitution and require owner approval before a single dispatch", async () => {
  const state = {},
    t = Date.now(),
    proposal = newProposal(t);
  const binding = {
    account: "demo",
    connector: "store",
    action: "test",
    effect: "payment",
    version: "v1",
  };
  const terms = {
    merchant: "Example",
    item: "Print",
    total_minor: 1305,
    currency: "USD",
    recurring: false,
    payment_method: "simulation",
    cancellation: "None",
    fulfillment: "None",
  };
  const exchange = async (d) =>
    operations(state, d.op, { ...d, dynamic: true }, t);
  let calls = 0;
  const registry = async () => [
    {
      binding,
      quote: async () => terms,
      commit: async () => {
        calls++;
        return "sandbox-paid";
      },
    },
  ];
  assert.equal(
    (await publishSandbox(exchange, registry, () => false, t + 500000)).count,
    0,
  );
  await publishSandbox(exchange, registry, () => true, t + 500000);
  const req = { op: "prepare", ...proposal, binding, terms };
  assert.equal(
    (await exchange({ ...req, terms: { ...terms, total_minor: 1 } })).status,
    "conflict",
  );
  const { revision } = await exchange(req);
  assert.equal((await dispatchSandbox(exchange, registry)).status, "empty");
  assert.ok(revision);
  await exchange({
    op: "approve",
    operation_id: proposal.operation_id,
    revision,
  });
  const out = await Promise.all([
    dispatchSandbox(exchange, registry),
    dispatchSandbox(exchange, registry),
  ]);
  assert.equal(calls, 1);
  assert.ok(out.some((r) => r.receipt === "sandbox-paid"));
});
import { negotiate } from "./ucp.mjs";
test("UCP negotiation intersects versions and pins destination origins", async (t) => {
  const service = { transport: "mcp", version: "2026-08-25" };
  const platform = {
    version: service.version,
    services: { shop: [service] },
    capabilities: { catalog: [{ version: service.version }] },
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      ucp: {
        ...platform,
        services: {
          shop: [
            { ...service, endpoint: origin + "/mcp" },
            { ...service, endpoint: clientId },
          ],
        },
        payment_handlers: { unsupported: [service] },
      },
    }),
  );
  const result = await negotiate(origin, platform, [origin]);
  assert.equal(result.services.length, 1);
  assert.equal(result.capabilities[0].name, "catalog");
  assert.deepEqual(result.handlers, []);
});
import { printSandbox } from "./prints.mjs";
import { staysSandbox } from "./sandbox.mjs";
test("Sandbox receipt requires the paid state and the company approval header", async (t) => {
  const site = "https://127.0.0.1:9922";
  const operation = {
    operation_id: "demo",
    revision: "r",
    summary: "demo",
    expires_at: new Date(Date.now() + 600000).toISOString(),
    terms: {
      total: 1305,
      currency: "USD",
      payment: { currency: "USD", amount: "13.05", amountUnit: "major" },
    },
  };
  let paid = false,
    created = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).origin, site);
    if (url.endsWith("/api/config"))
      return Response.json({
        origin: site,
        mode: "demo",
        environment: "agent-sandbox",
        httpOrderingEnabled: false,
        sandboxEmailDelivery: false,
      });
    if (url.endsWith("poppy.json"))
      return Response.json({
        organization: { domain: "127.0.0.1" },
        protocol_version: "0.4",
        extensions: { operations: [{ version: "3" }] },
      });
    if (url.endsWith("samples")) return Response.json({ photoId: "sample" });
    if (url.endsWith("orders")) {
      if (!options.headers["Poppy-Approval"])
        return Response.json(
          { error: "approval_required", operation },
          { status: 403 },
        );
      assert.ok(!created);
      created = true;
      return Response.json(
        { id: "x", checkoutUrl: "https://example.invalid" },
        { status: 201 },
      );
    }
    if (url.endsWith("/pay")) {
      assert.ok(created && !paid);
      paid = true;
      return Response.json({});
    }
    assert.ok(paid && url.endsWith("/orders/x"));
    return Response.json({ id: "x", status: "printing" });
  });
  const opts = {
    clientId,
    key,
    email: "test@example.com",
    color: "yellow",
    address: {},
  };
  await assert.rejects(
    printSandbox({ ...opts, origin: "https://printwithpoppy.com" }),
  );
  const sandbox = await printSandbox({ ...opts, origin: site });
  const adapter = sandbox.adapters[0];
  const terms = await adapter.quote();
  assert.ok(!paid && !created);
  const approval = { terms, approved_at: Date.now(), revision: "ref" };
  await assert.rejects(
    adapter.commit({ ...approval, terms: { ...terms, total_minor: 1 } }),
  );
  assert.match(await adapter.commit(approval), /paid x printing/);
  await assert.rejects(adapter.commit(approval));
});
test("Confirm a synthetic reservation only on matching room, price, dates and receipt", async () => {
  const stay = { room: "test", checkIn: "2027-01-15", nights: 1 };
  const adapter = staysSandbox(
    {
      canWrite: () => true,
      api: async () =>
        Response.json({
          rooms: [
            {
              available: true,
              id: "test",
              name: "Room",
              pricePerNight: 160,
              currency: "USD",
            },
          ],
        }),
      writeOnce: async (u, scope, body) => {
        assert.equal(scope, "stays:write");
        assert.deepEqual(body, stay);
        return Response.json(
          { booked: { ...body, id: "STY-TEST", total: 160, currency: "USD" } },
          { status: 201 },
        );
      },
    },
    stay,
  ).adapters[0];
  const terms = await adapter.quote();
  assert.match(await adapter.commit({ terms }), /STY-TEST/);
  await assert.rejects(adapter.commit({ terms: { ...terms, total_minor: 1 } }));
});
