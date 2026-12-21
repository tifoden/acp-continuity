import { options, open } from "./core.mjs";
import { history } from "./history.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
const tasks = [
  [
    "docs.fetch.v1",
    "url",
    "https://learn.microsoft.com/en-us/azure/azure-functions/functions-host-json",
    "functionTimeout",
  ],
  [
    "code.samples.v1",
    "query",
    "Azure Functions HTTP trigger C# HttpTrigger",
    "HttpTrigger",
  ],
];
const { grants } = options(process.argv[2]);
const folder = mkdtempSync(join(tmpdir(), "evidence-"));
const h = history(join(folder, "events.sqlite"));
try {
  const session = await open(grants, {
    history: h,
    policy: {
      quoteMs: 12000,
      disclosure: tasks.map(([skill, key, query]) => ({
        provider: "1/learn",
        skill,
        stage: "call",
        fields: { [key]: [query] },
      })),
      checks: Object.fromEntries(
        tasks.map(([skill, , , term]) => [skill, [term]]),
      ),
    },
  });
  try {
    const start = performance.now();
    const results = await Promise.all(
      tasks.map(async ([skill, , query]) => {
        const tool = session.tools.find((x) => x.description.endsWith(skill));
        await assert.rejects(
          session.call(tool.name, { query: query + " private/repo" }),
        );
        const { eventId } = await session.call(tool.name, { query });
        const row = h.recent().find((r) => r.id === eventId);
        return { skill, passed: row.checked === 1, ms: row.ms };
      }),
    );
    assert.equal(h.recent().length, 2);
    console.log(
      JSON.stringify(
        { batchMs: Math.round(performance.now() - start), results },
        null,
        2,
      ),
    );
    assert(results.every((r) => r.passed));
  } finally {
    await session.close();
  }
} finally {
  h.close();
  rmSync(folder, { recursive: true, force: true });
}
