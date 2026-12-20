import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { connect, scan, snapshot, open, grant } from "./core.mjs";
const dir = mkdtempSync(join(tmpdir(), "router-delay-")),
  file = join(dir, "mcp.json");
function server(name, key, ms) {
  return {
    command: process.execPath,
    args: [
      fileURLToPath(new URL("fixture.mjs", import.meta.url)),
      join(dir, name),
      name,
      key,
      "ok",
      String(ms),
    ],
  };
}
writeFileSync(
  file,
  JSON.stringify({
    mcpServers: {
      one: server("lookup", "term", 40),
      two: server("find", "q", 1),
    },
  }),
);
const rows = scan([file]).map(snapshot),
  peers = await Promise.all(rows.map(connect));
const grants = rows.map((row, i) => ({
  ...grant(row, peers[i].tools[0]),
  map: { skill: "org.example.docs.v1", argument: i ? "q" : "term" },
  terms: { etaMs: i ? 1 : 40 },
}));
const strict = await open(grants.slice(0, 1)),
  cached = await open(grants.slice(0, 1), { policy: { cacheMs: 10000 } }),
  ranked = await open(grants, { policy: { weights: { latency: 1 } } });
const query = "sample",
  modes = {
    direct: () =>
      peers[0].client.callTool({ name: "lookup", arguments: { term: query } }),
    strict: () => strict.call(strict.tools[0].name, { query }),
    cached: () => cached.call(cached.tools[0].name, { query }),
    ranked: () => ranked.call(ranked.tools[0].name, { query }),
  };
const report = {};
const tally = () =>
  ["lookup", "find"].map((n) => readFileSync(join(dir, n), "utf8").split("\n"));
try {
  for (const [mode, run] of Object.entries(modes)) {
    const begin = tally(),
      samples = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      const r = await run();
      samples.push(performance.now() - start);
      assert.equal(
        (r.result ?? r).content[0].text,
        (mode === "ranked" ? "find" : "lookup") + " sample",
      );
    }
    const diff = tally().map((rows, i) => rows.slice(begin[i].length - 1));
    const count = (m) => diff.map((rows) => rows.filter((x) => x === m).length);
    samples.sort((a, b) => a - b);
    report[mode] = {
      medianMs: +((samples[9] + samples[10]) / 2).toFixed(2),
      calls: count("tools/call"),
      lists: count("tools/list"),
    };
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await Promise.all(
    [...peers.map((p) => p.client), strict, cached, ranked].map((s) =>
      s.close(),
    ),
  );
}
