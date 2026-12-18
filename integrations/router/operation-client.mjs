// A trusted service supplies the account-bound registry and enforces idempotency.
// Never take a tool URL, credential, account switch or effect from user terms.
import { valid, same } from "./operations.mjs";

export function operationsHTTP(origin, key) {
  if (
    !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    new URL(origin).origin !== origin ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw Error("Invalid pairing");
  return async (data) => {
    const res = await fetch(origin + "/operations", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!res.ok) throw Error("Check operation status");
    return res.json();
  };
}

export async function runOperation({ exchange, registry, now = Date.now }) {
  const job = await exchange({ op: "claim" });
  if (job.status !== "claimed") return job;
  const {
    operation_id,
    revision,
    lease,
    binding,
    terms,
    expires_at,
    approved_at,
  } = job;
  const ref = { operation_id, revision, lease };
  const finish = async (status, receipt) => {
    const result = await exchange({ op: "finish", ...ref, status, receipt });
    if (status === "completed" && result.status === "invalid")
      return exchange({ op: "finish", ...ref, status: "uncertain" });
    return result;
  };
  let started = false;
  try {
    if (
      !lease ||
      !revision ||
      !operation_id ||
      !approved_at ||
      !valid(terms, binding.effect) ||
      !(Date.parse(expires_at) > now())
    )
      return finish("failed");
    const entries = (await registry()).filter(
      (x) => x.connected === true && same(x.binding, binding),
    );
    if (entries.length !== 1) return finish("failed");
    const [local] = entries;
    if (binding.effect !== "read" && local.atomicIdempotency !== true)
      return finish("failed");
    const checked = await local.preflight(structuredClone(terms));
    if (!checked || !valid(checked.terms, binding.effect))
      return finish("failed");
    if (
      !same(checked.terms, terms) ||
      (checked.expires_at && checked.expires_at !== expires_at)
    ) {
      return exchange({
        op: "reprice",
        ...ref,
        terms: checked.terms,
        expires_at: checked.expires_at ?? expires_at,
      });
    }
    if (!(Date.parse(expires_at) > now())) return finish("failed");
    started = true;
    const result = await local.execute(structuredClone(terms), {
      idempotencyKey: operation_id,
      revision,
      expires_at,
      approved_at,
    });
    if (result?.status === "failed") return finish("failed");
    if (
      result?.status !== "completed" ||
      typeof result.receipt !== "string" ||
      !result.receipt.trim()
    )
      return finish("uncertain");
    return finish("completed", result.receipt);
  } catch {
    return finish(started ? "uncertain" : "failed");
  }
}

// Adapter for a pinned MCP session implementing the operation contract.
// The connector must atomically reject stale quotes and reused operation IDs.
export function mcpOperation({
  client,
  binding,
  preflight,
  atomicIdempotency,
  connected,
}) {
  return {
    binding,
    connected,
    atomicIdempotency,
    preflight,
    async execute(terms, approval) {
      const result = await client.callTool({
        name: binding.action,
        arguments: {
          terms,
          operation_id: approval.idempotencyKey,
          revision: approval.revision,
          expires_at: approval.expires_at,
        },
      });
      if (result.isError) throw Error("Unconfirmed");
      return result.structuredContent;
    },
  };
}

// Compare only public offer metadata before the selected recipient gets the terms.
export function shortlist(
  offers,
  { currency, maxMinor, retentionHours, maxLatencyMs },
) {
  const ok = (n) => Number.isSafeInteger(n) && n >= 0;
  if (
    ![maxMinor, retentionHours, maxLatencyMs].every(ok) ||
    !/^[A-Z]{3}$/.test(currency)
  )
    throw Error("Explicit limits required");
  return offers
    .filter(
      (o) =>
        o.currency === currency &&
        [o.total_minor, o.retentionHours, o.latencyMs].every(ok) &&
        o.total_minor <= maxMinor &&
        o.retentionHours <= retentionHours &&
        o.latencyMs <= maxLatencyMs,
    )
    .sort((a, b) => a.total_minor - b.total_minor || a.latencyMs - b.latencyMs);
}

export async function publishOperations({ exchange, registry }) {
  const tools = (await registry())
    .filter(
      (x) =>
        x.connected === true &&
        typeof x.preflight === "function" &&
        typeof x.execute === "function" &&
        (x.binding.effect === "read" || x.atomicIdempotency === true),
    )
    .map(({ binding: { connector, account, action, effect, version } }) => ({
      connector,
      account,
      action,
      effect,
      version,
    }));
  return exchange({ op: "sync", tools });
}
