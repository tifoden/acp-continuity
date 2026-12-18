import test from "node:test";
import assert from "node:assert/strict";
import { serve } from "./server.mjs";
const base = "https://example.org";
const env = {
  OAUTH_ORIGIN: base,
  OAUTH_CLIENT: "abc",
  OAUTH_SECRET: "example",
  OAUTH_OWNER: "123",
  OAUTH_SESSION: "s".repeat(64),
  OWNER_HASH: "a".repeat(64),
  HOME_HASH: "b".repeat(64),
  BOT: "c".repeat(64),
};
const routes = [
  {
    personal: true,
    enabled: true,
    transport: "inbox",
    provider: "demo",
    receiver: "BOT",
    effect: "read",
  },
];
const run = (path, headers = {}, body) =>
  serve(
    new Request(base + path, { headers, method: body ? "POST" : "GET", body }),
    env,
    routes,
    () => ({ items: [] }),
  );
test("OAuth login binds owner, browser, origin and PKCE without a bearer", async (t) => {
  const start = await run("/oauth/start");
  const url = new URL(start.headers.get("location"));
  const flow = start.headers.get("set-cookie").split(";")[0];
  const path = "/oauth/callback?code=a&state=" + url.searchParams.get("state");
  assert.equal((await run(path)).status, 403);
  assert.equal((await run(path + "b", { cookie: flow })).status, 403);
  let id = 456;
  t.mock.method(globalThis, "fetch", async (urlString, opts) => {
    if (urlString.endsWith("access_token")) {
      const v = opts.body.get("code_verifier");
      const challenge = Buffer.from(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
      ).toString("base64url");
      assert.equal(url.searchParams.get("code_challenge"), challenge);
      return Response.json({ access_token: "ephemeral" });
    }
    return Response.json({ id });
  });
  assert.equal((await run(path, { cookie: flow })).status, 403);
  id = 123;
  const r = await run(path, { cookie: flow });
  const cookie = r.headers.getSetCookie()[1].split(";")[0];
  assert.match(r.headers.getSetCookie()[1], /Secure; HttpOnly/);
  const headers = {
    cookie,
    Origin: base,
    "Content-Type": "application/json",
    "X-ACP-Review": "1",
  };
  const body = JSON.stringify({ op: "inspect", provider: "demo" });
  assert.equal((await run("/owner", headers, body)).status, 200);
  for (const change of [
    { cookie: cookie + "a" },
    { Origin: "https://other.example" },
    { "X-ACP-Review": "0" },
  ])
    assert.notEqual(
      (await run("/owner", { ...headers, ...change }, body)).status,
      200,
    );
  const html = await (await run("/review", { cookie })).text();
  assert.match(html, /<option>demo/);
  assert.doesNotMatch(html, /Owner key/);
  assert.match(await (await run("/review")).text(), /Sign in with GitHub/);
  assert.match(
    (await run("/oauth/logout", headers, "{}")).headers.get("set-cookie"),
    /Max-Age=0/,
  );
});

test("session can release only an exact pending read and consumes a single result", async (t) => {
  const { transition } = await import("./inbox.mjs");
  const { createHash } = await import("node:crypto");
  const token = "a1".repeat(32),
    home = "a2".repeat(32);
  const digest = (k) => createHash("sha256").update(k).digest("hex");
  const local = { ...env, BOT: digest(token), HOME_HASH: digest(home) };
  const routesHere = [
    {
      ...routes[0],
      capability: "public.lookup",
      pattern: "text",
      validate: "plain",
    },
  ];
  const state = { jobs: [] };
  const send = async (path, headers, data) => {
    const r = await serve(
      new Request(base + path, {
        headers: { "Content-Type": "application/json", ...headers },
        method: "POST",
        body: JSON.stringify(data),
      }),
      local,
      routesHere,
      (_, op, d) => transition(state, op, d),
      0,
    );
    return r.json();
  };
  const bot = { Authorization: "Bearer " + token };
  const mcp = async (method, params) =>
    (
      await send(
        "/mcp",
        { Authorization: "Bearer " + home },
        { id: 1, jsonrpc: "2.0", method, params },
      )
    ).result;
  await send("/inventory", bot, {
    tools: [
      {
        account: "default",
        connector: "files",
        action: "lookup",
        output: "count",
        effect: "read",
      },
    ],
  });
  const start = await run("/oauth/start");
  const flow = start.headers.get("set-cookie").split(";")[0];
  const url = new URL(start.headers.get("Location"));
  t.mock.method(globalThis, "fetch", async (uri) =>
    Response.json(
      uri.endsWith("access_token")
        ? { access_token: "ephemeral" }
        : { id: 123 },
    ),
  );
  const res = await run(
    "/oauth/callback?code=sample&state=" + url.searchParams.get("state"),
    { cookie: flow },
  );
  const session = res.headers.getSetCookie()[1].split(";")[0];
  const owner = (data) =>
    send(
      "/owner",
      { Origin: base, cookie: session, "X-ACP-Review": "1" },
      { provider: "demo", ...data },
    );
  const {
    items: [{ key }],
  } = await owner({ op: "inspect" });
  await owner({ op: "publish", key });
  const { name } = (await mcp("tools/list", {})).tools.find((t) =>
    t.name.startsWith("acp_private_"),
  );
  const invoke = async (name, args) =>
    JSON.parse(
      (await mcp("tools/call", { name, arguments: args })).content[0].text,
    );
  const { job, status } = await invoke(name, { subject: "project" });
  assert.equal(status, "approval_required");
  assert.equal((await send("/claim", bot, {})).status, "empty");
  assert.equal((await owner({ op: "approve", key, job })).status, "queued");
  assert.equal((await send("/claim", bot, {})).job, job);
  await send("/complete", bot, { job, answer: "2" });
  assert.equal((await invoke("acp_result", { job })).answer, "2");
  assert.equal((await invoke("acp_result", { job })).status, "expired");
});

test("Workers OAuth requests never follow upstream redirects", async (t) => {
  const start = await run("/oauth/start");
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const state = new URL(start.headers.get("location")).searchParams.get(
    "state",
  );
  const calls = t.mock.method(globalThis, "fetch", async (_, init) => {
    assert.equal(init.redirect, "manual");
    return Response.redirect("https://untrusted.example/", 307);
  });
  assert.equal(
    (await run("/oauth/callback?code=example&state=" + state, { cookie }))
      .status,
    503,
  );
  assert.equal(calls.mock.callCount(), 1);
});
