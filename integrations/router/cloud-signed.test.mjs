import test from "node:test";
import assert from "node:assert/strict";
import { observeWake, authority, signedTransition } from "./cloud-signed.mjs";
import { transition } from "./inbox.mjs";

test("inbox binds route, grant, result, receipt and current generation", async () => {
  const db = new Map();
  const keyOperation = (...args) =>
    authority({ get: (k) => db.get(k), put: (k, v) => db.set(k, v) }, ...args);
  const env = { INBOX: { getByName: () => ({ keyOperation }) } };
  const state = { jobs: [] };
  const run = (op, data = {}, s = state, id = "scope") =>
    signedTransition({ env, ctx: { id } }, s, op, data, transition);
  const input = { subject: "org/public" };
  const { job } = await run("enqueue", input);
  assert.equal((await run("enqueue", input)).job, job);
  assert.equal(state.jobs.length, 1);
  await assert.rejects(run("claim", {}, structuredClone(state), "other"));
  for (const edit of [
    (j) => (j.subject = "different"),
    (j) => (j.proof.grant.body.approved = true),
    (j) => (j.proof.offer.body.price = 5),
  ]) {
    const fake = structuredClone(state);
    edit(fake.jobs[0]);
    await assert.rejects(run("claim", {}, fake));
  }
  assert.equal((await run("result", { job })).phase, "awaiting_receiver");
  assert.equal((await run("claim")).job, job);
  assert.equal((await run("result", { job })).phase, "receiver_processing");
  assert.equal(
    (await run("complete", { job, answer: "branch main", validate: "plain" }))
      .status,
    "completed",
  );
  const result = await run("result", { job });
  assert.equal(result.signed.verified, true);
  assert.ok(
    result.signed.queuedMs <= result.signed.claimedMs &&
      result.signed.claimedMs <= result.signed.completedMs,
  );
  assert.deepEqual(await run("result", { job }), result);
  for (const edit of [
    (j) => j.claimedAt++,
    (j) => delete j.proof,
    (j) => (j.answer = "altered"),
    (j) => (j.proof.receipt.body.output.answer = "altered"),
    (j) => (j.proof.receipt.sig = "AA"),
  ]) {
    const fake = structuredClone(state);
    edit(fake.jobs[0]);
    await assert.rejects(run("result", { job }, fake));
  }
  await keyOperation("rotate", 1);
  assert.equal((await run("result", { job })).status, "unavailable");
  assert.equal(await keyOperation("rotate", 1), null);
});

test("lost wake retries once without a new job or a second claim", () => {
  const state = { jobs: [] };
  const { job } = transition(state, "enqueue", { subject: "example" }, 1000);
  const item = state.jobs[0];
  item.proof = {};
  const watch = (t) => {
    const result = transition(state, "watch", {}, t);
    observeWake(state, result, t);
    return result.event;
  };
  const first = watch(1001);
  assert.equal(watch(91000), first);
  const next = watch(91001);
  assert.notEqual(next, first);
  assert.equal(watch(200000), next);
  assert.equal(
    transition(state, "claim", { event: first }, 200000).status,
    "empty",
  );
  assert.equal(transition(state, "claim", { event: next }, 200001).job, job);
  assert.equal(watch(300000), null);
  assert.equal(
    transition(state, "claim", { event: next }, 300001).status,
    "empty",
  );
  assert.equal(item.expires, 601000);
});
