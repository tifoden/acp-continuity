#!/usr/bin/env node
import { existsSync } from "node:fs";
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
  read,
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
    },
  });
  const file = resolve(v.config ?? defaultFile);
  if (!cmd || v.help)
    return console.log(`acp-router scan | init [--from PATH ... | --example] [--config PATH]
acp-router demo --config NEW_FILE (three public documentation servers)
acp-router config | list | serve [--config PATH]
acp-router call TOOL '{"argument":"value"}' [--config PATH]
Only select trusted servers restricted to reads. Private inputs belong in your MCP host, never in shell arguments.`);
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
    const sources = scan([
      fileURLToPath(new URL("./example.json", import.meta.url)),
    ]).map(snapshot);
    const approved = [
      "search_cloudflare_documentation",
      "microsoft_docs_search",
      "read_wiki_structure",
    ];
    const all = [];
    for (const [i, src] of sources.entries()) {
      const p = await connect(src);
      try {
        all.push(
          grant(
            src,
            p.tools.find((t) => t.name === approved[i]),
          ),
        );
      } finally {
        await p.client.close();
      }
    }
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
        const peer = await connect(pinned);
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
  guard(["list", "call", "serve"].includes(cmd));
  const session = await open(read(file));
  if (cmd !== "serve") {
    try {
      if (cmd === "list") console.log(JSON.stringify(session.tools, null, 2));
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
  const server = new Server(
    { name: "acp-router", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: session.tools,
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      return (await session.call(params.name, params.arguments ?? {})).result;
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
  process.stdin.once("end", () => void server.close());
}
main().catch(() => {
  console.error(
    "Check the command, granted inputs, connection and source definitions. No automatic retry.",
  );
  process.exitCode = 1;
});
