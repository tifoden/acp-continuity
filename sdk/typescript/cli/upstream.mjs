import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { check, decode, LIMIT, object } from "../dist/wire.js";
import { mediaType } from "../dist/transport.js";

const info = { name: "acp-bridge", version: "0.4.0" };
export const validId = (x) =>
  typeof x === "string" && /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/.test(x);
function one(items) {
  check(Array.isArray(items) && items.length === 1);
  return items[0];
}
function text(part) {
  check(
    typeof part.text === "string" &&
      !["data", "url", "raw"].some((k) => Object.hasOwn(part, k)),
  );
  return part.text;
}
const completed = (text) => ({ status: "completed", text });
async function a2a(
  { target, token, task, action, arguments: args },
  journal,
  wait,
  signal,
) {
  const base = target.replace(/\/$/, "").replace(/\/message:send$/, "");
  async function request(path, body) {
    const mime = "application/a2a+json";
    const res = await fetch(base + path, {
      signal,
      redirect: "error",
      method: body ? "POST" : "GET",
      headers: {
        "A2A-Version": "1.0",
        "Content-Type": mime,
        Accept: mime,
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
    check(
      res.status === 200 &&
        [mime, "application/json"].some((t) =>
          mediaType(res.headers.get("content-type") ?? undefined, t),
        ),
    );
    const chunks = [];
    let n = 0;
    for await (const b of res.body) {
      n += b.length;
      check(n <= LIMIT);
      chunks.push(b);
    }
    return decode(Buffer.concat(chunks));
  }
  let current;
  if (!journal?.task) {
    const part =
      action === "read" &&
      Object.keys(args).length === 1 &&
      typeof args.text === "string"
        ? { text: args.text }
        : { data: args };
    const reply = await request("/message:send", {
      message: { messageId: randomUUID(), role: "ROLE_USER", parts: [part] },
      ...(task ? { configuration: { returnImmediately: true } } : {}),
    });
    if ("message" in reply) {
      const m = reply.message;
      check(
        !("task" in reply) &&
          m.role === "ROLE_AGENT" &&
          typeof m.messageId === "string" &&
          m.messageId,
      );
      const out = completed(text(one(m.parts)));
      journal?.record(out.status);
      return out;
    }
    check(task && object(reply.task));
    current = reply.task;
  }
  const end = performance.now() + wait * 1000;
  while (true) {
    current ??= await request("/tasks/" + journal.task);
    const { id, contextId, status } = current;
    check(
      validId(id) &&
        typeof contextId === "string" &&
        contextId.length > 0 &&
        contextId.length <= 256 &&
        /^TASK_STATE_[A-Z_]+$/.test(status.state),
    );
    const state = status.state.slice(11).toLowerCase();
    const result =
      state === "completed"
        ? completed(text(one(one(current.artifacts).parts)))
        : { status: state };
    journal.record(state, id, contextId);
    if (
      !["working", "submitted"].includes(state) ||
      performance.now() + 1000 > end
    )
      return result;
    await pause(1000, undefined, { signal });
    current = null;
  }
}

function output(r, field) {
  check(!r.isError);
  let value;
  if (field) {
    check(Object.hasOwn(r.structuredContent, field));
    value = r.structuredContent[field];
  } else if (r.structuredContent != null)
    value = one(Object.values(r.structuredContent));
  else {
    const item = one(r.content);
    check(item.type === "text");
    value = item.text;
  }
  check(typeof value === "string");
  return completed(value);
}

// The 2025 Tasks wire format predates the newer Tasks extension.
// Use SDK transports with one outstanding request and no submission retry.
async function taskClient(transport, signal) {
  let active;
  transport.onmessage = (m) => {
    if (!("id" in m)) return;
    if (active && m.id === active.id && object(m.result))
      active.resolve(m.result);
    else active?.reject(new Error("Unexpected MCP reply"));
  };
  transport.onclose = transport.onerror = () =>
    active?.reject(new Error("MCP disconnected"));
  signal.addEventListener("abort", () => active?.reject(signal.reason), {
    once: true,
  });
  await transport.start();
  async function rpc(method, params) {
    signal.throwIfAborted();
    const id = randomUUID();
    try {
      return await new Promise((resolve, reject) => {
        active = { resolve, reject, id };
        transport.send({ jsonrpc: "2.0", method, params, id }).catch(reject);
      });
    } finally {
      active = null;
    }
  }
  const protocolVersion = "2025-11-25";
  const hello = await rpc("initialize", {
    protocolVersion,
    clientInfo: info,
    capabilities: {},
  });
  check(
    hello.protocolVersion === protocolVersion &&
      object(hello.capabilities?.tasks?.requests?.tools?.call),
  );
  transport.setProtocolVersion?.(protocolVersion);
  await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return { listTools: (p) => rpc("tools/list", p), rpc };
}

async function mcp(config, journal, wait, signal) {
  const { target, tool, token, field, task, legacy, action, argument } = config;
  const transport = Array.isArray(target)
    ? new StdioClientTransport({
        command: target[0],
        args: target.slice(1),
        stderr: "ignore",
        maxBufferSize: LIMIT,
      })
    : new StreamableHTTPClientTransport(new URL(target), {
        fetch: (url, opts) => {
          check(String(url) === new URL(target).href);
          const headers = new Headers(opts?.headers);
          if (token) headers.set("Authorization", "Bearer " + token);
          return fetch(url, {
            ...opts,
            headers,
            redirect: "error",
            signal: AbortSignal.any([
              signal,
              ...(opts?.signal ? [opts.signal] : []),
            ]),
          });
        },
      });
  const client = task
    ? null
    : new Client(info, {
        mode: legacy ? "legacy" : "auto",
        probe: { timeoutMs: 2500 },
      });
  try {
    if (client) await client.connect(transport, { signal, timeout: 15000 });
    const session = client ?? (await taskClient(transport, signal));
    let current;
    if (!journal?.task) {
      const matches = [];
      let cursor;
      for (let i = 0; i < 16; i++) {
        const page = await session.listTools(cursor ? { cursor } : {}, {
          signal,
        });
        matches.push(...page.tools.filter((t) => t.name === tool));
        cursor = page.nextCursor;
        if (cursor == null) break;
        check(typeof cursor === "string" && cursor);
      }
      check(cursor == null);
      const selected = one(matches);
      let args = config.arguments;
      if (action === "read") {
        const hints = selected.annotations;
        check(
          hints?.readOnlyHint !== false &&
            !hints?.destructiveHint &&
            (!task || hints?.readOnlyHint === true),
        );
        if (!task) {
          const schema = selected.inputSchema,
            props = schema.properties,
            key = argument || one(Object.keys(props));
          check(
            Object.hasOwn(props, key) &&
              props[key].type === "string" &&
              (schema.required ?? []).every((k) => k === key),
          );
          args = { [key]: args.text };
        }
      }
      const params = { name: tool, arguments: args };
      if (!task) {
        const out = output(await client.callTool(params, { signal }), field);
        journal?.record(out.status);
        return out;
      }
      check(["optional", "required"].includes(selected.execution?.taskSupport));
      current = (await session.rpc("tools/call", { ...params, task: {} })).task;
      check(object(current));
    }
    const end = performance.now() + wait * 1000;
    while (true) {
      current ??= await session.rpc("tasks/get", { taskId: journal.task });
      const key = current.taskId,
        state = current.status === "cancelled" ? "canceled" : current.status;
      check(validId(key) && (!journal.task || journal.task === key));
      if (state === "completed") {
        if (!journal.task) journal.record("working", key);
        const out = output(
          await session.rpc("tasks/result", { taskId: key }),
          field,
        );
        journal.record(state, key);
        return out;
      }
      journal.record(state, key);
      const delay = Math.max(1000, current.pollInterval ?? 1000);
      check(Number.isSafeInteger(delay));
      if (state !== "working" || performance.now() + delay > end)
        return { status: state };
      await pause(delay, undefined, { signal });
      current = null;
    }
  } finally {
    await (client ?? transport).close();
  }
}

export async function invoke(config, journal, wait = 0) {
  const signal = AbortSignal.timeout((wait + 23) * 1000);
  const out = await (config.tool ? mcp : a2a)(config, journal, wait, signal);
  check(!config.token || !JSON.stringify(out).includes(config.token));
  return out;
}
