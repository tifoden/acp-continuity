import { connect, scan, grant, snapshot, save } from "./core.mjs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const work = [
  [
    "workers",
    "search_cloudflare_documentation",
    { query: "Cloudflare Workers compatibility_date wrangler configuration" },
    /compatibility_date/i,
    /developers\.cloudflare\.com/i,
  ],
  [
    "learn",
    "microsoft_docs_search",
    {
      query:
        "Azure Functions host.json functionTimeout configuration reference",
    },
    /functionTimeout/i,
    /learn\.microsoft\.com/i,
  ],
  [
    "wiki",
    "read_wiki_structure",
    { repoName: "modelcontextprotocol/typescript-sdk" },
    /client/i,
    /server/i,
  ],
];
// Post-hoc follow-up. Score exact reference pages separately from keyword hits.
function referenceRank(name, text) {
  if (name === "workers")
    return (
      [...text.matchAll(/<url>([^<]+)<\/url>/g)].findIndex(
        (m) =>
          m[1] ===
          "https://developers.cloudflare.com/workers/configuration/compatibility-dates/",
      ) + 1
    );
  if (name === "learn")
    return (
      JSON.parse(text).results.findIndex(
        (r) =>
          r.contentUrl?.endsWith(
            "/azure/azure-functions/functions-host-json#functiontimeout",
          ) && /functionTimeout/.test(r.content),
      ) + 1
    );
  return /Server Implementation/.test(text) &&
    /Client Implementation/.test(text)
    ? 1
    : 0;
}
const rows = scan([
  fileURLToPath(new URL("./example.json", import.meta.url)),
]).map(snapshot);
const peers = await Promise.all(rows.map(connect));
const grants = work.map(([, tool], i) =>
  grant(
    rows[i],
    peers[i].tools.find((t) => t.name === tool),
  ),
);
const start = performance.now();
const config = join(mkdtempSync(join(tmpdir(), "acp-bench-")), "grants.json");
const mapped = process.argv.includes("--mapped");
const skills = [
  "docs.workers.search.v1",
  "docs.azure.search.v1",
  "repo.index.v1",
];
if (mapped)
  grants.forEach((g, i) => {
    g.map = { skill: skills[i], argument: Object.keys(work[i][2])[0] };
  });
save(config, grants);
const router = new Client({ name: "router-benchmark", version: "1" });
await router.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [
      process.argv.slice(2).find((x) => x !== "--mapped") ||
        fileURLToPath(new URL("./router.mjs", import.meta.url)),
      "serve",
      "--config",
      config,
    ],
  }),
);
const catalog = await router.listTools();

const report = {
  mapped,
  date: new Date().toISOString(),
  setupMs: Math.round(performance.now() - start),
  tasks: work.map(([provider, tool, input, a, b]) => ({
    provider,
    tool,
    input,
    checks: [a.source, b.source],
  })),
  runs: [],
};
const modes = ["single", "direct", "router"];
try {
  for (let i = 0; i < 3; i++)
    for (const mode of modes.slice(i).concat(modes.slice(0, i))) {
      const t = performance.now();
      const outcomes = await Promise.all(
        work.map(async ([name, tool, args, a, b], idx) => {
          if (mode === "single" && idx !== 0)
            return { name, unavailable: true };
          const s = performance.now();
          try {
            let result;
            if (mode === "router") {
              const route = catalog.tools.find((x) =>
                mapped
                  ? x.description.includes(skills[idx])
                  : x.name.startsWith("acp_" + tool + "_"),
              );
              result = await router.callTool({
                name: route.name,
                arguments: mapped ? { query: Object.values(args)[0] } : args,
              });
            } else
              result = await peers[idx].client.callTool({
                name: tool,
                arguments: args,
              });
            const text = result.content.map((x) => x.text).join("\n");
            return {
              name,
              ms: Math.round(performance.now() - s),
              referenceRank: referenceRank(name, text),
              passed: !result.isError && a.test(text) && b.test(text),
              bytes: Buffer.byteLength(text),
              sha256: createHash("sha256").update(text).digest("hex"),
            };
          } catch {
            return { name, error: true };
          }
        }),
      );
      const run = { mode, ms: Math.round(performance.now() - t), outcomes };
      report.runs.push(run);
      console.error(
        mode,
        run.ms,
        outcomes.map((x) => x.passed ?? "-"),
      );
    }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await router.close();
  await Promise.all(peers.map((p) => p.client.close()));
}
