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
    inputs: { total_minor: 735 },
    terms: payu.quote({ total_minor: 735 }),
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
    (await perform({ ...job, terms: payu.quote({ total_minor: 736 }) }, r, {}))
      .status,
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
    booker.submit({
      terms: booker.quote({
        checkin: "2027-04-01",
        checkout: "2027-04-05",
        total_minor: 95,
      }),
      expires: Date.now() + 60000,
    }),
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
      inputs: { total_minor: 735 },
      terms: payu.quote({ total_minor: 735 }),
    },
    "testref",
  );
  assert.equal(result, undefined);
  assert.equal(mock.mock.callCount(), 2);
});

import { receiveDelivery } from "./delivery.mjs";
import { resolveTerms } from "./hosted.mjs";
import {
  scheduleDelivery,
  takeDelivery,
  sendDelivery,
  delivered,
} from "./delivery.mjs";
import { createHmac } from "node:crypto";
test("dynamic dates, integer amounts and immutable provider fields", () => {
  const req = {
    checkin: "2028-02-28",
    checkout: "2028-03-01",
    total_minor: 689,
  };
  assert.equal(resolveTerms(booker, req).quantity, 2);
  for (const checkin of ["2027-02-29", req.checkout, "2028-03-02"])
    assert.equal(resolveTerms(booker, { ...req, checkin }), undefined);
  for (const total_minor of [0, 1.2, "735", -1, 1000001])
    assert.equal(resolveTerms(payu, { total_minor }), undefined);
  assert.equal(
    resolveTerms(payu, { total_minor: 100, merchant: "other" }),
    undefined,
  );
});
test("signed receipt delivery retries independently of execution", async (t) => {
  const { state } = fixture(),
    x = state.operations[0];
  Object.assign(x, {
    destination: "home",
    status: "completed",
    receipt: "verified",
  });
  const secret = "x".repeat(32),
    route = {
      ...routes(payu)[0],
      delivery: { id: "home", url: "https://host.example/acp", secret: "KEY" },
    };
  let requests = 0;
  const received = new Map();
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url, { headers, body }) => {
      assert.equal(
        headers["ACP-Signature"],
        createHmac("sha256", secret)
          .update(headers["ACP-Timestamp"] + "." + body)
          .digest("base64"),
      );
      assert.equal(JSON.parse(body).terms, undefined);
      const client = {
        secret,
        resolve: async (id) =>
          id === x.operation_id ? "original-thread" : null,
        appendOnce: async (thread, revision, ev) => {
          assert.equal(thread, "original-thread");
          received.set(revision, ev.receipt);
        },
      };
      const req = (data) =>
        new Request(url, { method: "POST", body: data, headers });
      assert.equal(
        (await receiveDelivery(req(body + " "), client)).status,
        403,
      );
      assert.equal(
        (await receiveDelivery(req(body), client, Date.now() + 600000)).status,
        403,
      );
      assert.equal((await receiveDelivery(req(body), client)).status, 204);
      return new Response("", {
        status: ++requests === 1 ? 503 : 200,
      });
    },
  );
  scheduleDelivery(state, 100);
  const first = takeDelivery(state, 100);
  assert.equal(await sendDelivery(first, [route], { KEY: secret }), false);
  assert.equal(takeDelivery(state, 101), undefined);
  const retry = takeDelivery(state, 10100);
  assert.equal(await sendDelivery(retry, [route], { KEY: secret }), true);
  delivered(state, retry);
  assert.equal(takeDelivery(state, 200000), undefined);
  assert.equal(received.size, 1);
});
