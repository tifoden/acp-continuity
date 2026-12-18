import test from "node:test";
import assert from "node:assert/strict";
import { EXTENSION } from "../../site/engine/wire.js";
import { bindTask } from "./task.mjs";
const identity = { principal: "caller", origin: "https://example.org" };
const acceptId = crypto.randomUUID(),
  offerId = crypto.randomUUID();
const terms = { skill: "org.example.read.v1", offerId, priceMicros: 0 };
const binding = { ...identity, acceptId, offer: { ...terms, effect: "read" } };
const first = {
  id: "one",
  contextId: "ctx",
  metadata: { [EXTENSION]: { offerId, acceptId } },
  status: { state: "TASK_STATE_SUBMITTED" },
};
const done = {
  ...first,
  status: { state: "TASK_STATE_COMPLETED" },
  artifacts: [
    {
      parts: [
        {
          data: {
            op: "result",
            inReplyTo: acceptId,
            ...terms,
            output: { value: "done" },
          },
        },
      ],
    },
  ],
};
test("Task polling keeps identity, context, approval and final terms bound", () => {
  const task = bindTask(binding, first);
  task.observe(identity, { ...first, status: { state: "TASK_STATE_WORKING" } });
  for (const change of [
    { principal: "other" },
    { origin: "https://other.example" },
  ])
    assert.throws(() => task.observe({ ...identity, ...change }, done));
  for (const change of [
    { id: "two" },
    { contextId: "other" },
    { metadata: {} },
    { status: first.status },
  ])
    assert.throws(() => task.observe(identity, { ...done, ...change }));
  for (const change of [
    { priceMicros: 1 },
    { offerId: "other" },
    { inReplyTo: "other" },
    { skill: "other" },
  ]) {
    const altered = structuredClone(done);
    Object.assign(altered.artifacts[0].parts[0].data, change);
    assert.throws(() => task.observe(identity, altered));
  }
  assert.equal(task.observe(identity, done).output.value, "done");
  assert.throws(() => task.observe(identity, done));
});
test("cancellation closes the task without releasing artifacts", () => {
  const task = bindTask(binding, first);
  task.observe(identity, {
    ...first,
    status: { state: "TASK_STATE_CANCELED" },
  });
  assert.throws(() => task.observe(identity, done));
});
