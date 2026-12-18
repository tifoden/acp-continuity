import { test } from "node:test";
import assert from "node:assert/strict";
import { bindReads } from "./execute.mjs";
import { definitions } from "./self-report.mjs";
test("bind a new action from a live schema, recheck access and do not call alternatives", async () => {
  const calls = [],
    tools = [];
  const client = {
    async listTools() {
      return { tools };
    },
    async callTool(args) {
      calls.push(args);
      return { structuredContent: { public: "Alpha", private: "omitted" } };
    },
  };
  const session = {
    client,
    connected: true,
    readOnly: true,
    sameAccount: true,
  };
  const { scan, observed } = bindReads({
    connector: "atlas",
    session: async () => session,
    project: (x) => x.structuredContent.public,
  });
  assert.deepEqual(await scan(), [
    { connector: "atlas", state: "connected", tools: [] },
  ]);
  const tool = {
    name: "FindDocs",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { term: { type: "string" } } },
  };
  tools.push(tool);
  const [entry] = definitions(await scan());
  const claim = {
    personal: {
      ...entry,
      id: "observed:atlas/finddocs",
      source: "observed",
      account: "current",
      output: "summary",
    },
    subject: "paper",
    expires: Date.now() + 60000,
  };
  assert.equal(await observed(claim), "Alpha");
  assert.deepEqual(calls, [{ name: "FindDocs", arguments: { term: "paper" } }]);
  for (const flag of ["connected", "sameAccount", "readOnly"]) {
    session[flag] = false;
    assert.deepEqual(definitions(await scan()), []);
    await assert.rejects(observed(claim));
    session[flag] = true;
  }
  await assert.rejects(observed({ ...claim, expires: 1 }));
  tools.push({ ...tool, name: "finddocs" });
  await assert.rejects(observed(claim));
  tools.pop();
  tool.annotations.destructiveHint = true;
  await assert.rejects(observed(claim));
  delete tool.annotations.destructiveHint;
  tool.inputSchema.properties.other = { type: "string" };
  await assert.rejects(observed(claim));
  tools.pop();
  await assert.rejects(observed(claim));
  assert.equal(calls.length, 1);
});

test("receiver transports an approved observed job to its live binding once", async (t) => {
  const { receiver } = await import("./receiver.mjs");
  const calls = [],
    done = [];
  const job = crypto.randomUUID();
  const work = {
    job,
    subject: "alpha",
    expires: Date.now() + 60000,
    personal: {
      source: "observed",
      account: "current",
      output: "summary",
      connector: "library",
      action: "check",
      id: "observed:library/check",
    },
  };
  const key = "ab".repeat(32);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer " + key);
    if (url === "https://example.org/claim")
      return Response.json(done.length ? { status: "empty" } : work);
    assert.equal(url, "https://example.org/complete");
    done.push(JSON.parse(init.body));
    return Response.json({ status: "completed" });
  });
  const client = {
    async listTools() {
      return {
        tools: [
          {
            name: "check",
            inputSchema: {
              type: "object",
              properties: { query: { type: "string" } },
            },
            annotations: { readOnlyHint: true },
          },
        ],
      };
    },
    async callTool(args) {
      calls.push(args);
      return { structuredContent: { title: "Alpha", internal: "omit" } };
    },
  };
  const binding = bindReads({
    connector: "library",
    session: async () => ({
      client,
      connected: true,
      readOnly: true,
      sameAccount: true,
    }),
    project: (r) => r.structuredContent.title,
  });
  const inbox = receiver({
    origin: "https://example.org",
    key,
    observed: binding.observed,
  });
  assert.equal((await inbox.run()).status, "completed");
  assert.equal((await inbox.run()).status, "empty");
  assert.deepEqual(calls, [{ name: "check", arguments: { query: "alpha" } }]);
  assert.deepEqual(done, [{ job, answer: "Alpha" }]);
});
