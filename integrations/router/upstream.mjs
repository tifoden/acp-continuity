// One approved read per exchange. URLs and binding names come only from the
// operator's allowlist. The deployment must also restrict DNS/IP egress.
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const bodyLimit = 256 * 1024;
const textLimit = 6 * 1024;

function check(ok) {
  if (!ok) throw new Error("MCP provider unavailable");
}

function endpointFor(route) {
  const url = new URL(route.url);
  check(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      !url.search,
  );
  // Require a public DNS name, never a literal address or a local alias.
  check(
    /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname) &&
      !/\.(localhost|local|internal|home|lan|localdomain|arpa|onion|nip\.io|sslip\.io)$/.test(
        url.hostname,
      ),
  );
  return url;
}

function binding(env, name) {
  check(
    typeof name === "string" &&
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
      Object.hasOwn(env, name),
  );
  const value = env[name];
  check(typeof value === "string" && /^[!-~]+$/.test(value));
  return value;
}

function reply(message, id) {
  check(
    message?.jsonrpc === "2.0" &&
      message.id === id &&
      !("error" in message) &&
      !("method" in message) &&
      message.result &&
      typeof message.result === "object" &&
      !Array.isArray(message.result),
  );
  return message.result;
}

// Some servers keep the SSE stream open after the matching reply.
async function readReply(response, id) {
  const type = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  check(type === "application/json" || type === "text/event-stream");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = response.body.getReader();
  let bytes = 0,
    buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        check(type === "application/json");
        return reply(JSON.parse(buffer + decoder.decode()), id);
      }
      bytes += value.byteLength;
      check(bytes <= bodyLimit);
      buffer += decoder.decode(value, { stream: true });
      if (type !== "text/event-stream") continue;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        check(!/^event:(?! *message\r?$)/m.test(event));
        const message = JSON.parse(data);
        if (
          message?.jsonrpc === "2.0" &&
          message.id === undefined &&
          message.method?.startsWith("notifications/")
        )
          continue;
        return reply(message, id);
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function discover(post, route, listing) {
  const entries = new Map();
  let id = 2,
    cursor,
    tool;
  const seen = new Set();
  do {
    const page = await post(id++, "tools/list", cursor ? { cursor } : {});
    check(Array.isArray(page.tools));
    for (const entry of page.tools) {
      if (listing || route.discovered) {
        check(typeof entry?.name === "string" && !entries.has(entry.name));
        entries.set(entry.name, entry);
      }
      if (listing || entry?.name !== route.tool) continue;
      check(!tool);
      tool = entry;
    }
    cursor = page.nextCursor;
    if (cursor == null) break;
    check(
      typeof cursor === "string" &&
        cursor.length &&
        seen.size < 3 &&
        !seen.has(cursor),
    );
    seen.add(cursor);
  } while (cursor);
  if (listing) return Array.from(entries.values());
  if (route.discovered) check(readArgument(tool, route) === route.argument);
  const schema = tool?.inputSchema;
  check(
    schema?.type === "object" &&
      tool.annotations?.readOnlyHint !== false &&
      tool.annotations?.destructiveHint !== true &&
      Object.hasOwn(schema.properties, route.argument) &&
      schema.properties[route.argument]?.type === "string" &&
      Array.isArray(schema.required) &&
      schema.required.length === 1 &&
      schema.required[0] === route.argument,
  );
  return id;
}

function resultText(result, token) {
  check(
    (result.isError === undefined || result.isError === false) &&
      Array.isArray(result.content) &&
      result.content.length > 0,
  );
  const text = result.content
    .map((part) => {
      check(part?.type === "text" && typeof part.text === "string");
      return part.text;
    })
    .join("\n");
  check(
    text.trim() &&
      !/[\p{Cs}\p{Bidi_Control}\0]/u.test(text) &&
      (!token || !text.includes(token)),
  );
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= textLimit) return text;
  return (
    new TextDecoder().decode(bytes.subarray(0, textLimit - 3), {
      stream: true,
    }) + "…"
  );
}

function readArgument(tool, grant) {
  const schema = tool?.inputSchema;
  const trustedPublic =
    grant.allowUnannotatedPublicReads === true &&
    !grant.secret &&
    !grant.org &&
    tool?.annotations?.readOnlyHint === undefined;
  if (
    (!trustedPublic && tool?.annotations?.readOnlyHint !== true) ||
    tool?.annotations?.destructiveHint === true ||
    schema?.type !== "object" ||
    !Array.isArray(schema.required) ||
    schema.required.length !== 1
  )
    return;
  const field = schema.required[0];
  if (
    typeof field === "string" &&
    /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(field) &&
    Object.hasOwn(schema.properties ?? {}, field) &&
    schema.properties[field].type === "string"
  )
    return field;
}

// A discovery grant authorizes an already restricted read-only server.
// Descriptions, URLs, credentials and effects never come from remote metadata.
export async function discoverRoutes(grant, env = {}) {
  check(
    grant.transport === "mcp" &&
      grant.enabled === true &&
      grant.effect === "read" &&
      grant.discover === "restricted-reads" &&
      /^[a-z][a-z0-9]{0,14}$/.test(grant.namespace),
  );
  const entries = await session(grant, undefined, env, true);
  return entries.flatMap((tool) => {
    const argument = readArgument(tool, grant);
    if (!argument || !/^[a-z][a-z0-9_-]{0,39}$/.test(tool.name)) return [];
    const capability = grant.namespace + "." + tool.name;
    return [
      {
        ...grant,
        discover: undefined,
        discovered: true,
        tool: tool.name,
        argument,
        capability,
        description:
          "Read " + tool.name + " using " + argument + " as the subject.",
      },
    ];
  });
}

export function callUpstream(route, subject, env = {}) {
  return session(route, subject, env, false);
}

async function session(route, subject, env, listing) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), listing ? 8000 : 25000);
  try {
    const url = endpointFor(route);
    check(
      listing ||
        (typeof route.tool === "string" &&
          route.tool &&
          typeof route.argument === "string" &&
          route.argument &&
          typeof subject === "string" &&
          subject.trim() &&
          subject.length <= 2048 &&
          (route.effect === undefined || route.effect === "read")),
    );
    const headers = {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    };
    const token =
      route.secret === undefined ? undefined : binding(env, route.secret);
    if (token) headers.Authorization = "Bearer " + token;
    if (route.org !== undefined) headers["X-Org-Id"] = binding(env, route.org);

    async function post(id, method, params) {
      const response = await fetch(url.href, {
        method: "POST",
        headers: { ...headers },
        redirect: "manual",
        signal: controller.signal,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      check(response.status === (id === undefined ? 202 : 200));
      if (id === undefined) {
        await response.body?.cancel();
        return;
      }
      if (method === "initialize" && response.headers.has("mcp-session-id")) {
        const session = response.headers.get("mcp-session-id");
        check(/^[!-~]{1,512}$/.test(session));
        headers["Mcp-Session-Id"] = session;
      }
      return readReply(response, id);
    }

    const server = await post(1, "initialize", {
      protocolVersion: versions[0],
      capabilities: {},
      clientInfo: { name: "acp-router", version: "0.2.0" },
    });
    check(
      versions.includes(server.protocolVersion) && server.capabilities?.tools,
    );
    headers["MCP-Protocol-Version"] = server.protocolVersion;
    await post(undefined, "notifications/initialized", {});
    const callId = await discover(post, route, listing);
    if (listing) return callId;
    const result = await post(callId, "tools/call", {
      name: route.tool,
      arguments: { [route.argument]: subject },
    });
    return { text: resultText(result, token), source: url.origin };
  } catch {
    // Do not expose provider messages, tokens, addresses or request payloads.
    throw new Error("MCP provider unavailable");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
