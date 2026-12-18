import test from "node:test";
import assert from "node:assert/strict";
import { poppyBinding, poppyOffer, poppyApproval } from "./poppy.mjs";
import { shortlist } from "./operation-client.mjs";

test("filter on retention, cost and latency before any private lookup", () => {
  const candidates = [
    { total_minor: 40, retentionHours: 168 },
    { total_minor: 80, retentionHours: 0 },
    { total_minor: 120, retentionHours: 0 },
    { total_minor: 1 },
  ].map((o) => ({ ...o, currency: "USD", latencyMs: 1000 }));
  assert.deepEqual(
    shortlist(candidates, {
      currency: "USD",
      retentionHours: 0,
      maxMinor: 100,
      maxLatencyMs: 1000,
    }),
    [candidates[1]],
  );
});
test("Poppy approval follows the company revision and preserves original terms", async () => {
  const operation = {
    operation_id: "op_123",
    revision: "v1",
    terms: { sku: "ticket", quantity: 2 },
    expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const challenge = { error: "approval_required", operation };
  const dispatched = [];
  const receiver = poppyBinding({
    load: async () => challenge,
    dispatch: (id, headers) => {
      dispatched.push({ id, headers });
      return { status: "completed", receipt: "ref" };
    },
  });
  const { terms } = await receiver.preflight({ company_operation: "op_123" });
  const approval = { approved_at: Date.now(), revision: crypto.randomUUID() };
  assert.equal((await receiver.execute(terms, approval)).status, "completed");
  assert.match(
    dispatched[0].headers["Poppy-Approval"],
    /operation_id="op_123", revision="v1", approver="user"/,
  );
  operation.revision = "v2";
  assert.equal((await receiver.execute(terms, approval)).status, "failed");
  assert.equal(dispatched.length, 1);
  assert.throws(() =>
    poppyApproval({
      offer: operation,
      terms: { sku: "changed" },
      reference: "ref",
      approved_at: Date.now(),
    }),
  );
  operation.revision = 'v2"evil';
  assert.throws(() => poppyOffer(challenge));
});
