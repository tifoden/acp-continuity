import test from "node:test";
import assert from "node:assert/strict";
import { definitions, observeTools } from "./self-report.mjs";
import { transition } from "./inbox.mjs";
import { parseReport } from "./observation.mjs";

test("runtime changes replace the snapshot, interrupted scans preserve it", async () => {
  const state = { jobs: [] };
  let notify,
    errors = 0,
    source = [],
    failed = false;
  const watch = observeTools({
    intervalMs: 0,
    subscribe(fn) {
      notify = fn;
      return () => {
        notify = null;
      };
    },
    scan() {
      if (failed) throw Error();
      return source;
    },
    async request(name, data) {
      return transition(
        state,
        "observe:" + name.slice(4),
        name === "acp_report" ? parseReport(data) : data,
        100,
      );
    },
    onError() {
      errors++;
    },
  });
  await watch.ready;
  const read = {
    name: "Find",
    annotations: { readOnlyHint: true },
    description: "private",
  };
  source = [{ connector: "docs", tools: [read, { name: "acp_report" }] }];
  await notify();
  assert.deepEqual(state.observations.tools, [
    { connector: "docs", action: "find", state: "available", effect: "read" },
  ]);
  source[0].state = "connected";
  await notify();
  assert.equal(state.observations.tools[0].state, "connected");
  const key = "one";
  state.items = [{ key, connector: "docs", action: "find" }];
  state.jobs = [{ privateKey: key, expires: 500 }];
  failed = true;
  await notify();
  assert.equal(errors, 1);
  assert.equal(state.items.length, 1);
  failed = false;
  source = [];
  await notify();
  assert.deepEqual(state.jobs, []);
  assert.deepEqual(state.items, []);
  assert.deepEqual(state.observations.tools, []);
  assert.equal(transition(state, "observe:read", {}, 86400100).stale, true);
  await watch.close();
  assert.equal(notify, null);
});
test("ambiguous labels and stale concurrent writes cannot replace a scan", async () => {
  for (const names of [
    ["a", "A"],
    ["https://example.org"],
    Array.from({ length: 65 }, (_, i) => "t" + i),
  ])
    assert.throws(() =>
      definitions([
        { connector: "docs", tools: names.map((name) => ({ name })) },
      ]),
    );
  let errors = 0;
  const watch = observeTools({
    intervalMs: 0,
    scan: () => [],
    request: async (name) =>
      name === "acp_revision"
        ? { revision: 2 }
        : { revision: 3, status: "conflict" },
    onError() {
      errors++;
    },
  });
  await watch.ready;
  await watch.close();
  assert.equal(errors, 1);
});
