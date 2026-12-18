import test from "node:test";
import assert from "node:assert/strict";
import { transition } from "./inbox.mjs";
import { newProposal } from "./operations.mjs";
import { hostedRoute, nextAlarm, take, settle, perform } from "./hosted.mjs";
import { booker, payu } from "./hosted-sandboxes.mjs";

function fixture() {
  const state = { jobs: [] };
  const d = {
    ...newProposal(),
    hosted: "TEST",
    binding: payu.binding,
    terms: payu.offer,
  };
  const run = (op, data) => transition(state, "ops:" + op, data);
  const request = run("prepare", d);
  return { state, run, request };
}
const routes = (a) => [
  hostedRoute({ receiver: "TEST", personal: true, enabled: true }, [a]),
];
test("approval gates one submit, pending reads resume across eviction", async () => {
  const { state, run, request } = fixture();
  let submits = 0,
    reads = 0;
  const r = routes({
    ...payu,
    submit: async () => {
      submits++;
      return "opaque";
    },
    lookup: async () => (++reads === 1 ? null : "verified"),
  });
  assert.equal(take(state, Date.now()), undefined);
  assert.equal(
    run("approve", { ...request, revision: "wrong" }).status,
    "conflict",
  );
  run("approve", request);
  assert.equal(run("claim", { allowed: [payu.binding] }).status, "empty");
  const job = take(state, Date.now());
  assert.equal(run("approve", request).status, "claimed");
  assert.equal(take(state, Date.now() + 45000), undefined);
  settle(state, job, await perform(job, r, {}), Date.now());
  assert.ok(!JSON.stringify(run("inspect", {})).includes("opaque"));
  const copy = structuredClone(state);
  for (let i = 0; i < 2; i++) {
    const now = nextAlarm(copy);
    const check = take(copy, now);
    settle(copy, check, await perform(check, r, {}), now);
  }
  assert.equal(submits, 1);
  assert.equal(reads, 2);
  assert.equal(copy.operations[0].receipt, "verified");
});
test("quote drift fails closed, lost responses never repeat a submit", async () => {
  const { state, run, request } = fixture();
  run("approve", request);
  const job = take(state, Date.now());
  let n = 0;
  const r = routes({
    ...payu,
    submit: async () => {
      n++;
      throw Error();
    },
  });
  assert.equal(
    (await perform({ ...job, terms: booker.offer }, r, {})).status,
    "failed",
  );
  settle(state, job, await perform(job, r, {}), Date.now());
  assert.equal(run("approve", request).status, "uncertain");
  assert.equal(take(state, Date.now()), undefined);
  assert.equal(n, 1);
});

test("sandbox writes reject redirects and never send a follow-up request", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "manual");
    return Response.redirect("https://example.org", 307);
  });
  await assert.rejects(
    booker.submit({ expires: Date.now() + 60000 }),
    /Unexpected redirect/,
  );
  assert.equal(mock.mock.callCount(), 1);
});
test("a different merchant reference cannot verify the payment", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "manual");
    if (url.endsWith("/authorize"))
      return Response.json({ access_token: "dummy" });
    return Response.json({
      orders: [
        {
          orderId: "testref",
          extOrderId: "ACP-elsewhere",
          currencyCode: "PLN",
          totalAmount: "1000",
          merchantPosId: "300746",
          status: "COMPLETED",
        },
      ],
    });
  });
  const result = await payu.lookup(
    {
      env: { PAYU_TEST_POS_SECRET: "fixture" },
      revision: "ours",
      terms: payu.offer,
    },
    "testref",
  );
  assert.equal(result, undefined);
  assert.equal(mock.mock.callCount(), 2);
});
