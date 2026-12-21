import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { grant, scan, snapshot, connect, replace } from "./core.mjs";
test(
  "ten upstreams, cold recovery and policy change within one MCP session",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "recovery-"));
    const f = join(dir, "sources.json"),
      cfg = join(dir, "cfg.json");
    const log = (i) => join(dir, "log" + i);
    const local = (name) => fileURLToPath(new URL(name, import.meta.url));
    const servers = Array.from({ length: 10 }, (_, i) => [
      "p" + i,
      {
        command: process.execPath,
        args: [local("./fixture.mjs"), log(i), "lookup", "term", "ok"],
      },
    ]);
    writeFileSync(
      f,
      JSON.stringify({ mcpServers: Object.fromEntries(servers) }),
    );
    const grants = await Promise.all(
      scan([f])
        .map(snapshot)
        .map(async (row, i) => {
          const p = await connect(row);
          try {
            return {
              ...grant(row, p.tools[0]),
              map: { skill: "org.read" + i + ".v1", argument: "term" },
            };
          } finally {
            await p.client.close();
          }
        }),
    );
    const offline = log(9) + ".offline";
    writeFileSync(offline, "");
    const policy = { pins: { "org.read9.v1": "1/p9" } };
    replace(cfg, { grants, policy });
    const host = new Client({ name: "recovery", version: "1" });
    t.after(async () => {
      await host.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const changed = Promise.withResolvers();
    host.setNotificationHandler(ToolListChangedNotificationSchema, () =>
      changed.resolve(),
    );
    await host.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          process.env.ACP_TEST_ROUTER ?? local("./router.mjs"),
          "serve",
          "--config",
          cfg,
        ],
      }),
    );
    const initial = (await host.listTools()).tools;
    assert.equal(initial.length, 9);
    const call = (tool) =>
      host.callTool({ name: tool.name, arguments: { query: "public" } });
    for (const tool of initial)
      assert.equal((await call(tool)).isError, undefined);
    unlinkSync(offline);
    await changed.promise;
    const restored = (await host.listTools()).tools;
    assert.equal(restored.length, 10);
    const last = restored.find((x) => x.description.endsWith("read9.v1"));
    assert(!(await call(last)).isError);
    replace(cfg, { grants, policy: { ...policy, denyTerms: ["public"] } });
    assert((await call(last)).isError);
    replace(cfg, { grants, policy });
    assert(!(await call(last)).isError);
    for (let i = 0; i < 10; i++) {
      const lines = readFileSync(log(i), "utf8").split("\n");
      assert.equal(lines.filter((x) => x === "initialize").length, 2);
      assert.equal(
        lines.filter((x) => x === "tools/call").length,
        i === 9 ? 2 : 1,
      );
    }
  },
);
