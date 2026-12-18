// Provider-neutral outbox. Only trusted adapters run here. No model-supplied
// destinations, bearer tokens or callback URLs are accepted.
import { same, valid, operations } from "./operations.mjs";

export function resolveTerms(adapter, input) {
  if (!adapter?.input) return adapter?.offer;
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (k) => !Object.hasOwn(adapter.input.properties, k),
    ) ||
    adapter.input.required.some((k) => !Object.hasOwn(input, k))
  )
    return;
  const terms = adapter.quote(input);
  if (terms && valid(terms, adapter.binding.effect)) return terms;
}
export function hostedRoute(route, adapters) {
  if (!route.personal || !route.receiver || !adapters.length)
    throw Error("Invalid hosted route");
  const operations = adapters.map(
    ({ binding, offer, submit, lookup, input, quote }) => {
      if (
        !["reservation", "payment"].includes(binding.effect) ||
        (input
          ? typeof quote !== "function" || offer !== undefined
          : !valid(offer, binding.effect)) ||
        typeof submit !== "function" ||
        typeof lookup !== "function"
      )
        throw Error("Invalid hosted adapter");
      return { binding, offer, input };
    },
  );
  return { ...route, hosted: adapters, operations };
}

export function nextAlarm(state, now = Date.now()) {
  return Math.min(
    ...state.jobs.map((j) => j.expires),
    ...(state.operations ?? []).map((x) => {
      if (!x.hosted) return x.until;
      if (x.notice?.due) return Math.min(x.notice.due, x.until);
      if (x.destination && x.status === "approval_required")
        return Date.parse(x.expires_at);
      if (x.status === "queued") return now;
      if (x.status === "claimed")
        return Math.min(
          x.reference ? x.nextRead : Infinity,
          Date.parse(x.expires_at),
        );
      return x.until;
    }),
  );
}

// This transition and its alarm are persisted before any network operation.
// A crash between submit and saving the reference can only cause uncertainty.
export function take(state, now) {
  const x = state.operations?.find(
    (x) =>
      x.hosted &&
      (x.status === "queued" ||
        (x.status === "claimed" && x.reference && x.nextRead <= now)),
  );
  if (!x || !x.approved_at || Date.parse(x.expires_at) <= now) return;
  if (x.status === "queued") {
    x.status = "claimed";
    x.lease = crypto.randomUUID();
  }
  x.nextRead = now + 30000;
  return structuredClone(x);
}

export function settle(state, job, result, now) {
  const x = state.operations?.find(
    (x) =>
      x.operation_id === job.operation_id &&
      x.lease === job.lease &&
      x.revision === job.revision,
  );
  if (!x || x.status !== "claimed" || x.reference !== job.reference) return;
  if (
    result.reference &&
    typeof result.reference === "string" &&
    result.reference.length <= 160 &&
    (!x.reference || x.reference === result.reference)
  ) {
    x.reference = result.reference;
    x.nextRead = now + 3000;
    return;
  }
  const finish = (status, receipt) =>
    operations(
      state,
      "finish",
      {
        operation_id: x.operation_id,
        lease: x.lease,
        revision: x.revision,
        status,
        receipt,
      },
      now,
    );
  if (finish(result.status, result.receipt).status === "invalid")
    finish("uncertain");
}

export async function perform(job, routes, env) {
  const matches = routes
    .filter((r) => r.enabled && r.personal && r.receiver === job.hosted)
    .flatMap((r) => r.hosted ?? [])
    .filter(
      (a) =>
        same(a.binding, job.binding) &&
        same(resolveTerms(a, job.inputs), job.terms),
    );
  const unknown = { status: "uncertain" };
  if (
    matches.length !== 1 ||
    !job.approved_at ||
    !job.lease ||
    job.status !== "claimed" ||
    Date.parse(job.expires_at) <= Date.now()
  )
    return job.reference ? unknown : { status: "failed" };
  const [adapter] = matches;
  const context = {
    id: job.operation_id,
    revision: job.revision,
    expires: Date.parse(job.expires_at),
    terms: structuredClone(job.terms),
    env,
  };
  try {
    if (!job.reference) {
      const ref = await adapter.submit(context);
      if (ref === false) return { status: "failed" }; // Explicit refusal before any effect.
      return typeof ref === "string" && ref ? { reference: ref } : unknown;
    }
    const receipt = await adapter.lookup(context, job.reference);
    if (receipt === false) return { status: "failed" };
    if (receipt === null) return { reference: job.reference };
    return typeof receipt === "string" && receipt
      ? { status: "completed", receipt }
      : unknown;
  } catch {
    return job.reference ? { reference: job.reference } : unknown;
  }
}
