// Keep the native connector session and its data on the provider side.
// list() returns authorized local descriptors with read(filter) closures.
import { inventory } from "./personal.mjs";
export function receiver({ origin, key, list, observed }) {
  if (
    !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    new URL(origin).origin !== origin ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw Error("Invalid pairing");
  async function post(path, body) {
    const r = await fetch(origin + path, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw Error("Receiver request failed");
    return r.json();
  }
  async function catalog() {
    const tools = (await list()).filter(
      (t) =>
        t.connected === true &&
        t.effect === "read" &&
        typeof t.read === "function",
    );
    const metadata = tools.map(
      ({ connector, account, action, effect, output }) => ({
        connector,
        account,
        action,
        effect,
        output,
      }),
    );
    if (!inventory(metadata)) throw Error("Invalid inventory");
    return { metadata, tools };
  }
  return {
    async refresh() {
      const { metadata } = await catalog();
      return post("/inventory", { tools: metadata });
    },
    async run(event, publicHandler) {
      const claim = await post("/claim", event ? { event } : {});
      if (!claim.job) return claim;
      if (!claim.personal)
        return publicHandler
          ? publicHandler(claim)
          : post("/complete", { job: claim.job, answer: "unavailable" });
      if (!claim.personal || !claim.job || !(claim.expires > Date.now()))
        throw Error("Expected a live private claim");
      if (claim.personal.source === "observed") {
        let answer = "unavailable";
        try {
          const result = await observed(claim);
          if (
            typeof result === "string" &&
            result.trim() &&
            result.length <= 600 &&
            !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(result)
          )
            answer = result;
        } catch {
          /* Do not disclose local errors. */
        }
        return post("/complete", { job: claim.job, answer });
      }
      let answer = "unavailable";
      try {
        const { metadata, tools } = await catalog();
        const i = inventory(metadata).findIndex(
          (t) => t.id === claim.personal.id,
        );
        if (i >= 0 && Date.now() < claim.expires) {
          const value = await tools[i].read(claim.subject);
          if (
            metadata[i].output === "count" &&
            Number.isSafeInteger(value) &&
            value >= 0 &&
            value <= 999999999
          )
            answer = String(value);
          if (
            metadata[i].output === "summary" &&
            typeof value === "string" &&
            value.trim() &&
            value.length <= 600 &&
            !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)
          )
            answer = value;
        }
      } catch {
        /* Never forward native error details. */
      }
      return post("/complete", { job: claim.job, answer });
    },
  };
}

// Adapt an authenticated MCP client. A trusted local policy supplies the
// account binding, input validation and projection, never a remote description.
export async function discoverReads(client, authorize) {
  const seen = new Set(),
    pages = new Set(),
    reads = [];
  let cursor;
  do {
    if (pages.has(cursor) || pages.size >= 8) throw Error("Invalid pagination");
    pages.add(cursor);
    const page = await client.listTools(cursor ? { cursor } : {});
    for (const tool of page.tools) {
      if (seen.has(tool.name) || seen.size >= 256)
        throw Error("Invalid catalog");
      seen.add(tool.name);
      if (
        tool.annotations?.readOnlyHint !== true ||
        tool.annotations.destructiveHint === true
      )
        continue;
      const grant = await authorize(structuredClone(tool));
      if (!grant?.connected || grant.effect !== "read") continue;
      const { connector, account, output, action } = grant;
      reads.push({
        connector,
        account,
        output,
        action,
        effect: "read",
        connected: true,
        async read(filter) {
          const args = grant.input(filter);
          const result = await client.callTool({
            name: tool.name,
            arguments: args,
          });
          if (result.isError) throw Error("Read unavailable");
          return grant.project(result);
        },
      });
    }
    cursor = page.nextCursor;
    if (
      cursor !== undefined &&
      (typeof cursor !== "string" || !cursor || cursor.length > 512)
    )
      throw Error("Invalid cursor");
  } while (cursor);
  return reads;
}

// Subscribe before the first scan, serialize writes and coalesce bursts.
// Receivers without change events can opt into bounded metadata-only refreshes.
export function synchronize(
  agent,
  { subscribe, intervalMs = 0, onError = () => {} } = {},
) {
  if (
    intervalMs !== 0 &&
    (!Number.isSafeInteger(intervalMs) || intervalMs < 30000)
  )
    throw Error("Invalid refresh interval");
  let dirty = false,
    running,
    closed = false;
  function refresh() {
    if (closed) return Promise.resolve();
    dirty = true;
    if (!running)
      running = (async () => {
        while (dirty && !closed) {
          dirty = false;
          try {
            await agent.refresh();
          } catch {
            onError(new Error("Inventory refresh failed"));
          }
        }
      })().finally(() => {
        running = undefined;
        if (dirty && !closed) refresh();
      });
    return running;
  }
  const unsubscribe = subscribe?.(refresh);
  const timer = intervalMs ? setInterval(refresh, intervalMs) : null;
  timer?.unref?.();
  return {
    ready: refresh(),
    refresh,
    async close() {
      closed = true;
      clearInterval(timer);
      unsubscribe?.();
      await running;
    },
  };
}

export function syncMcp({
  client,
  authorize,
  origin,
  key,
  subscribe,
  intervalMs = 300000,
  onError,
}) {
  const agent = receiver({
    origin,
    key,
    list: () => discoverReads(client, authorize),
  });
  const sync = synchronize(agent, { subscribe, intervalMs, onError });
  return { ...sync, run: agent.run };
}
