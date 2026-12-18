import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { EXTENSION } from "../../site/engine/wire.js";
import { ledger } from "./tenancy.mjs";
import { taskRuntime } from "./task-runtime.mjs";
import { planRead } from "./routing.mjs";

test("isolated channel state, quotas, audit, atomic queue and restart", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "acp-"));
  const file = join(dir, "ledger.sqlite");
  let db = ledger(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const a = db.scope("one", { jobs: 1 }),
    b = db.scope("two");
  const first = a.store("inbox", "enqueue", { subject: "private marker" });
  assert.equal(
    a.store("inbox", "enqueue", { subject: "other" }).status,
    "busy",
  );
  assert.equal(b.store("inbox", "watch", {}).event, null);
  assert(!JSON.stringify(a.audit()).includes("private marker"));
  assert.throws(() => db.scope("three", { tasks: Infinity }));
  a.enqueue("x", { status: "running" });
  const peer = ledger(file);
  const job = peer.scope("one").take();
  assert(!a.take("x"));
  assert(!b.read("x"));
  assert.throws(() => b.commit(job, { status: "delivered" }));
  a.commit(job, { status: "delivered" });
  assert.throws(() => a.commit(job, { status: "delivered" }));
  peer.close();
  db.close();
  db = ledger(file);
  assert.equal(db.scope("one").store("inbox", "claim", {}).job, first.job);
  assert.equal(db.scope("one").read("x").status, "delivered");
  db.scope("one").sweep();
});

test("mixed candidates never invent terms, override a pin or relax strict policy", () => {
  const direct = {
    provider: "one",
    enabled: true,
    capability: "search",
    effect: "read",
    pattern: "text",
    transport: "mcp",
  };
  const acp = { ...direct, provider: "two", transport: "acp" };
  const input = { subject: "abc", capability: "search" };
  assert.deepEqual(planRead([direct, acp], input).routes, [acp]);
  assert.equal(
    planRead([direct, acp], { ...input, provider: "one" }).route.provider,
    "one",
  );
  assert.equal(
    planRead([direct, acp], { ...input, provider: "one" }, true).status,
    "unavailable",
  );
  assert.equal(
    planRead([direct, { ...acp, enabled: false, requireOffer: true }], input)
      .status,
    "unavailable",
  );
  assert.equal(
    planRead([direct, acp], { ...input, provider: "missing" }).status,
    "unavailable",
  );
});

test("MCP parallel reads preflight all steps and isolate inputs and failures", async (t) => {
  const db = ledger(":memory:");
  t.after(() => db.close());
  const seen = [];
  const config = ["a2a", "poppy"].map((transport, i) => ({
    provider: transport,
    transport,
    enabled: true,
    pattern: "text",
    capability: "lookup" + i,
    effect: "read",
    readAdapter: async (input) => {
      seen.push([transport, input]);
      if (input === "failed") throw Error();
      return input;
    },
  }));
  const token = randomUUID().replaceAll("-", "").repeat(2);
  const env = {
    HOME_HASH: createHash("sha256").update(token).digest("hex"),
    ACP_PARALLEL: "1",
  };
  async function run(second, batch) {
    const req = new Request("https://router.example/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: "acp_parallel_reads",
          arguments: {
            steps: batch ?? [
              { tool: "acp_lookup0", subject: "alpha" },
              { tool: "acp_lookup1", subject: second },
            ],
          },
        },
      }),
    });
    const r = await (await db.scope("owner").serve(req, env, config, 0)).json();
    return JSON.parse(r.result.content[0].text);
  }
  assert.equal((await run("http://invalid")).status, "invalid");
  assert.equal(seen.length, 0);
  assert.equal((await run("beta")).status, "completed");
  assert.deepEqual(seen, [
    ["a2a", "alpha"],
    ["poppy", "beta"],
  ]);
  assert.equal((await run("failed")).outcomes[1].status, "uncertain");
  seen.length = 0;
  const batch = Array.from({ length: 16 }, (_, i) => ({
    tool: "acp_lookup0",
    subject: "item" + i,
  }));
  assert.equal(
    (await run(null, [...batch, { ...batch[0], subject: "extra" }])).status,
    "invalid",
  );
  assert.equal((await run(null, [batch[0], batch[0]])).status, "invalid");
  assert.equal(seen.length, 0);
  assert.equal((await run(null, batch)).outcomes.length, 16);
  assert.equal(seen.length, 16);
});

test("real HTTP polling, stream wake-up, cancellation race, restart and delivery replay", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "acp-task-")),
    file = join(dir, "db");
  let db = ledger(file);
  const token = randomUUID(),
    pushToken = randomUUID(),
    principal = "reader";
  const messages = new Map(),
    requests = [],
    tasks = new Map();
  const http = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer " + token);
    requests.push(req.method + " " + req.url);
    const id = req.url.slice(7).split(":")[0],
      task = tasks.get(id);
    if (req.url.endsWith(":subscribe")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        "data: " +
          JSON.stringify({
            statusUpdate: {
              taskId: id,
              contextId: task.contextId,
              status: task.status,
            },
          }),
      );
      return res.end("\r\n\r\n");
    }
    if (req.url.endsWith(":cancel")) {
      if (id === "race") return res.writeHead(409).end();
      task.status.state = "TASK_STATE_CANCELED";
    }
    res
      .writeHead(200, { "Content-Type": "application/a2a+json" })
      .end(JSON.stringify(task));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(() => {
    http.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + http.address().port;
  let authorized = true,
    ack = false;
  const host = () =>
    taskRuntime(db.scope("alice"), {
      loopback: true,
      resolve: () =>
        authorized ? { origin, principal, token, pushToken } : null,
      deliver: (event) => {
        messages.set(event.idempotencyKey, event);
        return ack;
      },
    });
  function attach(id) {
    const offer = {
      effect: "read",
      skill: "org.example.test.v1",
      offerId: randomUUID(),
      priceMicros: 0,
    };
    const acceptId = randomUUID();
    const task = {
      id,
      contextId: "ctx",
      metadata: { [EXTENSION]: { offerId: offer.offerId, acceptId } },
      status: { state: "TASK_STATE_SUBMITTED" },
    };
    tasks.set(id, task);
    const binding = { origin, principal, offer, acceptId };
    host().reserve(binding, "thread-" + id);
    assert.equal(db.scope("alice").read(acceptId).status, "uncertain");
    assert(!db.scope("alice").take(acceptId));
    assert.throws(() => host().attach(binding, task, "other-thread", true));
    host().attach(binding, task, "thread-" + id, true);
    return {
      acceptId,
      finish: () => {
        task.status.state = "TASK_STATE_COMPLETED";
        task.artifacts = [
          {
            parts: [
              {
                data: {
                  op: "result",
                  offerId: offer.offerId,
                  inReplyTo: acceptId,
                  skill: offer.skill,
                  priceMicros: 0,
                  output: { text: "done" },
                },
              },
            ],
          },
        ];
      },
    };
  }
  const a = attach("lookup");
  tasks.get("lookup").status.state = "TASK_STATE_WORKING";
  assert.equal(await host().step(a.acceptId), "running");
  db.close();
  db = ledger(file);
  assert.equal(await host().push(a.acceptId, "Bearer incorrect"), false);
  assert.equal(
    (
      await host().webhook(
        a.acceptId,
        new Request("https://home.example/events", {
          method: "POST",
          headers: { Authorization: "Bearer " + pushToken },
          body: "untrusted",
        }),
      )
    ).status,
    202,
  );
  a.finish();
  assert.equal(await host().step(a.acceptId, "subscribe"), "delivery");
  assert.equal(await host().step(a.acceptId), "deferred");
  ack = true;
  assert.equal(await host().step(a.acceptId), "delivered");
  assert.equal(await host().step(a.acceptId), "idle");
  assert.equal(messages.size, 1);
  assert.equal(messages.get(a.acceptId).thread, "thread-lookup");
  assert.equal(messages.get(a.acceptId).output.text, "done");
  const b = attach("cancel");
  assert.equal(await host().step(b.acceptId, "cancel"), "delivery");
  await host().step(b.acceptId);
  assert.equal(messages.get(b.acceptId).state, "TASK_STATE_CANCELED");
  const race = attach("race");
  race.finish();
  await host().step(race.acceptId, "cancel");
  await host().step(race.acceptId);
  assert.equal(messages.get(race.acceptId).state, "TASK_STATE_COMPLETED");
  const revoked = attach("revoked");
  authorized = false;
  assert.equal(await host().step(revoked.acceptId), "deferred");
  assert.deepEqual(requests, [
    "GET /tasks/lookup",
    "POST /tasks/lookup:subscribe",
    "GET /tasks/lookup",
    "POST /tasks/cancel:cancel",
    "POST /tasks/race:cancel",
    "GET /tasks/race",
  ]);
});

test("direct A2A and authorized Poppy API adapters send distinct projections", async (t) => {
  const { a2aRead, poppyRead } = await import("./adapters.mjs");
  const seen = [];
  const http = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push([req.method, req.url, req.headers.authorization, body]);
    if (req.method === "GET")
      return res
        .writeHead(200, { "Content-Type": "application/json" })
        .end('{"title":"public reaction"}');
    res.writeHead(200, { "Content-Type": "application/a2a+json" }).end(
      JSON.stringify({
        message: {
          messageId: randomUUID(),
          role: "ROLE_AGENT",
          parts: [{ text: "project update" }],
        },
      }),
    );
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(() => http.close());
  const root = "http://127.0.0.1:" + http.address().port;
  const reads = [
    a2aRead({
      base: root + "/agent",
      authorize: () => ({ Authorization: "Bearer alpha" }),
      loopback: true,
    }),
    poppyRead({
      url: root + "/search",
      field: "query",
      authorize: () => ({ Authorization: "Bearer beta" }),
      project: (v) => v.title,
      loopback: true,
    }),
  ];
  assert.deepEqual(
    await Promise.all([reads[0]("project"), reads[1]("release")]),
    ["project update", "public reaction"],
  );
  const first = seen.find((r) => r[0] === "POST");
  assert.equal(first[2], "Bearer alpha");
  assert.equal(JSON.parse(first[3]).message.parts[0].text, "project");
  assert.deepEqual(
    seen.find((r) => r[0] === "GET"),
    ["GET", "/search?query=release", "Bearer beta", ""],
  );
});
