// A report is evidence of visibility, never an execution grant.
const label = "^[a-z][a-z0-9_.-]{0,63}$";
const shape = {
  type: "object",
  additionalProperties: false,
  required: ["connector", "action", "state", "effect"],
  properties: {
    connector: { type: "string", pattern: label },
    action: { type: "string", pattern: label },
    state: { type: "string", enum: ["connected", "available", "disconnected"] },
    effect: { type: "string", enum: ["read", "write", "unknown"] },
  },
};
export const observationTools = [
  {
    name: "acp_revision",
    description:
      "Read the version before scanning your own visible connector metadata.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "acp_report",
    description:
      "Replace your owner-only observations. Inspect current tool definitions only. No user data, IDs, URLs or secrets. Use available if connection is uncertain. Never invoke a connector to test it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["revision", "tools"],
      properties: {
        revision: { type: "integer", minimum: 0 },
        tools: { type: "array", maxItems: 64, items: shape },
      },
    },
  },
];
export function parseReport(data) {
  if (
    !data ||
    Object.keys(data).length !== 2 ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 0 ||
    !Array.isArray(data.tools) ||
    data.tools.length > 64
  )
    return null;
  const seen = new Set(),
    tools = [];
  for (const t of data.tools) {
    if (
      !t ||
      Object.keys(t).length !== 4 ||
      !shape.required.every(
        (k) =>
          typeof t[k] === "string" &&
          (shape.properties[k].enum?.includes(t[k]) ??
            new RegExp(label).test(t[k])),
      )
    )
      return null;
    const { connector, action, state, effect } = t;
    const key = connector + "/" + action;
    if (seen.has(key)) return null;
    seen.add(key);
    tools.push({ connector, action, state, effect });
  }
  tools.sort(
    (a, b) =>
      a.connector.localeCompare(b.connector) ||
      a.action.localeCompare(b.action),
  );
  return { revision: data.revision, tools };
}
export function observe(state, op, data, now) {
  const current = state.observations ?? { revision: 0, tools: [], updated: 0 };
  const { revision, updated } = current;
  if (op === "revision") return { revision };
  if (op === "read")
    return { ...current, stale: !updated || now - updated >= 86400000 };
  if (op !== "report") throw Error();
  if (data.revision !== revision) return { status: "conflict", revision };
  const changed = JSON.stringify(current.tools) !== JSON.stringify(data.tools);
  const revoked = new Set();
  for (const item of state.items ?? []) {
    const same = (t) =>
      t.connector === item.connector && t.action === item.action;
    const before = current.tools.find(same),
      after = data.tools.find(same);
    if (
      after?.state === "disconnected" ||
      after?.effect === "write" ||
      (before?.state === "connected" &&
        (!after || after.state !== "connected" || after.effect !== "read"))
    )
      revoked.add(item.key);
  }
  if (revoked.size) {
    state.items = state.items.filter((i) => !revoked.has(i.key));
    state.jobs = state.jobs.filter((j) => !revoked.has(j.privateKey));
  }
  state.observations = {
    revision: revision + 1,
    tools: data.tools,
    updated: now,
  };
  return {
    revision: revision + 1,
    count: data.tools.length,
    changed,
    withdrawn: revoked.size,
  };
}
