// One single-owner ledger per receiver. All transitions run inside its inbox.
const ident = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
const text = (x) =>
  typeof x === "string" &&
  x.trim() &&
  x.length <= 1200 &&
  !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(x);
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const safe = (x, d = 0) => {
  if (d > 6) return false;
  if (Array.isArray(x)) return x.length <= 32 && x.every((v) => safe(v, d + 1));
  if (record(x))
    return Object.entries(x).every(
      ([k, v]) =>
        ident.test(k) &&
        !/(password|secret|token|card_?number|cvc|cvv|authorization|api_?key|^constructor$|^prototype$)/i.test(
          k,
        ) &&
        safe(v, d + 1),
    );
  return (
    typeof x === "boolean" ||
    (Number.isSafeInteger(x) && Math.abs(x) < 1e12) ||
    !!(text(x) && !/(?:\d[ -]?){13,19}/.test(x))
  );
};
const canonical = (x) =>
  Array.isArray(x)
    ? x.map(canonical)
    : record(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, canonical(x[k])]),
        )
      : x;
export const same = (a, b) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const effects = ["read", "reservation", "payment", "message"];
export function valid(t, effect) {
  if (
    !record(t) ||
    !Object.keys(t).length ||
    !safe(t) ||
    new TextEncoder().encode(JSON.stringify(t)).length > 3500 ||
    !effects.includes(effect)
  )
    return false;
  const price =
    Number.isSafeInteger(t.total_minor) &&
    t.total_minor >= 0 &&
    typeof t.currency === "string" &&
    /^[A-Z]{3}$/.test(t.currency);
  if (effect === "payment")
    return (
      price &&
      t.total_minor > 0 &&
      [
        "merchant",
        "item",
        "payment_method",
        "fulfillment",
        "cancellation",
      ].every((k) => text(t[k])) &&
      t.recurring === false
    );
  if (effect === "message")
    return ["recipient", "channel", "body"].every((k) => text(t[k]));
  if (effect === "reservation")
    return (
      price &&
      ["service", "start", "cancellation", "location"].every((k) =>
        text(t[k]),
      ) &&
      /(Z|[+-]\d\d:\d\d)$/.test(t.start) &&
      Number.isFinite(Date.parse(t.start)) &&
      Number.isSafeInteger(t.quantity) &&
      t.quantity > 0
    );
  return true;
}
const unavailable = { status: "unavailable" },
  conflict = { status: "conflict" };
const info = (x) => ({
  operation_id: x.operation_id,
  revision: x.revision,
  status: x.status,
  expires_at: x.expires_at,
  ...(x.receipt && { receipt: x.receipt }),
});
export function operations(state, op, d, now, limits = {}) {
  const list = (state.operations = (state.operations ?? []).filter(
    (x) => x.until > now,
  ));
  for (const x of list) {
    if (
      Date.parse(x.expires_at) <= now &&
      ["approval_required", "queued", "claimed"].includes(x.status)
    )
      x.status = x.status === "claimed" ? "uncertain" : "expired";
  }
  const x = list.find((x) => x.operation_id === d.operation_id);
  if (op === "sync") {
    const entries = d.tools;
    if (
      !Array.isArray(entries) ||
      entries.length > (limits.catalog ?? 32) ||
      !entries.every(
        (b) =>
          record(b) &&
          Object.keys(b).length === 5 &&
          [b.account, b.version, b.connector, b.action].every(
            (v) => typeof v === "string" && ident.test(v),
          ) &&
          effects.includes(b.effect),
      ) ||
      new Set(entries.map((b) => b.connector + "/" + b.action)).size !==
        entries.length
    )
      return { status: "invalid" };
    const offers = d.publicOffers ?? [];
    if (
      !Array.isArray(offers) ||
      offers.length > entries.length ||
      offers.some((offer, i) => {
        const binding = entries.find((b) => same(b, offer?.binding));
        return (
          !binding ||
          !["reservation", "payment"].includes(binding.effect) ||
          !valid(offer.terms, binding.effect) ||
          !Number.isSafeInteger(offer.until) ||
          offer.until <= now ||
          offer.until > now + 900000 ||
          offers.slice(0, i).some((other) => same(other.binding, binding))
        );
      })
    )
      return { status: "invalid" };
    for (const item of list) {
      if (!["queued", "approval_required"].includes(item.status)) continue;
      const previous = state.publicOffers?.find((o) =>
        same(o.binding, item.binding),
      );
      const current = offers.find((o) => same(o.binding, item.binding));
      if (
        (previous && !current) ||
        (current &&
          (!same(current.terms, item.terms) ||
            Date.parse(item.expires_at) > current.until))
      )
        item.status = "revoked";
    }
    state.publicOffers = offers.map(({ binding, terms, until }) => ({
      binding,
      terms,
      until,
    }));
    for (const v of list)
      if (
        ["queued", "approval_required"].includes(v.status) &&
        !entries.some((b) => same(b, v.binding))
      )
        v.status = "revoked";
    state.actionCatalog = entries;
    state.actionUpdated = now;
    return { status: "synced", count: entries.length };
  }
  if (op === "catalog")
    return now - state.actionUpdated < 86400000
      ? state.actionCatalog.flatMap((binding) => {
          const offer = state.publicOffers?.find((o) =>
            same(o.binding, binding),
          );
          if (!offer || !d.includeOffers) return [binding];
          return [{ binding, offer: offer.until > now ? offer.terms : null }];
        })
      : [];
  if (op === "inspect")
    return list.map(
      ({
        lease,
        until,
        reference,
        nextRead,
        hosted,
        inputs,
        notice,
        destination,
        ...rest
      }) => rest,
    );
  if (op === "status")
    return x && same(x.binding, d.binding) ? info(x) : unavailable;
  if (op === "claim") {
    const allowed = d.dynamic
      ? now - state.actionUpdated < 86400000
        ? state.actionCatalog
        : []
      : d.allowed;
    for (const v of list)
      if (
        !v.hosted &&
        v.status === "queued" &&
        !allowed?.some((b) => same(v.binding, b))
      )
        v.status = "revoked";
    const item = list.find((v) => !v.hosted && v.status === "queued");
    if (!item) return { status: "empty" };
    item.status = "claimed";
    item.lease = crypto.randomUUID();
    return {
      ...info(item),
      binding: item.binding,
      terms: item.terms,
      lease: item.lease,
      approved_at: item.approved_at,
    };
  }
  if (op === "prepare" || op === "reprice") {
    const prior = op === "reprice";
    if (
      prior &&
      (!x ||
        x.status !== "claimed" ||
        x.lease !== d.lease ||
        x.revision !== d.revision)
    )
      return conflict;
    const binding = prior ? x.binding : d.binding;
    const { operation_id, terms, expires_at } = d;
    if (
      d.dynamic &&
      !(
        now - state.actionUpdated < 86400000 &&
        state.actionCatalog.some((b) => same(b, binding))
      )
    )
      return unavailable;
    if (
      !binding ||
      !valid(terms, binding.effect) ||
      typeof operation_id !== "string" ||
      !/^\d{13}-[a-f0-9-]{36}$/.test(operation_id)
    )
      return { status: "invalid" };
    const activeOffer = state.publicOffers?.find((o) =>
      same(o.binding, binding),
    );
    if (
      !prior &&
      activeOffer &&
      (activeOffer.until <= now ||
        !same(activeOffer.terms, terms) ||
        Date.parse(expires_at) > activeOffer.until)
    )
      return conflict;
    const created = Number(operation_id.slice(0, 13));
    if (
      x &&
      !prior &&
      same(binding, x.binding) &&
      same(terms, x.terms) &&
      expires_at === x.expires_at
    )
      return info(x);
    if (
      x &&
      !prior &&
      (!["approval_required", "queued"].includes(x.status) ||
        d.revision !== x.revision ||
        !same(x.binding, binding))
    )
      return conflict;
    if (!x && list.length >= (limits.operations ?? 12))
      return { status: "busy" };
    if (!x && (d.revision !== undefined || Math.abs(created - now) > 300000))
      return conflict;
    const end = Date.parse(expires_at);
    if (
      typeof expires_at !== "string" ||
      !(end > now && end <= now + (limits.approvalMs ?? 600000)) ||
      new Date(end).toISOString() !== expires_at
    )
      return { status: "invalid" };
    const history = x
      ? [
          ...x.history,
          {
            revision: x.revision,
            status: x.status,
            expires_at: x.expires_at,
            approved_at: x.approved_at,
          },
        ]
      : [];
    if (history.length > (limits.revisions ?? 8)) return conflict;
    const item = {
      operation_id,
      binding,
      ...(op === "prepare" && d.hosted
        ? { hosted: d.hosted, destination: d.destination, inputs: d.inputs }
        : {}),
      terms: canonical(terms),
      expires_at,
      revision: crypto.randomUUID(),
      status: "approval_required",
      history,
      until: created + (limits.retentionMs ?? 86400000),
    };
    if (x) list.splice(list.indexOf(x), 1, item);
    else list.push(item);
    return info(item);
  }
  if (!x || x.revision !== d.revision) return conflict;
  if (op === "approve" || op === "deny") {
    if (op === "approve" && x.approved_at !== undefined) return info(x);
    if (x.status !== "approval_required") return conflict;
    x.status = op === "approve" ? "queued" : "denied";
    if (op === "approve") x.approved_at = now;
    return info(x);
  }
  if (op === "finish" && x.lease && x.lease === d.lease) {
    if (x.status === "completed" || x.status === "failed") return info(x);
    if (
      !["claimed", "uncertain"].includes(x.status) ||
      !["completed", "failed", "uncertain"].includes(d.status)
    )
      return conflict;
    if (d.status === "completed" && (!text(d.receipt) || !safe(d.receipt)))
      return { status: "invalid" };
    x.status = d.status;
    if (d.status === "completed") x.receipt = d.receipt;
    return info(x);
  }
  return conflict;
}

export const requiredTerms = {
  read: [],
  reservation: [
    "service",
    "location",
    "start",
    "quantity",
    "total_minor",
    "currency",
    "cancellation",
  ],
  message: ["channel", "recipient", "body"],
  payment: [
    "merchant",
    "item",
    "total_minor",
    "currency",
    "payment_method",
    "fulfillment",
    "cancellation",
    "recurring",
  ],
};
export function newProposal(now = Date.now()) {
  return {
    operation_id: now + "-" + crypto.randomUUID(),
    expires_at: new Date(now + 300000).toISOString(),
  };
}
const field = { type: "string" };
export const operationTools = [
  {
    name: "acp_actions",
    description:
      "List enabled actions and optional quoted_terms with one fresh operation ID. For a matching quote pass quoted_terms unchanged as terms. Never reissue after a timeout.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "acp_prepare",
    description:
      "For input_schema actions supply only its fields in terms. The server builds the full proposal and waits for approval and completion on this call unless wait_ms is zero. Tell the user to open /review first. Otherwise propose exact terms. Use the operation_id and expires_at returned by acp_actions once per intent. Specify total_minor in integer minor units, currency in ISO 4217, recurring false and a saved payment alias. To change terms include the previous revision. Never send payment credentials. Owner approval required.",
    inputSchema: {
      type: "object",
      properties: {
        tool: field,
        operation_id: field,
        revision: field,
        terms: { type: "object" },
        wait_ms: { type: "integer", minimum: 0, maximum: 90000 },
        expires_at: field,
      },
      required: ["tool", "operation_id", "terms", "expires_at"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "acp_status",
    description:
      "Check the same operation after approval or timeout. Never resubmit on uncertainty.",
    inputSchema: {
      type: "object",
      properties: { tool: field, operation_id: field },
      required: ["tool", "operation_id"],
      additionalProperties: false,
    },
  },
];
export function actions(inboxes) {
  return inboxes
    .filter((r) => r.personal && Array.isArray(r.operations))
    .flatMap((r) =>
      r.operations.map((entry) => {
        const b = entry.binding ?? entry;
        return {
          r,
          b,
          offer: entry.offer,
          input: entry.input,
          tool: [r.provider, b.connector, b.action].join("/"),
        };
      }),
    )
    .filter(
      ({ b, tool }, i, all) =>
        [b.connector, b.action, b.account, b.version].every(
          (v) => typeof v === "string" && ident.test(v),
        ) &&
        effects.includes(b.effect) &&
        all.filter((a) => a.tool === tool).length === 1,
    );
}
