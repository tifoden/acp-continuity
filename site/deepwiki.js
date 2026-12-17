// Read exactly one public DeepWiki tool. Remote instructions are never executed.
const endpoint = "https://mcp.deepwiki.com/mcp";
const version = "2025-11-25";
const tool = "read_wiki_structure";
const limit = 192 * 1024;
const encoder = new TextEncoder();

function check(ok) {
  if (!ok) throw new Error("Public repository lookup unavailable");
}

async function readBody(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      check(size <= limit);
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

// A stateless request gets a single JSON-RPC reply in JSON or one SSE event.
function reply(text, type, id) {
  if (type === "text/event-stream") {
    const events = text.split(/\r?\n\r?\n/).filter((e) => /^data:/m.test(e));
    check(events.length === 1 && !/^event:(?! *message\r?$)/m.test(events[0]));
    text = events[0]
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
  } else {
    check(type === "application/json");
  }
  const msg = JSON.parse(text);
  check(
    msg?.jsonrpc === "2.0" &&
      msg.id === id &&
      !("error" in msg) &&
      !("method" in msg) &&
      msg.result &&
      typeof msg.result === "object" &&
      !Array.isArray(msg.result),
  );
  return msg.result;
}

export async function readTopics(repo) {
  check(
    typeof repo === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/.test(
        repo,
      ),
  );
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 25000);
  async function post(id, method, params) {
    const headers = {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    };
    if (method !== "initialize") headers["MCP-Protocol-Version"] = version;
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      signal: controller.signal,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    check(response.status === (id === undefined ? 202 : 200));
    const body = await readBody(response);
    if (id === undefined) return check(!body);
    const type = /^(application\/json|text\/event-stream)(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/i.exec(
      response.headers.get("Content-Type")?.trim() || "",
    );
    check(type);
    return reply(body, type[1].toLowerCase(), id);
  }
  try {
    const server = await post(1, "initialize", {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: "acp-connect", version: "0.2.0" },
    });
    check(server.protocolVersion === version && server.capabilities?.tools);
    await post(undefined, "notifications/initialized", {});
    const { tools } = await post(2, "tools/list", {});
    check(Array.isArray(tools));
    const matches = tools.filter((t) => t?.name === tool);
    const schema = matches[0]?.inputSchema;
    check(
      matches.length === 1 &&
        schema?.type === "object" &&
        schema.properties?.repoName?.type === "string" &&
        Array.isArray(schema.required) &&
        schema.required.length === 1 &&
        schema.required[0] === "repoName",
    );

    const result = await post(3, "tools/call", {
      name: tool,
      arguments: { repoName: repo },
    });
    check(
      (result.isError === undefined || result.isError === false) &&
        Array.isArray(result.content) &&
        result.content.length === 1 &&
        result.content[0]?.type === "text",
    );
    const text = result.content[0].text;
    check(
      typeof text === "string" &&
        !/[\p{Cs}\p{Bidi_Control}]/u.test(text) &&
        (result.structuredContent === undefined ||
          result.structuredContent?.result === text),
    );
    const [title, ...lines] = text.split(/\r?\n/);
    check(title.toLowerCase() === `available pages for ${repo.toLowerCase()}:`);
    const topics = lines.map((l) => l.trim()).filter(Boolean);
    check(
      topics.length > 0 &&
        topics.length <= 1000 &&
        topics.every(
          (line) =>
            /^- \d+(?:\.\d+)* \S/.test(line) &&
            line.length <= 512 &&
            !/\p{Cc}/u.test(line),
        ),
    );
    const hash = await crypto.subtle.digest("SHA-256", encoder.encode(text));
    const digest = Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    return { digest, topics };
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}
