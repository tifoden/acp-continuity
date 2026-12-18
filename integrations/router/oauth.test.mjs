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
