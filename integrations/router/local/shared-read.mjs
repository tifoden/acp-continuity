// Public queries only. Use a temporary grant and history file for this probe.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "acp-public-read-"));
const file = join(dir, "demo.json");
const cli =
  process.argv[2] ?? fileURLToPath(new URL("./router.mjs", import.meta.url));
function run(...args) {
  return JSON.parse(
    execFileSync(process.execPath, [cli, ...args, "--config", file], {
      encoding: "utf8",
      timeout: 90000,
    }),
  );
}
try {
  run("demo", "--mapped");
  const { grants } = JSON.parse(readFileSync(file, "utf8"));
  const search = grants.filter((g) =>
    ["workers", "learn"].includes(g.source.name),
  );
  assert.equal(search.length, 2);
  for (const g of search) g.map.skill = "docs.cors.search.v1";
  const policy = { history: true, weights: { quality: 1 } };
  const save = () =>
    writeFileSync(file, JSON.stringify({ grants: search, policy }));
  save();
  const [tool] = run("list");
  const query = "CORS Access-Control-Allow-Origin HTTP response header";
  const rows = [];
  for (const [reason, expected, domain] of [
    ["initial order", 0, "developers.cloudflare.com"],
    ["synthetic downvote", 1, "learn.microsoft.com"],
    ["owner pin", 0, "developers.cloudflare.com"],
  ]) {
    if (reason === "owner pin") {
      policy.pins = { [search[0].map.skill]: search[0].source.id };
      save();
    }
    const { provider, result, eventId } = run(
      "call",
      tool.name,
      JSON.stringify({ query }),
    );
    assert.equal(provider, search[expected].source.id);
    const text = result.content[0].text;
    const evidence =
      text.includes(domain) && /Access-Control-Allow-Origin/i.test(text);
    rows.push({ reason, provider, evidence });
    if (!expected && rows.length === 1) run("rate", eventId, "down");
  }
  assert.equal(run("history").length, 3);
  console.log(
    JSON.stringify({ at: new Date().toISOString(), query, rows }, null, 2),
  );
  assert(rows.every((r) => r.evidence));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
