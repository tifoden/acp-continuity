import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workflows } from "./workflow.mjs";
import { operations } from "./operations.mjs";
const base = { owner: "a", thread: "room", id: "task" };
const read = {
  id: "source",
  effect: "read",
  tool: "acp_lookup",
  input: { subject: "question" },
};
test("scope, forward only approved fields, recover jobs and deduplicate the local reply", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "workflow-"));
  const file = join(dir, "db");
  let w = workflows(file);
  t.after(() => {
    w.close();
    rmSync(dir, { recursive: true });
  });
  let permitted = false;
  const seen = [];
  const req = {
    ...base,
    steps: [
      read,
      {
        ...read,
        id: "child",
        input: {},
        take: { subject: { from: "source", field: "answer" } },
        publish: true,
      },
    ],
    allow: (s) =>
      s.id === "source" || (permitted && s.input.subject === "safe"),
    call: async (name, args) => {
      seen.push(args);
      if (name === "acp_result")
        return {
          status: "completed",
          job: "abc",
          answer: "safe",
          other: "secret",
        };
      return args.subject === "question"
        ? { status: "pending", job: "abc" }
        : { status: "completed", answer: "final" };
    },
  };
  await w.advance(req);
  w.close();
  w = workflows(file);
  assert.equal((await w.advance(req))[1].status, "waiting");
  assert.equal(seen.length, 2);
  permitted = true;
  await Promise.all([w.advance(req), w.advance(req)]);
  assert.deepEqual(seen, [
    { subject: "question" },
    { job: "abc" },
    { subject: "safe" },
  ]);
  assert.deepEqual(w.reply("a", "room", "task"), [
    { id: "child", output: { answer: "final" } },
  ]);
  assert.equal(w.reply("b", "room", "task"), undefined);
  await assert.rejects(w.advance({ ...req, thread: "other" }));
  await assert.rejects(w.advance({ ...req, steps: [read] }));
  await assert.rejects(
    w.advance({ ...req, id: "x", steps: [{ ...read, after: ["source"] }] }),
  );
});
test("parallel operations use separate revisions, survive lost prepare and never bypass denial", async (t) => {
  const w = workflows(":memory:");
  t.after(() => w.close());
  const state = {};
  const common = { total_minor: 200, currency: "USD", cancellation: "free" };
  const inputs = {
    payment: {
      ...common,
      merchant: "shop",
      item: "item",
      payment_method: "saved",
      fulfillment: "pickup",
      recurring: false,
    },
    reservation: {
      ...common,
      service: "stay",
      location: "here",
      quantity: 1,
      start: "2030-01-01T12:00:00Z",
    },
    message: { channel: "chat", recipient: "person", body: "hello" },
  };
  const steps = Object.entries(inputs).map(([effect, input]) => ({
    id: effect,
    effect,
    input,
    tool: "agent/app/" + effect,
    publish: true,
  }));
  const bindings = steps.map((s) => ({
    tool: s.tool,
    effect: s.effect,
    account: "owner",
  }));
  const op = (name, data) => operations(state, name, data, Date.now());
  let active = 0,
    peak = 0,
    starts = 0;
  const req = {
    ...base,
    steps,
    allow: (s) => !s.binding || s.binding.account === "owner",
    call: async (name, data) => {
      if (name === "acp_actions") return { tools: bindings };
      const binding = bindings.find((b) => b.tool === data.tool);
      if (name === "acp_status") return op("status", { ...data, binding });
      assert.equal(name, "acp_prepare");
      starts++;
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      const r = op("prepare", { ...data, binding });
      if (binding.effect === "message") throw Error("lost");
      return r;
    },
  };
  await w.advance(req);
  assert.equal(peak, 3);
  assert.equal(op("claim", { allowed: bindings }).status, "empty");
  const reviews = await w.advance(req);
  assert.equal(new Set(reviews.map((x) => x.revision)).size, 3);
  for (const r of reviews) {
    assert.equal(r.status, "approval_required");
    op(r.id === "payment" ? "deny" : "approve", {
      ...r.ref,
      revision: r.revision,
    });
  }
  for (let i = 0; i < 2; i++) {
    const job = op("claim", { allowed: bindings });
    assert.equal(job.status, "claimed");
    assert.notEqual(job.binding.effect, "payment");
    op("finish", { ...job, status: "completed", receipt: "sent" });
  }
  assert.deepEqual(
    (await w.advance(req)).map((r) => r.status),
    ["denied", "completed", "completed"],
  );
  assert.equal(starts, 3);
});
test("bounded waves beyond four branches", async (t) => {
  const w = workflows(":memory:", 6);
  t.after(() => w.close());
  let n = 0,
    peak = 0;
  const out = await w.advance({
    ...base,
    steps: Array.from({ length: 19 }, (_, i) => ({ ...read, id: "item" + i })),
    allow: () => true,
    call: async () => {
      peak = Math.max(++n, peak);
      await new Promise((resolve) => setImmediate(resolve));
      n--;
      return { status: "completed", answer: "ok" };
    },
  });
  assert.equal(peak, 6);
  assert.equal(out.filter((x) => x.status === "completed").length, 19);
});
test("route only verified fields, isolate failed dependencies and recover the pinned job", async (t) => {
  const w = workflows(":memory:");
  t.after(() => w.close());
  const child = {
    id: "search",
    capability: "org.example.search",
    effect: "read",
    input: {},
    take: { subject: { from: "source", field: "answer" } },
    publish: true,
    signed: true,
  };
  const steps = [
    { ...read, signed: true },
    { ...read, id: "missing", tool: "acp_missing" },
    child,
    { ...child, id: "skipped", after: ["missing"] },
  ];
  let resolutions = 0;
  const req = {
    ...base,
    steps,
    partial: true,
    allow: (s) => s.id !== "search" || s.input.subject === "project",
    verify: ({ result }) =>
      result.answer === "project" || result.answer === "summary",
    resolve: (skill, input) => {
      assert.equal(skill, child.capability);
      assert.deepEqual(input, { subject: "project" });
      resolutions++;
      return "acp_discovered";
    },
    call: async (name) =>
      ({
        acp_lookup: { status: "completed", answer: "project", secret: "local" },
        acp_missing: { status: "failed" },
        acp_discovered: { status: "pending", job: "123" },
        acp_result: { status: "completed", answer: "summary" },
      })[name],
  };
  await w.advance(req);
  assert.equal(w.reply("a", "room", "task"), undefined);
  await w.advance(req);
  assert.equal(resolutions, 1);
  assert.deepEqual(w.reply("a", "room", "task"), [
    { id: "search", status: "completed", output: { answer: "summary" } },
    { id: "skipped", status: "blocked" },
  ]);
  await w.advance({ ...req, id: "invalid", verify: () => false });
  assert.equal(resolutions, 1);
  assert.equal(w.reply("a", "room", "invalid"), undefined);
});
