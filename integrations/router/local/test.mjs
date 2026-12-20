import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scan, snapshot, connect, open, grant, save, read } from "./core.mjs";
const dir = mkdtempSync(join(tmpdir(), "acp-local-"));
test("passive scan supports JSONC, TOML and opt-in paths without execution or leaks", () => {
  const a = join(dir, "mcp.json"),
    b = join(dir, "config.toml"),
    marker = join(dir, "marker");
  writeFileSync(
    a,
    "// comment\n" +
      JSON.stringify({
        servers: {
          one: {
            command: process.execPath,
            args: [
              "-e",
              "require('fs').writeFileSync(" +
                JSON.stringify(marker) +
                ",'secret')",
            ],
          },
          two: { disabled: true },
          "acp-router": { command: "node" },
        },
      }),
  );
  writeFileSync(b, '[mcp_servers.example]\nurl="https://example.org/secret"');
  const rows = scan([a, b]);
  assert.equal(rows.length, 2);
  assert(!existsSync(marker));
  assert(!JSON.stringify(rows).includes("secret"));
});
test("one approved route, one call, no extra fields, no secrets copied, no drift", async () => {
  const path = join(dir, "servers.json"),
    file = join(dir, "store"),
    logs = [join(dir, "left"), join(dir, "right")];
  const servers = logs.map((log) => ({
    command: process.execPath,
    args: [
      fileURLToPath(
        new URL("../../../sdk/typescript/test/peer.mjs", import.meta.url),
      ),
      log,
    ],
    env: { DEMO: "secret" },
  }));
  writeFileSync(
    path,
    JSON.stringify({ mcpServers: { one: servers[0], two: servers[1] } }),
  );
  const rows = scan([path]).map(snapshot),
    grants = [];
  for (const row of rows) {
    const c = await connect(row);
    assert.deepEqual(
      c.tools.map((t) => t.name),
      ["stock"],
    );
    grants.push(grant(row, c.tools[0]));
    await c.client.close();
  }
  save(file, grants);
  assert(!readFileSync(file, "utf8").includes("secret"));
  const s = await open(read(file));
  try {
    assert.equal(s.tools.length, 1);
    const name = s.tools[0].name;
    await assert.rejects(s.call("unapproved", {}));
    await assert.rejects(s.call(name, { message: "hi", private: 1 }));
    await assert.rejects(s.call(name, { message: 2 }));
    const r = await s.call(name, { message: "hi" });
    assert.equal(r.provider, "1/one");
    assert.equal(r.result.content[0].text, "hi");
    writeFileSync(path, "{}");
    await assert.rejects(s.call(name, { message: "hi" }));
    assert(!existsSync(logs[1]));
    assert.equal(readFileSync(logs[0], "utf8"), "call\n");
  } finally {
    await s.close();
  }
  await assert.rejects(open(grants));
});
