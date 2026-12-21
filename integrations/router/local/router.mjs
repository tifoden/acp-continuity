#!/usr/bin/env node
import { impact, policy } from "./policy.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  defaultFile,
  open,
  scan,
  options,
  save,
  connect,
  grant,
  snapshot,
  guard,
} from "./core.mjs";

async function main() {
  const {
    positionals: [cmd, ...rest],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string", multiple: true },
      config: { type: "string" },
      help: { type: "boolean" },
      example: { type: "boolean" },
      mapped: { type: "boolean" },
      skills: { type: "boolean" },
      developer: { type: "boolean" },
      public: { type: "boolean" },
    },
  });
  const file = resolve(v.config ?? defaultFile);
  if (!cmd || v.help)
    return console.log(`acp-router scan | init [--from PATH ... | --example] [--config PATH]
acp-router impact POLICY_FILE [--config PATH]
acp-router export-policy NEW_FILE | import-policy FILE NEW_CONFIG [--config PATH]
acp-router pilot --public (send three fixed public queries)
acp-router recover [GRANT_ID] --config SIGNED_FILE
acp-router signed --config SIGNED_FILE
acp-router doctor | explain SKILL | transfer RULE [--config PATH]
acp-router demo [--mapped | --skills | --developer] --config NEW_FILE (public read endpoints)
acp-router manage | history | rate EVENT_ID up|down [--config PATH]
acp-router config | list | serve [--config PATH]
acp-router call TOOL '{"argument":"value"}' [--config PATH]
Only select trusted servers restricted to reads. Private inputs belong in your MCP host, never in shell arguments.`);
  if (cmd === "pilot") {
    guard(v.public && !rest.length && Object.keys(v).length === 1);
    const { pilot } = await import("./pilot.mjs");
    const report = await pilot();
    console.log(JSON.stringify(report, null, 2));
    if (!report.results.every((r) => r.passed)) process.exitCode = 2;
    return;
  }
  if (cmd === "recover") {
    guard(v.config && rest.length <= 1);
    const client = (await import("./verified.mjs")).verified(file);
    console.log(JSON.stringify(await client.recover(rest[0])));
    return;
  }
  if (cmd === "signed") {
    guard(v.config && !rest.length);
    return serve((await import("./verified.mjs")).verified(file));
  }
  const snippet = () =>
    console.log(
      JSON.stringify(
        {
          mcpServers: {
            "acp-router": {
              command: process.execPath,
              args: [fileURLToPath(import.meta.url), "serve", "--config", file],
            },
          },
        },
        null,
        2,
      ),
    );
  if (cmd === "config") return snippet();
  if (cmd === "demo") {
    guard(v.config && !existsSync(file));
    if (v.developer) {
      guard(!v.skills);
      v.skills = true;
    }
    guard(!(v.skills && v.mapped));
    const sources = scan([
      fileURLToPath(
        new URL(v.skills ? "./skills.json" : "./example.json", import.meta.url),
      ),
    ]).map(snapshot);
    const approved = [
      "search_cloudflare_documentation",
      "microsoft_docs_search",
      "read_wiki_structure",
    ];
    const maps = [
      { skill: "docs.workers.search.v1", argument: "query" },
      { skill: "docs.azure.search.v1", argument: "query" },
      { skill: "repo.index.v1", argument: "repoName" },
    ];
    const all = [];
    if (v.skills) {
      approved.push("web_search_exa");
      maps.push({
        skill: "web.search.v1",
        argument: "query",
        fixed: {
          objective:
            "Prefer primary sources and official documentation. Include relevant source URLs.",
        },
      });
    }
    const results = await Promise.all(
      sources.map(async (src, i) => {
        const p = await connect(src).catch(() => null);
        if (!p) return null;
        try {
          const tool = p.tools.find((t) => t.name === approved[i]);
          if (!tool) return null;
          const entry = grant(src, tool);
          if (v.mapped || v.skills) entry.map = maps[i];
          if (v.skills && i < 3)
            entry.map.skill = i === 2 ? "repository.read.v1" : "docs.lookup.v1";
          const extras = [];
          if (v.developer && src.name === "learn")
            for (const [name, skill, argument] of [
              ["microsoft_docs_fetch", "docs.fetch.v1", "url"],
              ["microsoft_code_sample_search", "code.samples.v1", "query"],
            ]) {
              const t = p.tools.find((x) => x.name === name);
              if (t)
                extras.push({ ...grant(src, t), map: { skill, argument } });
            }
          return [entry, ...extras];
        } finally {
          await p.client.close();
        }
      }),
    );
    results.forEach((r, i) => {
      if (r) all.push(...r);
      else console.error("Unavailable: " + sources[i].id);
    });
    guard(v.config && !existsSync(file));
    save(file, all);
    snippet();
    return;
  }
  if (cmd === "scan" || cmd === "init") {
    guard(!(v.example && v.from));
    const rows = scan(
      v.example
        ? [fileURLToPath(new URL("./example.json", import.meta.url))]
        : v.from,
    );
    rows.forEach((r, i) =>
      console.log(i + 1, r.id, r.kind, JSON.stringify(r.file)),
    );
    if (!rows.length)
      return console.log(
        "No servers found. Try init --example or --from FILE.",
      );
    if (cmd === "scan") return;
    guard(process.stdin.isTTY);
    guard(!rows.some((row) => row.file === file));
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const grants = [];
    async function choose(label, items) {
      const selection = (await rl.question(label)).trim();
      if (!selection) return [];
      const idx = selection.split(/[ ,]+/).map(Number);
      guard(idx.every((i) => Number.isInteger(i) && items[i - 1]));
      return [...new Set(idx)].map((i) => items[i - 1]);
    }
    try {
      const chosen = await choose(
        "Check the source files first. Enter trusted server numbers in priority order to launch/connect and list tools (blank cancels): ",
        rows,
      );
      for (const row of chosen) {
        const pinned = snapshot(row);
        let peer;
        try {
          peer = await connect(pinned);
        } catch {
          console.error("Unavailable: " + row.id);
          continue;
        }
        try {
          console.log(row.id);
          peer.tools.forEach((t, i) =>
            console.log(
              i + 1,
              t.name,
              t.annotations?.readOnlyHint ? "read hint" : "unverified",
            ),
          );
          const allowed = await choose(
            "Grant ongoing access only to verified read tools by number (blank skips): ",
            peer.tools,
          );
          grants.push(...allowed.map((t) => grant(pinned, t)));
        } finally {
          await peer.client.close();
        }
      }
      if (!grants.length) return;
      if (existsSync(file)) {
        const previous = options(file);
        guard(
          !previous.native.length &&
            !Object.keys(previous.policy).length &&
            !previous.grants.some((g) => g.map || g.terms),
        );
      }
      if (
        (await rl.question(
          "Replace grants in " +
            JSON.stringify(file) +
            "? Type save to confirm: ",
        )) !== "save"
      )
        return;
      save(file, grants);
      snippet();
    } finally {
      rl.close();
    }
    return;
  }
  guard(
    [
      "doctor",
      "impact",
      "export-policy",
      "import-policy",
      "explain",
      "transfer",
      "list",
      "call",
      "serve",
      "manage",
      "history",
      "rate",
    ].includes(cmd),
  );
  const settings = options(file);
  if (cmd === "impact") {
    guard(rest.length === 1);
    console.log(
      JSON.stringify(
        impact(settings, JSON.parse(readFileSync(rest[0], "utf8"))),
        null,
        2,
      ),
    );
    return;
  }
  if (cmd === "export-policy" || cmd === "import-policy") {
    const exporting = cmd === "export-policy";
    guard(rest.length === (exporting ? 1 : 2));
    const next = exporting
      ? settings.policy
      : policy(JSON.parse(readFileSync(rest[0], "utf8")));
    const document = exporting ? next : { ...settings, policy: next };
    writeFileSync(rest.at(-1), JSON.stringify(document, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    if (!exporting)
      console.log(
        JSON.stringify({
          changed: [
            ...new Set([...Object.keys(settings.policy), ...Object.keys(next)]),
          ].filter(
            (k) =>
              JSON.stringify(settings.policy[k]) !== JSON.stringify(next[k]),
          ),
          active: false,
        }),
      );
    return;
  }
  const history = settings.policy.history
    ? (await import("./history.mjs")).history(file + ".sqlite")
    : null;
  if (cmd === "manage") {
    const server = await (await import("./manage.mjs")).manage(file, history);
    console.log(
      "Private link. Open locally and do not share. Expires in 15 minutes.\n" +
        server.url,
    );
    setTimeout(() => {
      server.close();
      history?.close();
    }, 900000).unref();
    return;
  }
  if (cmd === "history" || cmd === "rate") {
    guard(history);
    if (cmd === "rate") history.rate(...rest);
    console.log(JSON.stringify(history.recent(), null, 2));
    history.close();
    return;
  }
  if (cmd === "serve")
    return serve(
      await (await import("./live.mjs")).live(file, settings, history),
    );
  const session = await open(settings.grants, {
    ...settings,
    diagnose: cmd === "doctor",
    history,
    current: () => JSON.stringify(options(file)) === JSON.stringify(settings),
  });
  if (session.unavailable.length)
    console.error(
      "Unavailable grants: " +
        session.unavailable.length +
        ". Other tools remain available.",
    );
  {
    try {
      if (cmd === "doctor") {
        const report = session.doctor();
        if (
          report.unavailable.length ||
          report.missingPins.length ||
          report.missingCredentials.length
        )
          process.exitCode = 2;
        console.log(JSON.stringify(report, null, 2));
      } else if (cmd === "explain") {
        guard(rest.length === 1);
        console.log(JSON.stringify(await session.explain(rest[0]), null, 2));
      } else if (cmd === "transfer") {
        guard(rest.length === 1 && !process.stdin.isTTY);
        let raw = "";
        process.stdin.setEncoding("utf8");
        for await (const part of process.stdin) {
          raw += part;
          guard(raw.length <= 65536);
        }
        console.log(
          JSON.stringify(await session.transfer(rest[0], JSON.parse(raw))),
        );
      } else if (cmd === "list")
        console.log(JSON.stringify(session.tools, null, 2));
      else {
        guard(rest.length === 2);
        console.log(
          JSON.stringify(await session.call(rest[0], JSON.parse(rest[1]))),
        );
      }
    } finally {
      await session.close();
    }
    return;
  }
}
async function serve(session) {
  const server = new Server(
    { name: "acp-router", version: "0.5.0" },
    { capabilities: { tools: { listChanged: true } } },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: session.tools,
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const { result, eventId } = await session.call(
        params.name,
        params.arguments ?? {},
      );
      return eventId
        ? { ...result, _meta: { "acp-continuity/eventId": eventId } }
        : result;
    } catch {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "Route unavailable or result unconfirmed. Check the source before retrying.",
          },
        ],
      };
    }
  });
  server.onclose = () => void session.close();
  await server.connect(new StdioServerTransport());
  session.start?.(() => server.sendToolListChanged());
  process.stdin.once("end", () => void server.close());
}
main().catch(() => {
  console.error(
    "Check the command, granted inputs, connection and source definitions. No automatic retry.",
  );
  process.exitCode = 1;
});
