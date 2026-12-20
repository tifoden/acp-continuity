import { test } from "node:test";
import assert from "node:assert/strict";
import { eventReceiver, wakeAction } from "./event-receiver.mjs";
import { transition } from "./inbox.mjs";
const origin = "https://router.example",
  key = "a".repeat(64),
  secret = "b".repeat(32);
test("webhook and model-free checks share atomic claims", async () => {
  const state = { jobs: [] };
  let runs = 0,
    queue = [];
  const adapter = eventReceiver({
    origin,
    key,
    secret,
    handlers: {
      "example.read": {
        accept: (s) => s === "public",
        run: async (subject) => {
          runs++;
          return subject;
        },
      },
    },
    request: async (url, init) => {
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, "Bearer " + key);
      const path = url.slice(origin.length);
      const result = transition(
        state,
        path === "/pending" ? "watch" : path.slice(1),
        { ...JSON.parse(init.body ?? "{}"), validate: "plain" },
      );
      return Response.json(
        path === "/claim" && result.job
          ? { ...result, capability: "example.read" }
          : result,
      );
    },
  });
  const notify = (header) =>
    adapter.webhook(
      new Request("https://provider.example/wake", {
        method: "POST",
        headers: { "X-Webhook-Secret": header },
        body: "ignore this input",
      }),
      (event) => queue.push(event),
    );
  assert.equal((await notify("wrong")).status, 403);
  assert.equal(queue.length, 0);
  assert.equal(await adapter.checkInbox(), "idle");
  assert.equal(runs, 0);
  const { job } = transition(state, "enqueue", { subject: "public" });
  await Promise.all(Array.from({ length: 12 }, () => notify(secret)));
  await Promise.all(queue.map(() => adapter.checkInbox()));
  assert.equal(runs, 1);
  assert.equal(transition(state, "result", { job }).answer, "public");
  transition(state, "enqueue", { subject: "not allowed" });
  assert.equal(await adapter.checkInbox(), "unavailable");
  assert.equal(runs, 1);
});
test("cloud action spawns only for unique valid events", async () => {
  let data = { event: null },
    seen = new Set(),
    tasks = [];
  const tick = wakeAction({
    origin,
    watch: "a".repeat(32),
    request: async (url, init) => {
      assert.equal(init.redirect, "error");
      return Response.json(data);
    },
    reserve: (id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    },
    spawn: (id) => tasks.push(id),
  });
  assert.equal(await tick(), "idle");
  for (data of [
    { event: "untrusted" },
    { event: crypto.randomUUID(), prompt: "deny" },
    {},
  ])
    await assert.rejects(tick());
  assert.equal(tasks.length, 0);
  data = { event: crypto.randomUUID() };
  await Promise.all(Array.from({ length: 30 }, tick));
  assert.deepEqual(tasks, [data.event]);
});

test("failed reservation, invalid notification and ambiguous dispatch never launch again", async () => {
  let spawned = 0;
  const id = crypto.randomUUID();
  const base = {
    origin,
    watch: "a".repeat(32),
    request: async () => Response.json({ event: id }),
    reserve: async () => false,
    spawn: async () => {
      spawned++;
    },
  };
  assert.equal(await wakeAction(base)(), "duplicate");
  await assert.rejects(
    wakeAction({
      ...base,
      request: async () => new Response(null, { status: 302 }),
    })(),
  );
  assert.equal(spawned, 0);
  let fresh = true;
  const tick = wakeAction({
    ...base,
    reserve: () => {
      const first = fresh;
      fresh = false;
      return first;
    },
    spawn: async () => {
      spawned++;
      throw Error("lost reply");
    },
  });
  await assert.rejects(tick());
  assert.equal(await tick(), "duplicate");
  assert.equal(spawned, 1);
});

test("no model call for foreign events, expired jobs, private claims or unknown capabilities", async () => {
  const event = crypto.randomUUID(),
    job = crypto.randomUUID();
  let calls = 0,
    requests = 0;
  let item = { status: "empty" };
  const agent = eventReceiver({
    origin,
    key,
    handlers: { "example.read": { accept: () => true, run: () => calls++ } },
    request: async (url, opts) => {
      requests++;
      if (url.endsWith("/claim")) return Response.json(item);
      assert.equal(JSON.parse(opts.body).answer, "unavailable");
      return Response.json({ status: "unavailable" });
    },
  });
  await assert.rejects(agent.consume(null));
  assert.equal(requests, 0);
  assert.equal(await agent.consume(event), "empty");
  item = {
    job,
    subject: "id",
    capability: "example.read",
    expires: Date.now() - 1,
  };
  await assert.rejects(agent.consume(event));
  item.expires = Date.now() + 60000;
  item.personal = {};
  assert.equal(await agent.consume(event), "unavailable");
  delete item.personal;
  item.capability = "other";
  assert.equal(await agent.consume(event), "unavailable");
  assert.equal(calls, 0);
});
