import Ajv2020 from "ajv/dist/2020.js";
import {
  readFileSync,
  statSync,
  existsSync,
  writeFileSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { parse as jsonc } from "jsonc-parser";
import { parse as toml } from "smol-toml";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import Ajv from "ajv";
import { selectRoute } from "./routing.mjs";

const home = homedir(),
  app =
    process.env.APPDATA ||
    join(
      home,
      process.platform === "darwin" ? "Library/Application Support" : ".config",
    );
export const locations = [
  join(home, ".claude.json"),
  join(app, "Claude/claude_desktop_config.json"),
  join(home, ".cursor/mcp.json"),
  join(app, "Code/User/mcp.json"),
  join(home, ".gemini/settings.json"),
  join(home, ".codeium/windsurf/mcp_config.json"),
  join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml"),
];
export const defaultFile = join(home, ".acp", "router.json");
export function guard(
  v,
  msg = "Invalid or changed configuration. Run init to review again.",
) {
  if (!v) throw new Error(msg);
}
const validator = new Ajv({
  strict: false,
  ownProperties: true,
  validateFormats: false,
  addUsedSchema: false,
});
const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const safe = (x) => typeof x === "string" && /^[a-zA-Z0-9_.-]{1,100}$/.test(x);
function load(file) {
  guard(statSync(file).isFile() && statSync(file).size < 4194304);
  const src = readFileSync(file, "utf8"),
    errors = [];
  const data = file.endsWith(".toml")
    ? toml(src)
    : jsonc(src, errors, { allowTrailingComma: true });
  guard(!errors.length && data);
  return data;
}
function entries(file) {
  const doc = load(file);
  const map = doc.mcpServers ?? doc.servers ?? doc.mcp_servers ?? {};
  return Object.entries(map).filter(
    ([name, c]) =>
      safe(name) &&
      c &&
      typeof c === "object" &&
      c.enabled !== false &&
      !c.disabled &&
      !/^(acp[-_]router|acp-continuity-router)$/i.test(name) &&
      !JSON.stringify([c.command, c.args]).match(/acp(?:-continuity)?-router/),
  );
}
export function scan(files = locations) {
  const rows = [];
  for (const [i, file] of files.entries()) {
    if (!existsSync(file)) continue;
    try {
      for (const [name, c] of entries(file)) {
        const kind = c.command
          ? "stdio"
          : c.url || c.httpUrl
            ? "http"
            : "unsupported";
        rows.push({ id: i + 1 + "/" + name, file: resolve(file), name, kind });
      }
    } catch {
      console.error("Skipped unreadable configuration " + (i + 1));
    }
  }
  return rows;
}
const info = { name: "acp-continuity-router", version: "0.1.0" };
function config(row) {
  const c = entries(row.file).find(([k]) => k === row.name)?.[1];
  guard(c && (!row.pin || hash(c) === row.pin));
  return c;
}
export function snapshot(row) {
  return { ...row, pin: hash(config(row)) };
}
function variable(k) {
  guard(/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) && process.env[k]);
  return process.env[k];
}
function expand(s) {
  guard(typeof s === "string");
  return s.replace(/\$\{(?:env:)?(\w+)\}/g, (_, k) => variable(k));
}
function expandMap(o) {
  return Object.fromEntries(
    Object.entries(o ?? {}).map(([k, v]) => [k, expand(v)]),
  );
}
export async function connect(row) {
  const c = config(row);
  let transport;
  guard(!c.env_vars?.length && !c.oauth);
  if (c.command) {
    guard(
      !c.url &&
        !c.httpUrl &&
        typeof c.command === "string" &&
        (!c.args || Array.isArray(c.args)),
    );
    transport = new StdioClientTransport({
      command: c.command,
      args: (c.args ?? []).map(expand),
      env: expandMap(c.env),
      cwd: c.cwd || dirname(row.file),
      stderr: "ignore",
    });
  } else {
    guard(
      !c.type || ["http", "streamable-http", "streamableHttp"].includes(c.type),
    );
    const u = new URL(c.url || c.httpUrl);
    guard(
      !u.username &&
        !u.password &&
        !u.hash &&
        (u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["127.0.0.1", "[::1]"].includes(u.hostname))),
    );
    const headers = new Headers(expandMap(c.headers || c.http_headers));
    for (const [k, v] of Object.entries(c.env_http_headers ?? {}))
      headers.set(k, variable(v));
    if (c.bearer_token_env_var)
      headers.set(
        "Authorization",
        "Bearer " + variable(c.bearer_token_env_var),
      );
    transport = new StreamableHTTPClientTransport(u, {
      requestInit: { headers },
      fetch: (url, opts) => {
        guard(String(url) === u.href);
        return fetch(url, { ...opts, redirect: "error" });
      },
    });
  }
  const client = new Client(info);
  try {
    await client.connect(transport, { timeout: 15000 });
    let cursor;
    const tools = [];
    for (let n = 0; n < 16; n++) {
      const list = await client.listTools(cursor ? { cursor } : {}, {
        timeout: 15000,
      });
      tools.push(...list.tools);
      cursor = list.nextCursor;
      if (cursor == null) break;
    }
    guard(cursor == null && tools.length <= 1024);
    const available = tools.filter(
      (t) =>
        safe(t.name) &&
        t.inputSchema?.type === "object" &&
        t.annotations?.readOnlyHint !== false &&
        !t.annotations?.destructiveHint &&
        t.execution?.taskSupport !== "required",
    );
    guard(new Set(available.map((t) => t.name)).size === available.length);
    return { client, tools: available };
  } catch (e) {
    await client.close();
    throw e;
  }
}
export function grant(row, tool) {
  return { source: row, tool: tool.name, signature: hash(tool) };
}
export function save(file, grants) {
  guard(grants.length);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  if (existsSync(file)) guard(Array.isArray(load(file).grants));
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify({ grants }, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(temp, file);
}
export function read(file) {
  const { grants } = load(file);
  guard(Array.isArray(grants) && grants.length && grants.length <= 128);
  return grants;
}
export async function open(grants) {
  const peers = new Map(),
    routes = [],
    catalog = new Map();
  const close = () =>
    Promise.allSettled(
      [...peers.values()].filter(Boolean).map((p) => p.client.close()),
    );
  try {
    for (const { source } of grants) {
      guard(source.pin && safe(source.name));
      peers.set(source.id, null);
    }
    guard(peers.size <= 16);
    const settled = await Promise.allSettled(
      [...peers.keys()].map(async (id) => {
        const row = grants.find((g) => g.source.id === id).source;
        peers.set(id, await connect(row));
      }),
    );
    guard(
      settled.every((x) => x.status === "fulfilled"),
      "Cannot connect to an approved server. Check credentials and source settings.",
    );
    const variants = new Map();
    for (const { source, tool, signature } of grants) {
      const peer = peers.get(source.id);
      const t = peer.tools.find((t) => t.name === tool);
      guard(
        t && hash(t) === signature,
        "Tool definition changed. Run init to review again.",
      );
      const key = hash([tool, t.inputSchema, t.outputSchema, t.description]);
      const validate = (
        t.inputSchema.$schema?.includes("2020-12")
          ? new Ajv2020({
              strict: false,
              ownProperties: true,
              validateFormats: false,
            })
          : validator
      ).compile(t.inputSchema);
      variants.set(key, { tool: t, provider: source.id });
      routes.push({
        enabled: true,
        provider: source.id,
        capability: "read." + key,
        effect: "read",
        pattern: "text",
        priority: 128 - routes.length,
        peer,
        tool: t,
        source,
        signature,
        validate,
      });
    }
    for (const [key, { tool }] of variants) {
      const name = "acp_" + tool.name.slice(0, 42) + "_" + key.slice(0, 10);
      guard(!catalog.has(name));
      catalog.set(name, {
        capability: "read." + key,
        definition: {
          name,
          description: tool.description || tool.name,
          inputSchema: tool.inputSchema,
          annotations: { readOnlyHint: true },
        },
      });
    }
    return {
      close,
      tools: [...catalog.values()].map((v) => v.definition),
      async call(name, args) {
        const capability = catalog.get(name)?.capability;
        guard(capability);
        const plan = selectRoute(routes, { capability });
        guard(plan.status === "selected");
        const { peer, tool, source, signature, validate } = plan.route;
        config(source);
        guard(
          validate(args) &&
            (!tool.inputSchema.properties ||
              Object.keys(args).every((k) =>
                Object.hasOwn(tool.inputSchema.properties, k),
              )),
        );
        const current = await peer.client.listTools({}, { timeout: 15000 });
        let page = current;
        for (let n = 0; n < 15 && page.nextCursor != null; n++) {
          page = await peer.client.listTools(
            { cursor: page.nextCursor },
            { timeout: 15000 },
          );
          current.tools.push(...page.tools);
        }
        const matches = current.tools.filter((t) => t.name === tool.name);
        guard(
          page.nextCursor == null &&
            matches.length === 1 &&
            hash(matches[0]) === signature,
          "Tool drift. No call sent.",
        );
        const result = await peer.client.callTool(
          { name: tool.name, arguments: args },
          undefined,
          { timeout: 30000 },
        );
        guard(!result.isError && Array.isArray(result.content));
        return {
          provider: source.id,
          result: {
            content: result.content,
            ...(result.structuredContent
              ? { structuredContent: result.structuredContent }
              : {}),
          },
        };
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
