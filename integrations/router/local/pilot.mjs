// Explicit public workload only. Never read a user's existing grants.
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
const jobs = [
  [
    "docs.lookup.v1",
    "CORS Access-Control-Allow-Origin HTTP header",
    [/Access-Control-Allow-Origin/i, /developers\.cloudflare\.com/i],
  ],
  [
    "repository.read.v1",
    "modelcontextprotocol/typescript-sdk",
    [/client/i, /server/i],
  ],
  [
    "web.search.v1",
    "site:modelcontextprotocol.io specification Streamable HTTP Origin header",
    [/modelcontextprotocol\.io/i, /origin/i],
  ],
];
export async function pilot(
  cli = fileURLToPath(new URL("./router.mjs", import.meta.url)),
) {
  const start = performance.now(),
    dir = mkdtempSync(join(tmpdir(), "acp-public-")),
    file = join(dir, "router.json");
  const client = new Client({ name: "public-check", version: "1" });
  try {
    execFileSync(
      process.execPath,
      [cli, "demo", "--skills", "--config", file],
      { timeout: 70000 },
    );
    const config = JSON.parse(readFileSync(file, "utf8"));
    config.policy = {
      quoteMs: 12000,
      approvedQueries: Object.fromEntries(
        jobs.map(([skill, q]) => [skill, [q]]),
      ),
      pins: { "docs.lookup.v1": "1/workers" },
    };
    writeFileSync(file, JSON.stringify(config));
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, "serve", "--config", file],
      }),
    );
    const { tools } = await client.listTools();
    const invoke = (skill, query) =>
      client.callTool({
        name: tools.find((t) => t.description.endsWith(skill)).name,
        arguments: { query },
      });
    const setupMs = Math.round(performance.now() - start);
    const t = performance.now();
    const results = await Promise.all(
      jobs.map(async ([skill, q, checks]) => {
        const r = await invoke(skill, q);
        return {
          skill,
          passed:
            !r.isError && checks.every((re) => re.test(r.content[0].text)),
        };
      }),
    );
    const report = {
      setupMs,
      batchMs: Math.round(performance.now() - t),
      results,
    };
    return report;
  } finally {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await pilot(process.argv[2]);
  console.log(JSON.stringify(report, null, 2));
  assert(report.results.every((r) => r.passed));
}
