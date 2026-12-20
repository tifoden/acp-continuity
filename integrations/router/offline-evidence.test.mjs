import assert from "node:assert/strict";
import { test } from "node:test";
import { assessTrial } from "./offline-evidence.mjs";
test("offline evidence requires overlapping execution, prior same-thread message and both verified collections", () => {
  const jobs = ["a", "b"].map((receipt) => ({
    status: "completed",
    receipt,
    queuedMs: 3100,
    claimedMs: 3200,
    completedMs: 4200,
    firstVerifiedMs: 4400,
  }));
  const message = { ms: 4600, thread: "t", receipts: ["b", "a"] };
  const trial = {
    sentMs: 1000,
    reopenedMs: 6000,
    thread: "t",
    jobs,
    message,
    samples: [
      { ms: 3000, offline: true },
      { ms: 5000, offline: true },
    ],
  };
  assert.equal(assessTrial(trial).overlapMs, 1000);
  for (const change of [
    { thread: "other" },
    { message: { ...message, ms: 6100 } },
    { message: { ...message, receipts: ["a", "a"] } },
    { samples: [] },
    { jobs: [jobs[0], { ...jobs[1], claimedMs: 4200 }] },
    { jobs: [jobs[0], { ...jobs[1], firstVerifiedMs: undefined }] },
  ])
    assert.throws(() => assessTrial({ ...trial, ...change }));
});
