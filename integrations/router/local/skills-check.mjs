import { options, open } from "./core.mjs";
import assert from "node:assert/strict";
const { grants } = options(process.argv[2]);
const tasks = [
  [
    "docs.lookup.v1",
    "CORS Access-Control-Allow-Origin HTTP header",
    /Access-Control-Allow-Origin/i,
  ],
  ["repository.read.v1", "modelcontextprotocol/typescript-sdk", /client/i],
  [
    "web.search.v1",
    "Model Context Protocol official specification modelcontextprotocol.io",
    /modelcontextprotocol\.io/i,
  ],
];
const session = await open(grants, { policy: { quoteMs: 12000 } });
try {
  const results = await Promise.all(
    tasks.map(async ([skill, query, pattern]) => {
      const name = session.tools.find((t) =>
        t.description.endsWith(skill),
      ).name;
      const { selected } = await session.explain(skill, { query });
      const { provider, result } = await session.call(name, { query });
      const response = result.content[0].text;
      return {
        skill,
        provider,
        matched: provider === selected,
        evidence: pattern.test(response),
      };
    }),
  );
  console.log(JSON.stringify(results, null, 2));
  assert(results.every((r) => r.matched && r.evidence));
} finally {
  await session.close();
}
