import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { signer, verifier, hash } from "./poppy/session.mjs";
import { metadata } from "./poppy/metadata.mjs";
import { connect } from "./poppy/client.mjs";
import { thread } from "./poppy/conversation.mjs";
const clientId = "https://agent.example/poppy/agent.json",
  issuer = "https://shop.example",
  url = issuer + "/api/check?q=1";
const { privateKey: key, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
});
const { crv, kty, x, y } = publicKey.export({ format: "jwk" });
const root = { crv, kty, x, y, kid: hash(JSON.stringify({ crv, kty, x, y })) };
const check = () => verifier({ clientId, issuer, keys: [root] });
test("Publish only the public coordinates, never arbitrary binding fields", async () => {
  const env = {
    POPPY_PUBLIC_JWK: JSON.stringify({ ...root, d: "do-not-include" }),
  };
  const doc = await metadata(new Request(clientId), env).json();
  assert.equal(doc.client_id, clientId);
  assert.deepEqual(
    (await metadata(new Request(doc.jwks_uri), env).json()).keys,
    [{ ...root, alg: "ES256", use: "sig" }],
  );
});
test("Verify delegation, request, access token, replay and termination", () => {
  const s = signer(key, clientId, issuer),
    v = check(),
    req = { method: "GET", url, token: "abc", tokenClient: clientId };
  const proof = s.proof("GET", url, "abc");
  for (const changed of [
    { method: "POST" },
    { url: issuer + "/else" },
    { token: "def" },
    { token: null },
    { tokenClient: issuer },
  ])
    assert.throws(
      () => v.verify(proof, { ...req, ...changed }),
      /invalid_session/,
    );
  const parts = proof.split(".");
  parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1);
  assert.throws(() => v.verify(parts.join("."), req));
  const claims = v.verify(proof, req);
  assert.equal(claims.htu, issuer + "/api/check");
  assert.throws(() => v.verify(proof, req), /invalid_session/);
  v.end(claims.sid);
  assert.throws(
    () => v.verify(s.proof("GET", url, "abc"), req),
    /session_ended/,
  );
  s.reset();
  const next = v.verify(s.proof("GET", url), { method: "GET", url });
  assert.equal(next.sub, claims.sub);
  assert.notEqual(next.sid, claims.sid);
});
test("Events commit in order, deduplicate after expired cursor and skip future types", async () => {
  const page = (events, has_more) =>
    Response.json({
      events,
      conversation_id: "conv",
      cursor: events.at(-1).id,
      has_more,
      closed: false,
    });
  const a = { type: "message", id: "a" },
    b = { type: "future", id: "b" },
    c = { type: "authorization", id: "c" };
  const calls = [
    () => {
      throw Object.assign(Error(), { code: "cursor_expired" });
    },
    () => page([a, b], true),
    () => page([c], false),
    () => page([c], false),
  ];
  const t = thread(issuer, async () => calls.shift()()).resume("conv", {
    cursor: "a",
    seen: ["a"],
  });
  await assert.rejects(
    t.read(() => {
      throw Error("host failure");
    }),
    /host failure/,
  );
  assert.equal(t.checkpoint().cursor, "b");
  const events = [];
  await t.read((e) => events.push(e));
  assert.deepEqual(events, [c]);
  assert.throws(() => thread(issuer, () => {}).resume("../bad"));
});
test("SSE reconnect, transient deltas, unknown frames and JSON fallback", async () => {
  const frames =
    'event: working\ndata: {"working":true}\r\n\r\nevent: text-delta\ndata: {"text":"한"}\n\nevent: future\ndata: unknown\n\nid: evt\ndata: {"type":"state","id":"evt"}\n\n';
  let n = 0;
  const t = thread(issuer, async (u, { headers }) => {
    if (n++) {
      assert.equal(headers["Last-Event-ID"], "evt");
      return Response.json({
        conversation_id: "conv",
        events: [],
        cursor: "evt",
        has_more: false,
        closed: true,
      });
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          for (const byte of new TextEncoder().encode(frames))
            controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  }).resume("conv");
  const got = [];
  await t.read((e) => got.push(e.type), {
    stream: true,
    transient: (k) => got.push(k),
  });
  assert.deepEqual(got, ["working", "text-delta", "state", "reset"]);
  assert.ok((await t.read(() => {}, { stream: true })).closed);
});
test("Only pinned APIs get proofs. Bind approved wire bytes to a verified session", async (t) => {
  const v = check();
  let last,
    attempt = 0;
  t.mock.method(globalThis, "fetch", async (dest, init) => {
    assert.equal(init.redirect, "error");
    if (dest.endsWith("poppy.json"))
      return Response.json({
        protocol_version: "1.0",
        organization: { domain: "shop.example" },
        extensions: { operations: [{ version: "3" }] },
      });
    assert.equal(dest, url);
    const claims = v.verify(init.headers["Poppy-Session"], {
      method: init.method,
      url,
    });
    if (!attempt++) {
      last = claims.sid;
      return Response.json({ error: "session_ended" }, { status: 400 });
    }
    assert.notEqual(claims.sid, last);
    assert.equal(init.headers["Poppy-Extensions"], '"operations";v="3"');
    if (init.method === "POST") {
      assert.equal(init.body, '{ "n": 2 }');
      assert.match(init.headers["Poppy-Approval"], /revision="r1"/);
    }
    return Response.json({ ok: true });
  });
  const c = await connect({
    origin: issuer,
    key,
    clientId,
    apis: [url],
    extensions: ["operations"],
  });
  assert.throws(() => c.api(issuer + "/oauth"));
  await c.api(url);
  const operation = {
    operation_id: "o1",
    revision: "r1",
    terms: { n: 2 },
    expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const bridge = c.operation({
    operationId: "o1",
    url,
    method: "POST",
    body: '{ "n": 2 }',
    load: async () => ({ error: "approval_required", operation }),
    receipt: (r) => r.json(),
  });
  const { terms } = await bridge.preflight({ company_operation: "o1" });
  assert.ok(
    (await bridge.execute(terms, { approved_at: Date.now(), revision: "ref" }))
      .ok,
  );
  assert.equal(attempt, 3);
});
test("Device sign-in pins the link, keeps the device secret out of UI and backs off", async (t) => {
  let time = 1000000,
    attempt = 0;
  t.mock.method(Date, "now", () => time);
  t.mock.method(globalThis, "fetch", async (dest, init) => {
    if (dest.endsWith("poppy.json"))
      return Response.json({
        protocol_version: "1.0",
        organization: { domain: "shop.example" },
        auth: { issuer },
      });
    if (dest.endsWith("oauth-authorization-server"))
      return Response.json({
        issuer,
        device_authorization_endpoint: issuer + "/device",
        token_endpoint: issuer + "/token",
      });
    assert.ok(init.body.get("client_assertion"));
    if (dest.endsWith("/device"))
      return Response.json({
        verification_uri: issuer + "/verify",
        device_code: "private",
        user_code: "shown",
        expires_in: 120,
      });
    assert.equal(init.body.get("device_code"), "private");
    if (!attempt++)
      return Response.json({ error: "slow_down" }, { status: 400 });
    return Response.json({ access_token: "ok", token_type: "Bearer" });
  });
  const c = await connect({ origin: issuer, key, clientId });
  const device = await c.device("read");
  assert.ok(!JSON.stringify(device).includes("private"));
  await assert.rejects(device.poll(), /too soon/);
  time = device.retryAt;
  assert.equal(await device.poll(), false);
  assert.equal(device.retryAt - time, 10000);
  time = device.retryAt;
  assert.equal(await device.poll(), true);
  await assert.rejects(device.poll(), /ended/);
});
test("Bind callback to issuer, redirect, state, PKCE and one use", async (t) => {
  let challenge;
  t.mock.method(globalThis, "fetch", async (dest, init) => {
    if (dest.endsWith("poppy.json"))
      return Response.json({
        protocol_version: "1.0",
        organization: { domain: "shop.example" },
        auth: { issuer },
      });
    if (dest.endsWith("oauth-authorization-server"))
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
      });
    assert.equal(hash(init.body.get("code_verifier")), challenge);
    assert.ok(!init.headers?.["Poppy-Session"]);
    return Response.json({ access_token: "ok", token_type: "Bearer" });
  });
  const c = await connect({ origin: issuer, key, clientId });
  const redirect = "https://agent.example/callback",
    flow = c.signIn(redirect, "read");
  const params = new URL(flow.url).searchParams;
  challenge = params.get("code_challenge");
  const callback =
    redirect + "?code=example&state=" + params.get("state") + "&iss=" + issuer;
  for (const bad of [
    callback.replace(issuer, clientId),
    callback.replace("state=", "state=bad"),
    callback + "&code=x",
    callback.replace("callback", "wrong"),
  ])
    assert.throws(() => flow.finish(bad));
  await flow.finish(callback);
  assert.throws(() => flow.finish(callback));
});
test("Separate direct thread, explicit handoff cancellation and stable message ID", async () => {
  const sent = [];
  const parent = thread(issuer, async (url, { body }) => {
    sent.push([url, body]);
    return Response.json({ conversation_id: "direct" });
  }).resume("parent");
  await parent.handoff();
  await parent.cancel();
  assert.ok(sent[1][0].endsWith("/parent/handoff/cancel"));
  const human = await parent.acceptUserRequest("invite");
  assert.equal(sent[2][1].user_requested_event_id, "invite");
  assert.ok(!human.acceptUserRequest);
  await human.send("Host-provided human input", "stable");
  await parent.send("Agent input");
  assert.equal(sent[3][1].message.author.type, "human");
  assert.equal(sent[3][1].id, "stable");
  assert.equal(sent[4][1].message.author.type, "agent");
});
