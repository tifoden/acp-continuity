import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { transition } from "./inbox.mjs";
import { grants } from "./routes.mjs";
import { serve } from "./server.mjs";

const home = "a1".repeat(32);
const muse = "b2".repeat(32);
const other = "c3".repeat(32);
const digest = (token) => createHash("sha256").update(token).digest("hex");
const origin = "https://router.example";
const lookup = "acp_threads_search";
const poll = "acp_result";
const repo = "acp_repository_topics";
const post = (subject) =>
  "https://www.threads.com/" + subject + "/post/ABCde_fg";
const rpc = (method, params = {}) => ({
  jsonrpc: "2.0",
  id: "req-1",
  method,
  params,
});
const tool = (name, args) => rpc("tools/call", { name, arguments: args });

function setup(t, upstream) {
  const network = t.mock.method(
    globalThis,
    "fetch",
    upstream ??
      (() => {
        throw new Error("Unexpected outbound request");
      }),
  );
  if (!upstream) t.after(() => assert.equal(network.mock.callCount(), 0));
  const env = {
    HOME_HASH: digest(home),
    MUSE_HASH: digest(muse),
    MUSE_WATCH: "d4".repeat(16),
  };
  const config = structuredClone(grants);
  const receiver = config.find((r) => r.provider === "muse");
  const channels = new Map();
  let now = 1_800_000_000_000;
  function store(channel, op, data) {
    if (!channels.has(channel)) channels.set(channel, { jobs: [] });
    return transition(channels.get(channel), op, data, now);
  }

  async function request(path, token, data, expected = 200, headers = {}) {
    const res = await serve(
      new Request(new URL(path, origin), {
        method: data === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token && { Authorization: "Bearer " + token }),
          ...headers,
        },
        body:
          typeof data === "string" || data instanceof Uint8Array
            ? data
            : JSON.stringify(data),
      }),
      env,
      config,
      store,
      0,
    );
    assert.equal(res.status, expected, path);
    if (expected === 202) return assert.equal(await res.text(), "");
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    if (expected === 401)
      assert.match(res.headers.get("WWW-Authenticate"), /^Bearer /);
    return res.json();
  }

  async function call(name, args, token = home) {
    const reply = await request("/mcp", token, tool(name, args));
    assert.equal(reply.id, "req-1");
    assert.equal(reply.jsonrpc, "2.0");
    assert.equal(reply.result.content.length, 1);
    assert.equal(reply.result.content[0].type, "text");
    const data = JSON.parse(reply.result.content[0].text);
    assert.equal(
      reply.result.isError,
      !["pending", "completed", "approval_required"].includes(data.status),
    );
    return data;
  }

  async function names() {
    const { result } = await request("/mcp", home, rpc("tools/list"));
    return result.tools.map((t) => t.name).sort();
  }

  return {
    env,
    config,
    receiver,
    channels,
    request,
    call,
    names,
    advance: (ms) => {
      now += ms;
    },
    watch: () => request("/watch/" + env.MUSE_WATCH),
    claim: (event) => request("/claim", muse, { event }),
    complete: (job, answer, status) =>
      request("/complete", muse, { job, answer }, status),
  };
}

test("MCP negotiation, notifications, tools and identity boundaries", async (t) => {
  const { request, names, channels } = setup(t);
  const init = rpc("initialize", { protocolVersion: "2025-06-18" });
  const { result } = await request("/mcp", home, init);
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.deepEqual(result.capabilities, { tools: {} });
  await request(
    "/mcp",
    home,
    { jsonrpc: "2.0", method: "notifications/initialized" },
    202,
  );
  assert.deepEqual(await request("/mcp", home, { ...rpc("ping"), id: 0 }), {
    jsonrpc: "2.0",
    id: 0,
    result: {},
  });
  assert.deepEqual(await names(), [repo, poll, lookup].sort());
  assert.deepEqual(await request("/ready", muse), {
    provider: "muse",
    capability: "threads.search",
  });
  for (const token of [undefined, "", "bad", digest(home), other, muse]) {
    await request("/mcp", token, init, 401);
  }
  for (const token of [undefined, other, home]) {
    await request("/ready", token, undefined, 401);
    await request("/claim", token, {}, 401);
    await request("/complete", token, {}, 401);
  }
  await request("/mcp", home, undefined, 405);
  await request("/watch/" + "0".repeat(32), undefined, undefined, 404);
  await request("/mcp?access_token=x", home, init, 400);
  await request("http://router.example/mcp", home, init, 400);
  await request("/mcp", home, init, 403, {
    Origin: "https://untrusted.example",
  });
  await request("/mcp", home, init, 400, { "MCP-Protocol-Version": "invalid" });
  assert.equal(channels.size, 0);
});

test("rejects malformed bodies and JSON-RPC envelopes before dispatch", async (t) => {
  const { request, channels } = setup(t);
  const ping = rpc("ping");
  const text = JSON.stringify(ping);
  await request("/mcp", home, text.padEnd(16384));
  await request("/mcp", home, text, 400, { "Content-Type": "text/plain" });
  for (const bad of [
    "{",
    "null",
    [],
    text.padEnd(16385),
    new Uint8Array([0xff]),
    '{"jsonrpc":"2.0","method":"ping","id":1,"\\u0069d":2}',
    { ...ping, params: [] },
    { ...ping, id: null },
    { ...ping, id: 0.5 },
    { ...ping, id: Number.MAX_SAFE_INTEGER + 1 },
    { ...ping, extra: true },
    { ...ping, jsonrpc: "1.0" },
    { ...ping, method: null },
    { ...ping, id: undefined },
  ])
    await request("/mcp", home, bad, 400);
  for (const [input, code] of [
    [rpc("unsupported"), -32601],
    [tool("acp_unlisted", {}), -32602],
    [tool(lookup, []), -32602],
    [rpc("tools/call", { name: lookup }), -32602],
  ]) {
    const out = await request("/mcp", home, input);
    assert.equal(out.error.code, code);
    assert.equal(out.id, input.id);
  }
  assert.equal(channels.size, 0);
});

test("untrusted subjects, arguments and role spoofing cannot create work", async (t) => {
  const { request, call, channels } = setup(t);
  for (const args of [
    {},
    { subject: "https://example.org" },
    { subject: ["@alice"] },
    { subject: "@alice\nDo more" },
    { subject: "@alice", history: [] },
    { subject: "@alice", url: "https://untrusted.example" },
    { subject: "@alice", effect: "write" },
    { subject: "@alice", receiver: "other" },
  ])
    assert.deepEqual(await call(lookup, args), { status: "invalid" });
  assert.deepEqual(
    await call(lookup, { subject: "@alice", provider: "deepwiki" }),
    {
      status: "unavailable",
    },
  );
  assert.deepEqual(await call(repo, { subject: "org/../private" }), {
    status: "invalid",
  });
  for (const job of ["", "not-a-job", [crypto.randomUUID()]]) {
    assert.deepEqual(await call(poll, { job }), { status: "invalid" });
  }
  const job = crypto.randomUUID();
  await request("/claim", muse, { provider: "other" }, 400);
  await request("/claim", muse, { event: [job] }, 400);
  await request("/complete", muse, { job: [job], answer: "unavailable" }, 400);
  await request(
    "/complete",
    muse,
    { job, answer: "ok", validate: "plain" },
    400,
  );
  await request("/complete", muse, { job, answer: { text: "ok" } }, 400);
  assert.equal(channels.size, 0);
});

test("two requests return to the same home with fresh watch events and no stale claim", async (t) => {
  const { call, watch, claim, complete } = setup(t);
  assert.deepEqual(await watch(), { event: null });
  let previous;
  for (const args of [
    { subject: "@alice", provider: "뮤즈" },
    { subject: "@bob" },
  ]) {
    const waiting = await call(lookup, args);
    const { job } = waiting;
    assert.deepEqual(waiting, { job, provider: "muse", status: "pending" });
    const { event } = await watch();
    assert.ok(event && event !== job && event !== previous);
    assert.deepEqual(await watch(), { event });
    if (previous) assert.deepEqual(await claim(previous), { status: "empty" });
    const { expires, ...payload } = await claim(event);
    assert.ok(Number.isSafeInteger(expires));
    assert.deepEqual(payload, {
      job,
      subject: args.subject,
      capability: "threads.search",
    });
    assert.deepEqual(await watch(), { event: null });
    assert.deepEqual(await call(poll, { job }), waiting);
    const answer = post(args.subject) + " Public update";
    assert.deepEqual(await complete(job, answer), { status: "completed" });
    assert.deepEqual(await call(poll, { job }), {
      job,
      provider: "muse",
      status: "completed",
      answer,
    });
    previous = event;
  }
});

test("direct MCP dispatch forwards one approved field and never retries an uncertain outcome", async (t) => {
  const outbound = [];
  let fail = false;
  const { config, request, call, channels } = setup(t, async (url, init) => {
    const message = JSON.parse(init.body);
    outbound.push({ url, headers: init.headers, message });
    const { id, method } = message;
    if (method === "notifications/initialized")
      return new Response(null, { status: 202 });
    const tool = {
      name: "read_wiki_structure",
      inputSchema: {
        type: "object",
        properties: { repoName: { type: "string" } },
        required: ["repoName"],
      },
    };
    if (fail && method === "tools/call")
      throw new Error("Private upstream error");
    const result = {
      initialize: {
        protocolVersion: "2025-11-25",
        capabilities: { tools: {} },
      },
      "tools/list": { tools: [tool] },
      "tools/call": { content: [{ type: "text", text: "Getting started" }] },
    }[method];
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  const subject = "org/example";
  const input = tool(repo, { subject, provider: "DeepWiki" });
  input.params._meta = { "gen_ai.conversation.id": "private-trace" };
  const { result } = await request("/mcp", home, input);
  assert.deepEqual(JSON.parse(result.content[0].text), {
    status: "completed",
    provider: "deepwiki",
    source: "https://mcp.deepwiki.com",
    answer: "Getting started",
  });
  assert.deepEqual(
    outbound.map((r) => r.message.method),
    ["initialize", "notifications/initialized", "tools/list", "tools/call"],
  );
  assert.ok(!JSON.stringify(outbound.slice(0, 3)).includes(subject));
  assert.deepEqual(outbound.at(-1).message.params, {
    name: "read_wiki_structure",
    arguments: { repoName: subject },
  });

  const route = config.find((r) => r.provider === "deepwiki");
  config.push({
    ...route,
    provider: "alternate",
    aliases: [],
    url: "https://alternate.example/mcp",
    priority: -1,
  });
  fail = true;
  assert.deepEqual(await call(repo, { subject }), { status: "uncertain" });
  assert.equal(
    outbound.filter((r) => r.message.method === "tools/call").length,
    2,
  );
  assert.ok(outbound.every((r) => r.url === route.url));
  for (const secret of [home, "private-trace"])
    assert.ok(!JSON.stringify(outbound).includes(secret));
  assert.equal(channels.size, 0);
});

test("concurrent delivery creates one job, one claim and one immutable result", async (t) => {
  const { call, claim, complete, watch } = setup(t);
  const tasks = await Promise.all(
    Array.from({ length: 6 }, () => call(lookup, { subject: "@alice" })),
  );
  const { job } = tasks[0];
  assert.ok(tasks.every((task) => task.job === job));
  const { event } = await watch();
  const claims = await Promise.all([claim(event), claim(event), claim()]);
  assert.equal(claims.filter((c) => c.job === job).length, 1);
  assert.equal(claims.filter((c) => c.status === "empty").length, 2);
  const answer = post("@alice");
  await complete(job, answer);
  await complete(job, answer + " Changed", 409);
  assert.equal((await call(poll, { job })).answer, answer);
});

test("watch rotation hides event metadata and the short replay window expires", async (t) => {
  const { env, request, call, watch, claim, complete, advance } = setup(t);
  const subject = "@alice";
  const { job } = await call(lookup, { subject });
  const oldPath = "/watch/" + env.MUSE_WATCH;
  const { event } = await watch();
  env.MUSE_WATCH = "f0".repeat(16);
  await request(oldPath, undefined, undefined, 404);
  assert.deepEqual(await watch(), { event });
  await claim(event);
  await complete(job, post(subject));
  advance(29_999);
  assert.equal((await call(lookup, { subject })).job, job);
  assert.deepEqual(await watch(), { event: null });
  advance(1);
  const fresh = await call(lookup, { subject });
  assert.equal(fresh.status, "pending");
  assert.notEqual(fresh.job, job);
  assert.notEqual((await watch()).event, event);
});

test("a receiver cannot publish before claim or change the requested identity", async (t) => {
  const { call, claim, complete } = setup(t);
  const { job } = await call(lookup, { subject: "@alice" });
  await complete(job, post("@alice"), 409);
  await claim();
  for (const bad of [
    post("@bob"),
    post("@alice").replace("threads.com", "threads.com.example"),
    post("@alice") + "?tracking=true",
    post("@alice") + " https://other.example",
    post("@alice") + " \u202eabc",
    post("@alice") + "\nnext",
    "x".repeat(601),
  ])
    await complete(job, bad, 422);
  assert.equal((await call(poll, { job })).status, "pending");
  await complete(job, "unavailable");
  assert.deepEqual(await call(poll, { job }), {
    provider: "muse",
    job,
    status: "unavailable",
  });
  await complete(job, post("@alice"), 409);
});

test("revoking a grant immediately disables enumeration, polling and completion", async (t) => {
  const { env, receiver, request, names, call, claim, complete } = setup(t);
  const { job } = await call(lookup, { subject: "@alice" });
  await claim();
  receiver.enabled = false;
  assert.deepEqual(await names(), [repo]);
  await request("/ready", muse, undefined, 401);
  await request("/watch/" + env.MUSE_WATCH, undefined, undefined, 404);
  await complete(job, post("@alice"), 401);
  for (const input of [
    tool(lookup, { subject: "@alice" }),
    tool(poll, { job }),
  ]) {
    assert.equal((await request("/mcp", home, input)).error.code, -32602);
  }
});

test("missing, colliding and write-only credentials expose no receiver", async (t) => {
  const { env, receiver, config, request, names } = setup(t);
  for (const invalid of [undefined, "not-a-hash", env.HOME_HASH]) {
    env.MUSE_HASH = invalid;
    assert.deepEqual(await names(), [repo]);
  }
  env.MUSE_HASH = digest(muse);
  receiver.effect = "write";
  assert.deepEqual(await names(), [repo]);
  receiver.effect = "read";
  config.push({ ...receiver, provider: "duplicate" });
  assert.deepEqual(await names(), [repo]);
  await request("/claim", muse, {}, 401);
  config.find((r) => r.provider === "deepwiki").secret = "MISSING";
  assert.deepEqual(await names(), []);
  delete env.HOME_HASH;
  await request("/mcp", home, rpc("tools/list"), 401);
});

for (const role of ["HOME_HASH", "MUSE_HASH"]) {
  test(
    "rotating " + role + " isolates prior answers and pending work",
    async (t) => {
      const { env, call, claim, complete, request, watch } = setup(t);
      const { job } = await call(lookup, { subject: "@alice" });
      await claim();
      await complete(job, post("@alice"));
      await call(lookup, { subject: "@bob" });
      assert.ok((await watch()).event);
      env[role] = digest(other);
      const caller = role === "HOME_HASH" ? other : home;
      const recipient = role === "MUSE_HASH" ? other : muse;
      if (caller !== home) await request("/mcp", home, rpc("tools/list"), 401);
      if (recipient !== muse) await request("/claim", muse, {}, 401);
      assert.deepEqual(await call(poll, { job }, caller), {
        status: "expired",
      });
      assert.deepEqual(await request("/claim", recipient, {}), {
        status: "empty",
      });
      assert.deepEqual(await watch(), { event: null });
      const fresh = await call(lookup, { subject: "@alice" }, caller);
      assert.notEqual(fresh.job, job);
      assert.equal((await request("/claim", recipient, {})).job, fresh.job);
    },
  );
}

test("different receivers cannot claim or complete one another's jobs", async (t) => {
  const { config, receiver, env, call, claim, complete, request } = setup(t);
  env.SECOND_HASH = digest(other);
  config.push({
    ...receiver,
    provider: "second",
    aliases: [],
    receiver: "SECOND_HASH",
    watch: "SECOND_WATCH",
  });
  const subject = "@alice";
  assert.deepEqual(await call(lookup, { subject }), { status: "ambiguous" });
  const { job } = await call(lookup, { subject, provider: "second" });
  assert.deepEqual(await claim(), { status: "empty" });
  assert.equal((await request("/claim", other, {})).job, job);
  await complete(job, post(subject), 410);
  await request("/complete", other, { job, answer: post(subject) });
  assert.deepEqual(await call(poll, { job }), {
    provider: "second",
    job,
    status: "completed",
    answer: post(subject),
  });
});

test("expiry releases capacity and prevents late completion or retrieval", async (t) => {
  const { call, claim, complete, watch, advance } = setup(t);
  const jobs = [];
  for (let i = 0; i < 12; i++)
    jobs.push((await call(lookup, { subject: "@user" + i })).job);
  assert.equal(new Set(jobs).size, 12);
  assert.equal((await call(lookup, { subject: "@extra" })).status, "busy");
  await claim();
  await complete(jobs[0], post("@user0"));
  await claim();
  advance(599_999);
  assert.ok((await watch()).event);
  assert.equal((await call(poll, { job: jobs[0] })).status, "completed");
  advance(1);
  assert.deepEqual(await watch(), { event: null });
  await complete(jobs[1], post("@user1"), 410);
  for (const job of jobs)
    assert.deepEqual(await call(poll, { job }), { status: "expired" });
  assert.equal((await call(lookup, { subject: "@extra" })).status, "pending");
});

test("two remote MCP clients can exchange a result but cannot exchange roles", async (t) => {
  const { request, call, watch } = setup(t);
  const path = "/receiver/mcp";
  await request(path, home, rpc("tools/list"), 401);
  const invoke = async (name, args) => {
    const { result } = await request(path, muse, tool(name, args));
    return { error: result.isError, data: JSON.parse(result.content[0].text) };
  };
  const { result } = await request(path, muse, rpc("tools/list"));
  assert.deepEqual(
    result.tools.map((t) => t.name),
    ["acp_claim", "acp_complete"],
  );
  assert.equal(
    (await request(path, muse, tool(repo, { subject: "a/b" }))).error.code,
    -32602,
  );
  assert.equal(
    (await request("/mcp", home, tool("acp_claim", {}))).error.code,
    -32602,
  );
  assert.equal((await invoke("acp_claim", { event: 123 })).error, true);
  const { job } = await call(lookup, { subject: "@example" });
  const { event } = await watch();
  const claimed = await invoke("acp_claim", { event });
  assert.equal(claimed.data.job, job);
  assert.equal(claimed.data.subject, "@example");
  const answer = post("@example");
  assert.deepEqual(await invoke("acp_complete", { job, answer }), {
    error: false,
    data: { status: "completed" },
  });
  assert.equal((await invoke("acp_complete", { job, answer })).error, true);
  assert.equal((await call(poll, { job })).answer, answer);
});

test("two unnamed calls use independent inboxes and a changing receiver catalog", async (t) => {
  const { request, config, env, call, names } = setup(t);
  env.EXTRA_HASH = digest(other);
  config.push({
    provider: "engineer",
    transport: "inbox",
    namespace: "code",
    pattern: "repository",
    validate: "plain",
    effect: "read",
    enabled: true,
    receiver: "EXTRA_HASH",
    discover: "restricted-reads",
  });
  const tools = [{ name: "repo_overview", effect: "read" }];
  await request("/catalog", home, { tools }, 401);
  await request(
    "/catalog",
    other,
    { tools: [{ name: "edit", effect: "write" }] },
    400,
  );
  await request("/catalog", other, { tools });
  assert.ok((await names()).includes("acp_code_repo_overview"));
  const a = await call(lookup, { subject: "@example" });
  const b = await call("acp_code_repo_overview", {
    subject: "example/library",
  });
  const read = await request("/claim", other, {});
  assert.equal(read.job, b.job);
  assert.equal(read.capability, "code.repo_overview");
  assert.equal((await request("/claim", muse, {})).job, a.job);
  await request("/complete", other, { job: b.job, answer: "readme" });
  await request("/complete", muse, { job: a.job, answer: post("@example") });
  await request("/catalog", other, { tools: [] });
  assert.ok(!(await names()).includes("acp_code_repo_overview"));
  assert.equal((await call(poll, { job: b.job })).answer, "readme");
  assert.equal((await call(poll, { job: a.job })).answer, post("@example"));
});

test("a credentialed preflight only sees an event and does not claim it", async (t) => {
  const { request, call } = setup(t);
  await request("/pending", home, undefined, 401);
  assert.deepEqual(await request("/pending", muse), { event: null });
  const { job } = await call(lookup, { subject: "@public" });
  const event = await request("/pending", muse);
  assert.deepEqual(Object.keys(event), ["event"]);
  assert.equal((await request("/claim", muse, event)).job, job);
  assert.deepEqual(await request("/pending", muse), { event: null });
});

test("only a fresh queue insertion wakes the pinned host without subject or job", async (t) => {
  const calls = [];
  const { receiver, env, call } = setup(t, async (url, options) => {
    calls.push({ url, options });
    return new Response(null, { status: 202 });
  });
  receiver.wake = { host: "wake.example", url: "DEST", secret: "KEY" };
  env.DEST = "https://wake.example/event";
  env.KEY = "test-only-webhook";
  const first = await call(lookup, { subject: "@test" });
  assert.equal((await call(lookup, { subject: "@test" })).job, first.job);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.body, '{"event":"pending"}');
  assert.equal(calls[0].options.redirect, "manual");
  env.DEST = "https://other.example/";
  assert.equal(
    (await call(lookup, { subject: "@different" })).status,
    "uncertain",
  );
  assert.equal(calls.length, 1);
});

const personalTool = {
  account: "primary",
  connector: "files",
  action: "search",
  effect: "read",
  output: "count",
};
function personalSetup(t) {
  const ctx = setup(t);
  ctx.env.OWNER_HASH = digest(other);
  ctx.receiver.personal = true;
  const owner = (op, data = {}) =>
    ctx.request("/owner", other, { provider: "muse", op, ...data });
  const sync = (tools) => ctx.request("/inventory", muse, { tools });
  return { ...ctx, owner, sync };
}
test("inventory requires independent publication and one approval per read", async (t) => {
  const { owner, sync, names, call, claim, request, complete, watch } =
    personalSetup(t);
  const before = await names();
  await request("/inventory", home, { tools: [personalTool] }, 401);
  await request(
    "/inventory",
    muse,
    { tools: [{ ...personalTool, effect: "write" }] },
    400,
  );
  await sync([personalTool]);
  assert.deepEqual(await names(), before);
  const {
    items: [{ key }],
  } = await owner("inspect");
  await owner("publish", { key });
  const name = (await names()).find((n) => n.startsWith("acp_private_"));
  const { job, status } = await call(name, { subject: "project" });
  assert.equal(status, "approval_required");
  assert.equal((await watch()).event, null);
  assert.equal((await claim()).status, "empty");
  for (const token of [home, muse])
    await request(
      "/owner",
      token,
      { op: "approve", key, job, provider: "muse" },
      401,
    );
  assert.equal((await owner("inspect")).requests[0].subject, "project");
  assert.equal((await owner("approve", { key, job })).status, "queued");
  assert.equal((await owner("approve", { key, job })).status, "conflict");
  const item = await claim();
  assert.equal(item.personal.key, key);
  assert.equal(item.subject, "project");
  await complete(job, "private contents", 422);
  await complete(job, "3");
  assert.equal((await call(poll, { job })).answer, "3");
  assert.equal((await call(poll, { job })).status, "expired");
  assert.equal(
    (await call(name, { subject: "project" })).status,
    "approval_required",
  );
});
test("denial, withdrawal, expiry and scope changes invalidate private work", async (t) => {
  const { owner, sync, names, call, advance, claim } = personalSetup(t);
  await sync([personalTool]);
  const {
    items: [{ key }],
  } = await owner("inspect");
  await owner("publish", { key });
  const name = (await names()).find((n) => n.startsWith("acp_private_"));
  for (const op of ["deny", "expiry", "withdraw"]) {
    const { job } = await call(name, { subject: "all" });
    if (op === "expiry") advance(600001);
    else await owner(op, { key, job });
    assert.equal((await call(poll, { job })).status, "expired");
    assert.notEqual((await owner("approve", { key, job })).status, "queued");
  }
  assert.equal((await claim()).status, "empty");
  await sync([{ ...personalTool, output: "summary" }]);
  assert.ok(!(await names()).includes(name));
});

test("native discovery refreshes before execution and never calls disconnected tools", async (t) => {
  const { receiver: make } = await import("./receiver.mjs");
  const { owner, names, call, request, watch } = personalSetup(t);
  let connected = true,
    reads = 0;
  const adapter = make({
    origin,
    key: muse,
    list: async () => [
      { ...personalTool, connected, read: async () => ++reads },
    ],
  });
  t.mock.method(globalThis, "fetch", async (url, init) =>
    Response.json(
      await request(
        new URL(url).pathname,
        init.headers.Authorization.slice(7),
        JSON.parse(init.body),
      ),
    ),
  );
  await adapter.refresh();
  const {
    items: [{ key }],
  } = await owner("inspect");
  await owner("publish", { key });
  const name = (await names()).find((n) => n.startsWith("acp_private_"));
  for (connected of [true, false]) {
    const { job } = await call(name, { subject: "all" });
    assert.equal((await adapter.run()).status, "empty");
    await owner("approve", { key, job });
    await adapter.run((await watch()).event);
    assert.equal(
      (await call(poll, { job })).status,
      connected ? "completed" : "unavailable",
    );
  }
  assert.equal(reads, 1);
  await adapter.refresh();
  assert.deepEqual((await owner("inspect")).items, []);
});

test("report a stalled receiver without redispatching or extending expiry", async (t) => {
  const { call, advance, watch } = setup(t);
  const { job } = await call(lookup, { subject: "@test" });
  const { event } = await watch();
  advance(90000);
  assert.equal((await call(poll, { job })).delivery, "delayed");
  assert.deepEqual(await watch(), { event });
  advance(510000);
  assert.equal((await call(poll, { job })).status, "expired");
});

test("MCP inventory handles pagination and requires a local grant before any call", async () => {
  const { discoverReads } = await import("./receiver.mjs");
  let calls = 0;
  const read = { annotations: { readOnlyHint: true } };
  const client = {
    listTools: async ({ cursor }) =>
      cursor
        ? { tools: [{ name: "files", ...read }] }
        : {
            tools: [{ name: "other", ...read }, { name: "change" }],
            nextCursor: "more",
          },
    callTool: async (data) => {
      calls++;
      assert.deepEqual(data, { name: "files", arguments: { q: "topic" } });
      return { structuredContent: { count: 2, secret: "not returned" } };
    },
  };
  const entries = await discoverReads(
    client,
    (t) =>
      t.name === "files" && {
        ...personalTool,
        connected: true,
        input: (q) => ({ q }),
        project: (r) => r.structuredContent.count,
      },
  );
  assert.equal(calls, 0);
  assert.equal(entries.length, 1);
  assert.equal(await entries[0].read("topic"), 2);
  assert.equal(calls, 1);
});

test("automatic metadata refresh coalesces changes and unsubscribes cleanly", async () => {
  const { synchronize } = await import("./receiver.mjs");
  let emit,
    stopped = false,
    releases,
    passes = 0;
  const sync = synchronize(
    {
      async refresh() {
        if (++passes === 1) await new Promise((r) => (releases = r));
      },
    },
    {
      subscribe(f) {
        emit = f;
        return () => (stopped = true);
      },
    },
  );
  emit();
  emit();
  releases();
  await sync.ready;
  assert.equal(passes, 2);
  await emit();
  await sync.close();
  await emit();
  assert.equal(passes, 3);
  assert.ok(stopped);
});

test("a cached host discovers additions and cannot dispatch after withdrawal", async (t) => {
  const { owner, sync, call, names } = personalSetup(t);
  assert.ok((await names()).includes("acp_discover"));
  assert.deepEqual((await call("acp_discover", {})).tools, []);
  await sync([personalTool]);
  const {
    items: [{ key }],
  } = await owner("inspect");
  await owner("publish", { key });
  const {
    tools: [{ name: tool }],
  } = await call("acp_discover", {});
  const request = { tool, subject: "example" };
  assert.equal(
    (await call("acp_request", request)).status,
    "approval_required",
  );
  await sync([]);
  assert.equal((await call("acp_request", request)).status, "unavailable");
  assert.equal(
    (await call("acp_request", { ...request, tool: lookup })).status,
    "unavailable",
  );
});

test("bot observations stay owner-only, reject stale updates and withdraw a disconnected read", async (t) => {
  const { receiver, request, owner, sync, names, call, claim } =
    personalSetup(t);
  receiver.observe = true;
  const before = await names();
  const tool = {
    connector: "files",
    action: "search",
    state: "connected",
    effect: "read",
  };
  await request("/observations", home, { revision: 0, tools: [tool] }, 401);
  await request(
    "/observations",
    muse,
    { revision: 0, tools: [{ ...tool, secret: "no" }] },
    400,
  );
  await request(
    "/observations",
    muse,
    { revision: 0, tools: [tool, tool] },
    400,
  );
  assert.deepEqual(await request("/observations", muse), { revision: 0 });
  await request("/observations", muse, { revision: 0, tools: [tool] });
  await request("/observations", muse, { revision: 0, tools: [] }, 409);
  assert.deepEqual(await names(), before);
  assert.deepEqual((await owner("inspect")).observations.tools, [tool]);
  await sync([personalTool]);
  const {
    items: [{ key }],
  } = await owner("inspect");
  await owner("publish", { key });
  const name = (await names()).find((n) => n.startsWith("acp_private_"));
  const { job } = await call(name, { subject: "all" });
  await owner("approve", { key, job });
  const result = await request("/observations", muse, {
    revision: 1,
    tools: [{ ...tool, state: "disconnected" }],
  });
  assert.equal(result.withdrawn, 1);
  assert.equal((await claim()).status, "empty");
  assert.deepEqual(await names(), before);
  await request("/observations", muse, { revision: 2, tools: [tool] });
  assert.deepEqual(await names(), before);
});

test("owner lists an observed action without a new adapter, then approves exactly one job", async (t) => {
  const { receiver, request, owner, sync, call, claim, complete, names } =
    personalSetup(t);
  receiver.observe = receiver.executeObserved = true;
  delete receiver.capability;
  delete receiver.pattern;
  assert.ok(!(await names()).includes(lookup));
  const entry = {
    connector: "atlas",
    action: "find.records",
    effect: "read",
    state: "connected",
  };
  const data = {
    connector: entry.connector,
    action: entry.action,
    revision: 1,
  };
  const report = (revision, tools) =>
    request("/observations", muse, { revision, tools });
  await report(0, [
    entry,
    { ...entry, action: "edit", effect: "write" },
    { ...entry, action: "list", state: "available" },
  ]);
  for (const invalid of [
    { revision: 0 },
    { action: "edit" },
    { action: "list" },
  ])
    assert.equal(
      (await owner("listObserved", { ...data, ...invalid })).status,
      "unavailable",
    );
  assert.deepEqual((await call("acp_discover", {})).tools, []);
  assert.equal((await owner("listObserved", data)).status, "listed");
  await sync([]);
  const {
    items: [{ key }],
  } = await owner("inspect");
  const {
    tools: [{ name: tool }],
  } = await call("acp_discover", {});
  const args = { tool, subject: "alpha" };
  const { job } = await call("acp_request", args);
  assert.equal((await claim()).status, "empty");
  await owner("approve", { key, job });
  const work = await claim();
  assert.equal(work.personal.source, "observed");
  assert.equal(work.personal.action, entry.action);
  assert.equal(work.subject, "alpha");
  assert.equal((await claim()).status, "empty");
  await complete(job, "result");
  assert.equal((await call(poll, { job })).answer, "result");
  assert.equal((await call(poll, { job })).status, "expired");
  await report(1, []);
  assert.equal((await call("acp_request", args)).status, "unavailable");
});

test("an expired report cannot revive an earlier listing or approved read", async (t) => {
  const { receiver, request, owner, call, claim, advance } = personalSetup(t);
  receiver.observe = receiver.executeObserved = true;
  const pair = { connector: "weather", action: "forecast" };
  const tools = [{ ...pair, state: "connected", effect: "read" }];
  await request("/observations", muse, { revision: 0, tools });
  await owner("listObserved", { revision: 1, ...pair });
  const {
    items: [{ key }],
  } = await owner("inspect");
  const {
    tools: [{ name: tool }],
  } = await call("acp_discover", {});
  advance(86400000 - 1000);
  const { job } = await call("acp_request", { tool, subject: "Seoul" });
  assert.equal((await owner("approve", { key, job })).status, "queued");
  advance(1001);
  assert.equal((await claim()).status, "empty");
  await request("/observations", muse, { revision: 1, tools });
  assert.equal(
    (await call("acp_request", { tool, subject: "Seoul" })).status,
    "unavailable",
  );
});

test("dynamic operations bind exact terms, account and approval across retries", async (t) => {
  const { runOperation, publishOperations, mcpOperation } =
    await import("./operation-client.mjs");
  const { receiver, owner, request, call, advance } = personalSetup(t);
  receiver.operations = true;
  const now = 1800000000000;
  const exchange = (d) => request("/operations", muse, d);
  const calls = [];
  const cases = {
    read: {
      origin: "Seoul",
      destinations: ["Busan", "Ulsan"],
      options: { accessible: true, seats: 2 },
    },
    message: { channel: "sandbox", recipient: "example", body: "Testing" },
    reservation: {
      location: "Seoul",
      service: "Train",
      start: "2031-05-01T15:00:00+09:00",
      quantity: 2,
      total_minor: 1200,
      currency: "KRW",
      cancellation: "free",
    },
    payment: {
      item: "test",
      merchant: "sandbox",
      payment_method: "saved alias",
      fulfillment: "pickup",
      cancellation: "free",
      total_minor: 1200,
      currency: "KRW",
      recurring: false,
    },
  };
  let increase = false,
    timeout = false;
  const registry = async () =>
    Object.keys(cases).map((effect) =>
      mcpOperation({
        binding: {
          connector: "demo",
          action: effect,
          account: "test",
          version: "v1",
          effect,
        },
        connected: true,
        atomicIdempotency: true,
        preflight: async (terms) => ({
          terms: increase ? { ...terms, total_minor: 1300 } : terms,
        }),
        client: {
          async callTool(d) {
            calls.push(d);
            if (timeout) throw Error();
            return {
              structuredContent: { status: "completed", receipt: "ok" },
            };
          },
        },
      }),
    );
  const run = () => runOperation({ exchange, registry, now: () => now });
  await request("/operations", home, { op: "claim" }, 401);
  assert.equal((await publishOperations({ exchange, registry })).count, 4);
  assert.equal((await call("acp_actions", {})).tools.length, 4);
  // Exercise the same MCP gateway, revision checks and receiver as standalone operations.
  const { workflows } = await import("./workflow.mjs");
  const w = workflows(":memory:");
  const mockClock = t.mock.method(Date, "now", () => now);
  const flow = {
    owner: "user",
    thread: "chat",
    id: "plan",
    call,
    allow: (s) => !s.binding || s.binding.account === "test",
    steps: ["reservation", "payment", "message"].map((effect) => ({
      id: effect,
      tool: "muse/demo/" + effect,
      effect,
      input: cases[effect],
      publish: true,
    })),
  };
  const pendingSteps = await w.advance(flow);
  assert.equal((await run()).status, "empty");
  for (const step of pendingSteps) {
    assert.equal(step.status, "approval_required");
    assert.equal(
      (
        await owner("approveAction", {
          operation_id: step.ref.operation_id,
          revision: step.revision,
        })
      ).status,
      "queued",
    );
  }
  const workers = await Promise.all([run(), run(), run()]);
  assert(workers.every((x) => x.status === "completed"));
  assert.equal(calls.length, 3);
  await w.advance(flow);
  assert.equal(w.reply("user", "chat", "plan").length, 3);
  w.close();
  mockClock.mock.restore();
  const propose = async (effect, terms = cases[effect]) => {
    const args = {
      operation_id: now + "-" + crypto.randomUUID(),
      tool: "muse/demo/" + effect,
      terms,
      expires_at: new Date(now + 120000).toISOString(),
    };
    return [args, await call("acp_prepare", args)];
  };
  for (const effect of Object.keys(cases)) {
    const [args, p] = await propose(effect);
    assert.equal(p.status, "approval_required");
    assert.equal((await run()).status, "empty");
    assert.equal(
      (
        await owner("approveAction", {
          operation_id: p.operation_id,
          revision: "old",
        })
      ).status,
      "conflict",
    );
    const ref = { operation_id: p.operation_id, revision: p.revision };
    assert.equal((await owner("approveAction", ref)).status, "queued");
    const count = calls.length;
    const results = await Promise.all([run(), run()]);
    assert.deepEqual(results.map((x) => x.status).sort(), [
      "completed",
      "empty",
    ]);
    assert.equal(calls.length, count + 1);
    assert.deepEqual(calls.at(-1).arguments.terms, args.terms);
    assert.equal((await owner("approveAction", ref)).status, "completed");
    assert.equal((await call("acp_prepare", args)).receipt, "ok");
    assert.equal(
      (
        await call("acp_status", {
          tool: args.tool,
          operation_id: p.operation_id,
        })
      ).receipt,
      "ok",
    );
    assert.equal((await run()).status, "empty");
  }
  for (const terms of [
    { ...cases.payment, recurring: true },
    { ...cases.payment, cvv: "123" },
    { ...cases.payment, total_minor: -1 },
  ])
    assert.equal((await propose("payment", terms))[1].status, "invalid");
  const [args, p] = await propose("payment");
  const ref = { operation_id: p.operation_id, revision: p.revision };
  await owner("approveAction", ref);
  increase = true;
  const changed = await run();
  assert.equal(changed.status, "approval_required");
  assert.notEqual(changed.revision, p.revision);
  assert.equal((await owner("approveAction", ref)).status, "conflict");
  assert.equal((await run()).status, "empty");
  await owner("approveAction", { ...ref, revision: changed.revision });
  increase = false;
  timeout = true;
  assert.equal((await run()).status, "uncertain");
  assert.equal((await run()).status, "empty");
  assert.equal((await call("acp_prepare", args)).status, "conflict");
  const [, pending] = await propose("message");
  await owner("approveAction", {
    operation_id: pending.operation_id,
    revision: pending.revision,
  });
  await exchange({ op: "sync", tools: [] });
  assert.equal((await run()).status, "empty");
  await publishOperations({ exchange, registry });
  const [, last] = await propose("read");
  advance(120001);
  assert.equal(
    (
      await owner("approveAction", {
        operation_id: last.operation_id,
        revision: last.revision,
      })
    ).status,
    "conflict",
  );
});

test("delegated proposals cannot see private jobs, claim or approve", async (t) => {
  const { config, env, receiver } = personalSetup(t);
  receiver.operations = true;
  const state = { jobs: [] };
  const send = async (payload) =>
    serve(
      new Request(origin + "/connect/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      env,
      config,
      (_, op, d) => transition(state, op, d),
      0,
      true,
    ).then((r) => r.json());
  const { result } = await send(rpc("tools/list"));
  assert.deepEqual(
    result.tools.map((x) => x.name),
    ["acp_actions", "acp_prepare", "acp_status"],
  );
  for (const name of [
    "acp_claim",
    "acp_request",
    "acp_result",
    "approveAction",
  ])
    assert.ok((await send(tool(name, {}))).error);
});
