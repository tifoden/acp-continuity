// Adapt the tool definitions the host already gives the model.
// Only stable service aliases and action identifiers cross the boundary.
import { parseReport } from "./observation.mjs";
import { synchronize } from "./receiver.mjs";

export function definitions(sources) {
  const tools = [];
  for (const source of sources) {
    const { connector, tools: entries, state = "available" } = source;
    for (const entry of entries) {
      const group = entry.functionDeclarations ??
        entry.function_declarations ?? [entry.function ?? entry];
      for (const d of group) {
        if (
          !d?.name ||
          d.name.startsWith("acp_") ||
          (d.type && d.type !== "function" && !d.input_schema)
        )
          continue;
        const action = d.name.toLowerCase();
        const effect =
          d.annotations?.destructiveHint === true
            ? "write"
            : d.annotations?.readOnlyHint === true
              ? "read"
              : "unknown";
        tools.push({ connector, action, state, effect });
      }
    }
  }
  const report = parseReport({ revision: 0, tools });
  if (!report) throw Error("Unsafe, conflicting or excessive tool identifiers");
  return report.tools;
}

export function observeTools({
  scan,
  request,
  subscribe,
  intervalMs = 300000,
  onError,
}) {
  const agent = {
    async refresh() {
      const { revision } = await request("acp_revision", {});
      const tools = definitions(await scan());
      const result = await request("acp_report", { revision, tools });
      if (
        result?.status === "conflict" ||
        result?.revision !== revision + 1 ||
        result.count !== tools.length
      )
        throw Error("Report conflict");
      return result;
    },
  };
  return synchronize(agent, { subscribe, intervalMs, onError });
}

export function reportHTTP(origin, key) {
  if (
    !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    new URL(origin).origin !== origin ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw Error("Invalid pairing");
  return async (name, args) => {
    if (!["acp_revision", "acp_report"].includes(name))
      throw Error("Unexpected operation");
    const post = name === "acp_report";
    const payload = post ? parseReport(args) : null;
    if (post && !payload) throw Error("Invalid report");
    const res = await fetch(origin + "/observations", {
      method: post ? "POST" : "GET",
      redirect: "manual",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10000),
      ...(post ? { body: JSON.stringify(payload) } : {}),
    });
    if (!res.ok) throw Error("Observation exchange failed");
    return res.json();
  };
}
