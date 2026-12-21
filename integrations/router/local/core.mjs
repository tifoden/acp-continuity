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
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  checkInput,
  disclose,
  choose,
  dispatch,
  keyFor,
  policy,
  validateGrant,
  validateNative,
} from "./policy.mjs";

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
const info = { name: "acp-continuity-router", version: "0.5.0" };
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
    const state = {
      client,
      tools: available,
      last: performance.now(),
      changes: 0,
    };
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      state.changes++;
      state.last = -Infinity;
    });
    client.onclose = () => {
      state.closed = true;
    };
    return state;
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
  return replace(file, { grants });
}
export function replace(file, document) {
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(document, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(temp, file);
}
export function options(file) {
  const data = load(file);
  guard(
    Object.keys(data).every((k) => ["policy", "grants", "native"].includes(k)),
  );
  const { grants = [], native = [], policy: p = {} } = data;
  guard(
    Array.isArray(grants) &&
      grants.length <= 128 &&
      (grants.length || native.length),
  );
  policy(p);
  validateNative(native);
  grants.forEach(validateGrant);
  return { grants, native, policy: p };
}
export function read(file) {
  const data = options(file);
  guard(!data.native.length && !Object.keys(data.policy).length);
  return data.grants;
}
async function refresh(peer, ttl) {
  guard(!peer.closed);
  if (performance.now() - peer.last < ttl) return;
  if (!peer.refresh)
    peer.refresh = (async () => {
      const epoch = peer.changes;
      let cursor;
      const tools = [];
      for (let i = 0; i < 16; i++) {
        const p = await peer.client.listTools(cursor ? { cursor } : {}, {
          timeout: 15000,
        });
        tools.push(...p.tools);
        cursor = p.nextCursor;
        if (cursor == null) break;
      }
      guard(cursor == null && tools.length <= 1024 && epoch === peer.changes);
      peer.tools = tools;
      peer.last = performance.now();
    })().finally(() => {
      peer.refresh = null;
    });
  await peer.refresh;
}
const common = {
  type: "object",
  additionalProperties: false,
  required: ["query"],
  properties: { query: { type: "string", minLength: 1, maxLength: 2048 } },
};
function expose(catalog, skill) {
  const name =
    "acp_" +
    skill.replaceAll(".", "_").slice(0, 42) +
    "_" +
    hash(skill).slice(0, 10);
  guard(!catalog.has(name) || catalog.get(name).skill === skill);
  catalog.set(name, {
    skill,
    definition: {
      name,
      description: "Approved read for " + skill,
      inputSchema: common,
      annotations: { readOnlyHint: true },
    },
  });
}
function normalize(result, map) {
  guard(!result.isError && Array.isArray(result.content));
  if (!map)
    return {
      content: result.content,
      ...(result.structuredContent
        ? { structuredContent: result.structuredContent }
        : {}),
    };
  let text;
  if (map.field) {
    guard(Object.hasOwn(result.structuredContent, map.field));
    text = result.structuredContent[map.field];
  } else {
    guard(
      result.content.length && result.content.every((c) => c.type === "text"),
    );
    text = result.content.map((c) => c.text).join("\n");
  }
  guard(
    typeof text === "string" &&
      text.trim() &&
      Buffer.byteLength(text) <= 1048576,
  );
  return { content: [{ type: "text", text }] };
}
export async function open(
  grants,
  {
    native = [],
    policy: rules = {},
    history,
    current = () => true,
    diagnose = false,
  } = {},
) {
  let p = policy(rules);
  validateNative(native);
  grants.forEach(validateGrant);
  const peers = new Map(),
    routes = [],
    catalog = new Map(),
    unavailable = [];
  let stopped = false;
  const connecting = new Map();
  async function live(source) {
    guard(!stopped && current());
    const id = source.id;
    const existing = peers.get(id);
    if (!existing.closed) return existing;
    if (!connecting.has(id))
      connecting.set(
        id,
        connect(source)
          .then(async (next) => {
            if (stopped) {
              await next.client.close();
              guard(false);
            }
            peers.set(id, next);
            return next;
          })
          .finally(() => connecting.delete(id)),
      );
    return connecting.get(id);
  }
  const close = () => {
    stopped = true;
    return Promise.allSettled(
      [...peers.values()].filter(Boolean).map((peer) => peer.client.close()),
    );
  };
  try {
    const sources = new Map();
    for (const { source } of grants) {
      guard(
        source.pin &&
          safe(source.name) &&
          source.id.match(/^\d+\/[A-Za-z0-9_.-]+$/),
      );
      guard(
        !sources.has(source.id) ||
          hash(sources.get(source.id)) === hash(source),
      );
      sources.set(source.id, source);
    }
    guard(sources.size <= 16);
    await Promise.all(
      [...sources].map(async ([id, row]) => {
        try {
          peers.set(id, await connect(row));
        } catch {
          unavailable.push(id);
        }
      }),
    );
    function register(only) {
      for (const [priority, g] of grants.entries()) {
        if (only && only !== g.source.id) continue;
        const { source, signature, tool, map } = g,
          peer = peers.get(source.id);
        if (!peer) continue;
        const t = peer.tools.find((t) => t.name === tool);
        if (!t || hash(t) !== signature) {
          unavailable.push(source.id + "/" + tool);
          continue;
        }
        const schema = t.inputSchema;
        if (
          map &&
          !(
            Object.hasOwn(schema.properties ?? {}, map.argument) &&
            schema.properties[map.argument].type === "string" &&
            (schema.required ?? []).every(
              (k) => k === map.argument || Object.hasOwn(map.fixed ?? {}, k),
            ) &&
            Object.keys(map.fixed ?? {}).every(
              (k) => schema.properties[k]?.type === "string",
            )
          )
        ) {
          unavailable.push(source.id + "/" + tool);
          continue;
        }
        let validate;
        try {
          validate = (
            schema.$schema?.includes("2020-12")
              ? new Ajv2020({
                  strict: false,
                  ownProperties: true,
                  validateFormats: false,
                })
              : validator
          ).compile(schema);
        } catch {
          unavailable.push(source.id + "/" + tool);
          continue;
        }
        const key = hash([tool, schema, t.outputSchema, t.description]);
        const name = "acp_" + tool.slice(0, 42) + "_" + key.slice(0, 10);
        if (map) expose(catalog, map.skill);
        else {
          guard(!catalog.has(name) || catalog.get(name).skill === key);
          catalog.set(name, {
            skill: key,
            definition: {
              name,
              description: t.description || tool,
              inputSchema: schema,
              annotations: { readOnlyHint: true },
            },
          });
        }
        routes.push({
          skill: map?.skill ?? key,
          priority,
          tool,
          map,
          provider: source.id,
          key: keyFor(source.id, source.pin, signature, map),
          terms: g.terms ?? {},
          bind(input) {
            const args = map
              ? { ...map.fixed, [map.argument]: input.query }
              : input;
            if (map?.fixed) checkInput(args, p);
            guard(
              validate(args) &&
                (!schema.properties ||
                  Object.keys(args).every((k) =>
                    Object.hasOwn(schema.properties, k),
                  )),
            );
            let epoch, peer;
            return {
              async prepare() {
                config(source);
                peer = await live(source);
                await refresh(peer, p.cacheMs ?? 0);
                const matches = peer.tools.filter((x) => x.name === tool);
                guard(matches.length === 1 && hash(matches[0]) === signature);
                epoch = peer.changes;
              },
              async send() {
                config(source);
                guard(
                  !stopped &&
                    current() &&
                    !peer.closed &&
                    epoch === peer.changes,
                );
                return normalize(
                  await peer.client.callTool(
                    { name: tool, arguments: args },
                    undefined,
                    { timeout: 30000 },
                  ),
                  map,
                );
              },
            };
          },
        });
      }
    }
    register();
    let recovering;
    async function rediscover() {
      if (recovering) return recovering;
      guard(!stopped && current());
      const missing = [...sources].filter(([id]) => !peers.has(id));
      recovering = Promise.all(
        missing.map(async ([id, row]) => {
          const peer = await connect(row).catch(() => null);
          if (!peer) return;
          try {
            guard(!stopped && current());
          } catch {
            await peer.client.close();
            return;
          }
          peers.set(id, peer);
          unavailable.splice(unavailable.indexOf(id), 1);
          register(id);
        }),
      ).finally(() => {
        recovering = null;
      });
      return recovering;
    }
    for (const [i, r] of native.entries()) {
      expose(catalog, r.skill);
      routes.push({
        skill: r.skill,
        priority: i - 100,
        provider: r.provider,
        key: keyFor(r),
        native: r,
      });
    }
    guard(catalog.size || diagnose);
    const resolveTool = (key) =>
      catalog.has(key)
        ? key
        : [...catalog].find(([, e]) => e.skill === key)?.[0];
    const group = (skill) => routes.filter((r) => r.skill === skill);
    function permitted(skill, args, stage) {
      if (p.approvedQueries && stage !== "source")
        guard(
          Object.hasOwn(p.approvedQueries, skill) &&
            Object.keys(args).length === 1 &&
            p.approvedQueries[skill].includes(args.query),
        );
      checkInput(args, p);
    }
    function candidates(skill, target, input, stage = "call") {
      const pin = p.pins?.[skill];
      return group(skill).map((r) => {
        if ((pin && r.provider !== pin) || (target && r.provider !== target))
          return { ...r, excluded: "provider restricted" };
        const args = r.native
          ? { [r.native.argument ?? "query"]: input.query }
          : r.map
            ? { ...r.map.fixed, [r.map.argument]: input.query }
            : input;
        try {
          disclose(p, r, stage, args);
        } catch {
          return { ...r, excluded: "disclosure restricted" };
        }
        const checks = p.checks?.[skill];
        return {
          ...r,
          stage,
          fieldCount: Object.keys(args).length,
          checks,
          key: checks ? keyFor(r.key, checks) : r.key,
        };
      });
    }
    const sourceToken = Symbol(),
      destToken = Symbol();
    return {
      close,
      rediscover,
      get missing() {
        return sources.size - peers.size;
      },
      updatePolicy(next) {
        p = policy(next);
      },
      unavailable,
      get tools() {
        return [...catalog.values()].map((v) => v.definition);
      },
      doctor() {
        return {
          unavailable,
          tools: catalog.size,
          routes: routes.length,
          missingPins: Object.entries(p.pins ?? {})
            .filter(
              ([skill, id]) => !group(skill).some((r) => r.provider === id),
            )
            .map(([s]) => s),
          missingCredentials: native
            .filter((n) => !process.env[n.secret])
            .map((n) => n.provider),
        };
      },
      async explain(key, args) {
        guard(current());
        const name = resolveTool(key);
        guard(name);
        const { skill } = catalog.get(name);
        args ??= { query: p.approvedQueries?.[skill]?.[0] ?? "example" };
        permitted(skill, args);
        const report = await choose(
          candidates(skill, undefined, args),
          args,
          p,
          history,
          true,
        );
        return { skill, ...report, unavailable };
      },
      async transfer(id, args) {
        const t = p.transfers?.find((x) => x.id === id);
        guard(t && current());
        const src = routes.filter(
          (r) => r.provider === t.source && r.tool === t.tool,
        );
        guard(src.length === 1);
        const name = resolveTool(src[0].skill),
          destination = resolveTool(t.skill);
        guard(
          name &&
            catalog.get(name).definition.inputSchema !== common &&
            destination &&
            group(t.skill).filter((r) => r.provider === t.destination)
              .length === 1,
        );
        guard(!p.pins?.[t.skill] || p.pins[t.skill] === t.destination);
        if (p.approvedQueries) {
          const sourceRules = p.disclosure?.filter(
            (r) =>
              r.provider === t.source &&
              r.stage === "source" &&
              r.tool === t.tool &&
              !r.skill,
          );
          guard(
            sourceRules?.some((r) =>
              Object.keys(args).every(
                (k) =>
                  Array.isArray(r.fields[k]) && r.fields[k].includes(args[k]),
              ),
            ),
          );
        }
        const { result } = await this.call(name, args, t.source, sourceToken);
        const data = result.structuredContent;
        const fields = Object.keys(t.fields);
        const query = fields
          .map((key) => {
            guard(
              data &&
                Object.hasOwn(data, key) &&
                t.fields[key].includes(data[key]),
            );
            return data[key];
          })
          .join(" ");
        const output = await this.call(
          destination,
          { query },
          t.destination,
          destToken,
        );
        return {
          ...output,
          provenance: {
            source: t.source,
            tool: t.tool,
            fields,
            destination: t.destination,
          },
        };
      },
      async call(name, args, target, token) {
        const stage =
          token === sourceToken
            ? "source"
            : token === destToken
              ? "destination"
              : "call";
        guard(current());
        const entry = catalog.get(name);
        guard(entry);
        const { skill } = entry;
        guard(args && typeof args === "object" && !Array.isArray(args));
        if (entry.definition.inputSchema === common)
          guard(
            Object.keys(args).length === 1 &&
              typeof args.query === "string" &&
              args.query.trim() &&
              args.query.length <= 2048,
          );
        const started = p;
        const input = structuredClone(args);
        permitted(skill, input, stage);
        const winner = await choose(
          candidates(skill, target, input, stage),
          input,
          p,
          history,
        );
        guard(winner);
        try {
          guard(current() && started === p);
        } catch (e) {
          winner.vote?.resolve(false);
          throw e;
        }
        return dispatch(winner, input, history);
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
