import assert from "node:assert/strict";
import test from "node:test";
import { callUpstream, discoverRoutes } from "./upstream.mjs";

const route = {
  url: "https://mcp.deepwiki.com/mcp",
  tool: "read_wiki_structure",
  argument: "repoName",
};
const repo = "modelcontextprotocol/python-sdk";
const tool = {
  name: route.tool,
  inputSchema: {
    type: "object",
    properties: { repoName: { type: "string" } },
    required: ["repoName"],
  },
};
const content = [{ type: "text", text: "Installation" }];

function provider(t, override = () => {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = JSON.parse(options.body);
    const { method, id } = request;
    calls.push({ url, ...options, ...request });
    const result = {
      initialize: {
        protocolVersion: "2025-11-25",
        capabilities: { tools: {} },
      },
      "tools/list": { tools: [structuredClone(tool)] },
      "tools/call": { content: structuredClone(content) },
    }[method];
    const message = { jsonrpc: "2.0", id, result };
    const replacement = override(method, message);
    if (replacement) return replacement;
    if (method === "notifications/initialized")
      return new Response(null, { status: 202 });
    return Response.json(message);
  });
  return calls;
}

test("one approved call, no subject sent during discovery", async (t) => {
  const calls = provider(t);
  assert.deepEqual(await callUpstream(route, repo), {
    source: "https://mcp.deepwiki.com",
    text: "Installation",
  });
  assert.deepEqual(
    calls.map((c) => c.method),
    ["initialize", "notifications/initialized", "tools/list", "tools/call"],
  );
  assert.equal(calls[1].id, undefined);
  assert.ok(calls.slice(0, 3).every((c) => !c.body.includes(repo)));
  assert.deepEqual(calls[3].params, {
    name: route.tool,
    arguments: { repoName: repo },
  });
  for (const call of calls) {
    assert.equal(call.url, route.url);
    assert.equal(call.redirect, "manual");
    assert.ok(call.signal.aborted);
    assert.equal(call.cache, undefined);
    assert.equal(call.headers.Authorization, undefined);
    assert.equal(call.headers["X-Org-Id"], undefined);
  }
});

test("negotiation, credentials and MCP sessions are local to one exchange", async (t) => {
  let first = true;
  const calls = provider(t, (method, msg) => {
    if (method !== "initialize" || !first) return;
    first = false;
    msg.result.protocolVersion = "2025-06-18";
    return Response.json(msg, {
      headers: { "Mcp-Session-Id": "transient-session" },
    });
  });
  await callUpstream({ ...route, secret: "TOKEN", org: "ORG" }, repo, {
    TOKEN: "user-token",
    ORG: "org-one",
  });
  await callUpstream(route, repo);
  for (const [i, call] of calls.entries()) {
    assert.equal(
      call.headers.Authorization,
      i < 4 ? "Bearer user-token" : undefined,
    );
    assert.equal(call.headers["X-Org-Id"], i < 4 ? "org-one" : undefined);
    assert.equal(
      call.headers["Mcp-Session-Id"],
      i > 0 && i < 4 ? "transient-session" : undefined,
    );
    assert.ok(!call.body.includes("user-token"));
  }
  assert.equal(calls[3].headers["MCP-Protocol-Version"], "2025-06-18");
  assert.equal(calls[7].headers["MCP-Protocol-Version"], "2025-11-25");
});

test("streamed UTF-8 with progress and no EOF, truncated on a character boundary", async (t) => {
  let cancelled = false;
  provider(t, (method, msg) => {
    if (method !== "tools/call") return;
    msg.result.content[0].text = "📚".repeat(2000);
    const progress = { jsonrpc: "2.0", method: "notifications/progress" };
    const bytes = new TextEncoder().encode(
      `:ping\n\ndata: ${JSON.stringify(progress)}\n\nevent: message\r\ndata: ${JSON.stringify(msg)}\r\n\r\n`,
    );
    return new Response(
      new ReadableStream({
        start(stream) {
          for (let i = 0; i < bytes.length; i += 17)
            stream.enqueue(bytes.slice(i, i + 17));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
    );
  });
  const { text } = await callUpstream(route, repo);
  assert.equal(text, "📚".repeat(1535) + "…");
  assert.ok(cancelled);
});

test("unsafe endpoints, missing secrets and writes fail before network access", async (t) => {
  const calls = provider(t);
  for (const host of [
    "127.1",
    "0x7f000001",
    "[::1]",
    "localhost",
    "service.local",
    "metadata.google.internal",
    "10.0.0.1.nip.io",
    "user@api.example.com",
    "api.example.com:8888",
  ]) {
    await assert.rejects(
      callUpstream({ ...route, url: "https://" + host }, repo),
    );
  }
  for (const bad of [
    { url: "http://api.example.com" },
    { secret: "MISSING" },
    { effect: "write" },
    { secret: "TOKEN" },
    { org: "NOT_SET" },
  ]) {
    await assert.rejects(
      callUpstream({ ...route, ...bad }, repo, { TOKEN: "bad\nheader" }),
    );
  }
  assert.deepEqual(calls, []);
});

test("no disclosure on ambiguous, unavailable or incompatible tools", async (t) => {
  let tools;
  const calls = provider(t, (method, msg) => {
    if (method === "tools/list") msg.result.tools = tools;
  });
  for (tools of [
    [],
    [tool, tool],
    [{ ...tool, annotations: { readOnlyHint: false } }],
    [
      {
        ...tool,
        inputSchema: { ...tool.inputSchema, required: ["repoName", "token"] },
      },
    ],
    [
      {
        ...tool,
        inputSchema: {
          ...tool.inputSchema,
          properties: { repoName: { type: "array" } },
        },
      },
    ],
  ]) {
    await assert.rejects(callUpstream(route, repo));
  }
  assert.ok(calls.every((c) => !c.body.includes(repo)));
});

test("bounded catalog pagination rejects duplicate names across pages", async (t) => {
  let duplicate = false;
  const calls = provider(t, (method, msg) => {
    if (method === "tools/list" && msg.id === 2) {
      msg.result = { tools: duplicate ? [tool] : [], nextCursor: "next" };
    }
  });
  await callUpstream(route, repo);
  assert.deepEqual(calls[3].params, { cursor: "next" });
  assert.equal(calls[4].id, 4);
  duplicate = true;
  await assert.rejects(callUpstream(route, repo));
  assert.equal(calls.filter((c) => c.body.includes(repo)).length, 1);
});

test("one deadline cancels an unresponsive provider", async (t) => {
  let deadline;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => {
    deadline = { fn, ms };
  });
  t.mock.method(
    globalThis,
    "fetch",
    async (_, { signal }) =>
      new Promise((resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const pending = callUpstream(route, repo);
  assert.equal(deadline.ms, 25000);
  deadline.fn();
  await assert.rejects(pending, { message: "MCP provider unavailable" });
});

test("transport and protocol failures are opaque and never retried", async (t) => {
  let fail;
  const calls = provider(
    t,
    (method, msg) => method === "tools/call" && fail(msg),
  );
  const failures = [
    () => {
      throw new Error("user-token");
    },
    () => Response.redirect("https://evil.example.com"),
    () => new Response("user-token", { status: 401 }),
    (msg) => Response.json({ ...msg, id: 123 }),
    (msg) => Response.json({ ...msg, error: { message: "user-token" } }),
    (msg) => Response.json({ ...msg, result: { content, isError: true } }),
    (msg) =>
      Response.json({
        ...msg,
        result: { content: [{ type: "text", text: "user-token" }] },
      }),
    (msg) => Response.json({ ...msg, padding: "x".repeat(256 * 1024) }),
  ];
  for (fail of failures) {
    await assert.rejects(
      callUpstream({ ...route, secret: "TOKEN" }, repo, {
        TOKEN: "user-token",
      }),
      { message: "MCP provider unavailable" },
    );
  }
  assert.equal(calls.length, failures.length * 4);
});

test("discover a new one-string read and reject permission drift before dispatch", async (t) => {
  let safe = true;
  const calls = provider(t, (method, msg) => {
    if (method !== "tools/list") return;
    const item = msg.result.tools[0];
    item.name = "catalog_search";
    item.annotations = { readOnlyHint: safe };
    item.description = "Untrusted description";
    msg.result.tools.push(
      { ...item, name: "change", annotations: { readOnlyHint: false } },
      {
        ...item,
        name: "ambiguous",
        inputSchema: { ...item.inputSchema, required: ["a", "b"] },
      },
    );
  });
  const grant = {
    enabled: true,
    provider: "sample",
    namespace: "docs",
    pattern: "repository",
    effect: "read",
    transport: "mcp",
    url: route.url,
    discover: "restricted-reads",
  };
  const list = await discoverRoutes(grant);
  assert.deepEqual(
    list.map((r) => r.capability),
    ["docs.catalog_search"],
  );
  assert.ok(!list[0].description.includes("Untrusted"));
  assert.equal((await callUpstream(list[0], repo)).text, "Installation");
  safe = false;
  await assert.rejects(callUpstream(list[0], repo));
  assert.equal(calls.filter((c) => c.method === "tools/call").length, 1);
  assert.ok(
    calls.every((c) => c.method === "tools/call" || !c.body.includes(repo)),
  );
});
