import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { grant, scan, snapshot, connect, save, open } from "./core.mjs";
import { history } from "./history.mjs";
import { manage } from "./manage.mjs";
import { parseRequest, decode, EXTENSION, encode } from "./wire.js";
import { policy } from "./policy.mjs";
const skill = "org.example.docs.v1";
const exec = async (t, mode = "ok") => {
  const folder = mkdtempSync(join(tmpdir(), "router-"));
  const file = join(folder, "sources.json"),
    store = join(folder, "router.json");
  const logs = [join(folder, "a"), join(folder, "b")];
  const bindings = [
    ["lookup", "term"],
    ["search", "q"],
  ];
  const endpoints = bindings.map(([tool, key], i) => ({
    command: process.execPath,
    args: [
      fileURLToPath(new URL("./fixture.mjs", import.meta.url)),
      logs[i],
      tool,
      key,
      i === 0 ? mode : "ok",
    ],
  }));
  writeFileSync(
    file,
    JSON.stringify({ mcpServers: { one: endpoints[0], two: endpoints[1] } }),
  );
  const grants = [];
  for (const [i, row] of scan([file]).map(snapshot).entries()) {
    const peer = await connect(row);
    grants.push({
      ...grant(row, peer.tools[0]),
      map: { skill, argument: bindings[i][1] },
      terms: {
        priceMicros: i ? 10 : 1000,
        retentionSeconds: 0,
        etaMs: i ? 1 : 500,
      },
    });
    await peer.client.close();
  }
  save(store, grants);
  async function session(opts = {}, sources = grants) {
    const s = await open(sources, opts);
    t.after(() => s.close());
    assert.equal(s.tools.length, 1);
    return {
      run: (query = "subject") => s.call(s.tools[0].name, { query }),
      s,
    };
  }
  return {
    store,
    grants,
    session,
    logs,
    count: (i, what = "tools/call") =>
      readFileSync(logs[i], "utf8")
        .split("\n")
        .filter((x) => x === what).length,
  };
};
test("packaged wire is byte-identical to the frozen browser codec", () => {
  assert.deepEqual(
    readFileSync(new URL("./wire.js", import.meta.url)),
    readFileSync(new URL("../../../site/engine/wire.js", import.meta.url)),
  );
});
test("different tools and argument names share a skill, local weights and explicit pins apply", async (t) => {
  const { session, count } = await exec(t);
  const r = await session({ policy: { weights: { cost: 0.6, latency: 0.4 } } });
  assert.equal((await r.run()).result.content[0].text, "search subject");
  assert.equal(count(0), 0);
  assert.equal(count(1), 1);
  const pin = await session({
    policy: { pins: { [skill]: "1/one" }, maxPriceMicros: 5 },
  });
  await assert.rejects(pin.run());
  assert.equal(count(1), 1);
});
test("unknown terms, contact filters and strict live offers fail closed", async (t) => {
  const { grants, session, count } = await exec(t);
  delete grants[0].terms;
  const r = await session({
    policy: { maxPriceMicros: 10000, blockContactInfo: true },
  });
  await assert.rejects(r.run("mail@example.org"));
  await assert.rejects(r.run("010-1234-5678"));
  assert.equal((await r.run()).provider, "1/two");
  const strict = await session({ policy: { requireOffer: true } });
  await assert.rejects(strict.run());
  assert.equal(count(0), 0);
  assert.equal(count(1), 1);
  assert.throws(() => policy({ maxCost: 0 }));
});
test("an offline grant does not break healthy reads, no repinning", async (t) => {
  const { grants, session } = await exec(t);
  grants[0].source.file += ".gone";
  const r = await session();
  assert.equal(r.s.unavailable.length, 1);
  assert.equal((await r.run()).provider, "1/two");
  const fixed = await session({ policy: { pins: { [skill]: "1/one" } } });
  await assert.rejects(fixed.run());
});
test("a failed call is never redispatched, later reads can use reliability", async (t) => {
  const { store, session, count } = await exec(t, "error");
  const h = history(store + ".sqlite");
  t.after(() => h.close());
  const r = await session({
    history: h,
    policy: { weights: { reliability: 1 } },
  });
  await assert.rejects(r.run());
  assert.equal(count(1), 0);
  assert.equal(count(0), 1);
  assert.equal((await r.run()).provider, "1/two");
});
test("history is local, excludes prompts, and explicit quality feedback changes the next selection", async (t) => {
  const { store, session } = await exec(t);
  const h = history(store + ".sqlite");
  t.after(() => h.close());
  const r = await session({ history: h, policy: { weights: { quality: 1 } } });
  const first = await r.run("never-store-this");
  h.rate(first.eventId, "down");
  assert.equal((await r.run()).provider, "1/two");
  assert(!JSON.stringify(h.recent()).includes("never-store-this"));
  assert(!readFileSync(store + ".sqlite").includes("never-store-this"));
});
test("catalog reuse respects tool change notifications", async (t) => {
  const { logs, session, count } = await exec(t, "notify");
  const r = await session({ policy: { cacheMs: 30000 } });
  await r.run();
  writeFileSync(logs[0] + ".changed", "x");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await r.run()).provider, "1/two");
  assert.equal(count(0), 1);
});
test("management rejects requests without the local session, hides paths and prevents stale saves", async (t) => {
  const { store } = await exec(t);
  const m = await manage(store);
  t.after(() => m.close());
  const u = new URL(m.url);
  const post = (url, body = {}, token = u.hash.slice(1)) =>
    fetch(u.origin + url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: u.origin,
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await post("/data", {}, "")).status, 403);
  const snapshot = await (await post("/data")).json();
  assert(!JSON.stringify(snapshot).includes("sources.json"));
  snapshot.policy.maxPriceMicros = 0;
  assert.equal((await post("/save", snapshot)).status, 200);
  assert.equal((await post("/save", snapshot)).status, 409);
});
test("real ACP codec and MCP grant compete before any input leaves the host", async (t) => {
  const { session, count } = await exec(t);
  const native = [
    {
      provider: "third",
      skill,
      secret: "ACP_FIXTURE_CREDENTIAL",
      url: "https://agent.example",
    },
  ];
  process.env.ACP_FIXTURE_CREDENTIAL = "local-example-credential";
  t.after(() => delete process.env.ACP_FIXTURE_CREDENTIAL);
  const requests = [];
  let price = 0;
  t.mock.method(globalThis, "fetch", async (url, o) => {
    if (!o.body)
      return Response.json({
        supportedInterfaces: [
          {
            url: "https://agent.example/acp",
            protocolBinding: "HTTP+JSON",
            protocolVersion: "1.0",
          },
        ],
        capabilities: {
          extensions: [
            { uri: EXTENSION, required: true, params: { version: "0.1" } },
          ],
        },
        skills: [{ id: skill }],
      });
    const req = parseRequest(decode(o.body));
    requests.push(req);
    const data =
      req.op === "propose"
        ? {
            op: "offer",
            skill,
            locale: "en",
            effect: "read",
            requiredContext: [],
            priceMicros: price,
            retentionSeconds: 0,
            etaMs: 1,
            offerId: crypto.randomUUID(),
            expiresAt: Math.floor(Date.now() / 1000) + 60,
          }
        : {
            op: "result",
            skill,
            offerId: req.offerId,
            priceMicros: price,
            output: { text: "answer" },
          };
    return new Response(
      encode({ ...data, inReplyTo: req.messageId }, "ROLE_AGENT").body,
      { headers: { "Content-Type": "application/a2a+json" } },
    );
  });
  const r = await session({
    native,
    policy: { maxPriceMicros: 2000, weights: { cost: 1 } },
  });
  assert.equal((await r.run()).provider, "third");
  assert.equal(count(0) + count(1), 0);
  price = 200;
  assert.equal((await r.run()).provider, "1/two");
  assert.equal(count(1), 1);
  assert.equal(requests.length, 3);
  price = 0;
  assert.equal((await r.s.explain(skill)).selected, "third");
  assert.equal(requests.length, 4);
  assert.equal(requests[3].op, "propose");
  assert(!JSON.stringify(requests[2]).includes("subject"));
});
test("explain checks only the highest ranked eligible route without sending the input", async (t) => {
  const { session, count, grants } = await exec(t);
  const r = await session({
    policy: {
      weights: { latency: 1 },
      profiles: { [skill]: { etaMs: 1, minSamples: 5 } },
    },
  });
  const before = count(0, "tools/list");
  const plan = await r.s.explain(skill);
  assert.equal(plan.selected, "1/two");
  assert.equal(plan.candidates[1].benefits.latency, 0.5);
  assert.equal(count(0, "tools/list"), before);
  assert.equal(count(0) + count(1), 0);
  delete grants[0].terms;
  const restricted = await session({ policy: { maxRetentionSeconds: 0 } });
  assert.equal(
    (await restricted.s.explain(skill)).candidates[0].reason,
    "unknown retentionSeconds",
  );
  assert.equal(count(0) + count(1), 0);
});
test("identifier and owner term filters block before dispatch", async (t) => {
  const { session, count } = await exec(t);
  const r = await session({
    policy: { blockIdentifiers: true, denyTerms: ["codename"] },
  });
  for (const prefix of [
    "@internal/test-sdk v3.1",
    "private-repo/example-internal",
    "internal／repo",
    "internal%2Frepo",
    "CODE\u200bNAME",
  ]) {
    for (let i = 0; i < 6; i++) await assert.rejects(r.run(prefix + i));
  }
  assert.equal(count(0) + count(1), 0);
  await r.run("public question");
});
test("structured transfer releases only allowed field values to one pinned destination", async (t) => {
  const { grants, count } = await exec(t, "source");
  delete grants[0].map;
  const s = await open(grants, {
    policy: {
      transfers: [
        {
          id: "docs",
          source: "1/one",
          tool: "lookup",
          destination: "1/two",
          skill,
          fields: { library: ["approved"], version: ["1.0"] },
        },
      ],
    },
  });
  t.after(() => s.close());
  await assert.rejects(s.transfer("docs", { term: "private/package" }));
  assert.equal(count(1), 0);
  const output = await s.transfer("docs", { term: "approved" });
  assert.equal(output.result.content[0].text, "search approved 1.0");
  assert.equal(count(1), 1);
  assert(!JSON.stringify(output).includes("internal/repository"));
});
test("a closed transport reconnects for a later read without replay", async (t) => {
  const { session, count } = await exec(t, "exit");
  const r = await session();
  await r.run();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal((await r.run()).provider, "1/one");
  assert.equal(count(0), 2);
  assert.equal(count(1), 0);
});
test("approved queries fail closed on extra prose and unmapped skills before catalog refresh", async (t) => {
  const { session, count } = await exec(t);
  const { s, run } = await session({
    policy: { approvedQueries: { [skill]: ["approved"] } },
  });
  const before = count(0, "tools/list");
  for (const query of [
    "approved secret",
    "approved\u200b",
    "approved\n",
    "Approved",
  ])
    await assert.rejects(run(query));
  assert.equal(count(0, "tools/list"), before);
  assert.equal((await s.explain(skill)).selected, "1/one");
  await run("approved");
  const other = await session({ policy: { approvedQueries: {} } });
  await assert.rejects(other.run("approved"));
  assert.equal(count(0) + count(1), 1);
});
test("internal repository reads and external query restrictions compose without opening a direct path", async (t) => {
  const { grants, count } = await exec(t, "internal");
  delete grants[0].map;
  const p = {
    approvedQueries: { [skill]: ["approved 1.0"] },
    disclosure: [
      {
        provider: "1/one",
        tool: "lookup",
        stage: "source",
        fields: { term: ["private/repo"] },
      },
      {
        provider: "1/two",
        skill,
        stage: "destination",
        blockIdentifiers: true,
        fields: { q: ["approved 1.0"] },
      },
    ],
    transfers: [
      {
        id: "docs",
        source: "1/one",
        tool: "lookup",
        destination: "1/two",
        skill,
        fields: { library: ["approved"], version: ["1.0"] },
      },
    ],
  };
  const s = await open(grants, { policy: p });
  t.after(() => s.close());
  assert.equal(
    (await s.transfer("docs", { term: "private/repo" })).result.content[0].text,
    "search approved 1.0",
  );
  await assert.rejects(s.transfer("docs", { term: "private/other" }));
  await assert.rejects(s.call(s.tools[1].name, { query: "approved 1.0" }));
  assert.deepEqual([count(0), count(1)], [1, 1]);
});
test("outcome checks affect subsequent routing and low rating coverage stays neutral", async (t) => {
  const { store, session } = await exec(t);
  const h = history(store + ".sqlite");
  t.after(() => h.close());
  const { s, run } = await session({
    history: h,
    policy: {
      weights: { evidence: 1, quality: 1 },
      minRatingCoverage: 0.75,
      checks: { [skill]: ["search"] },
    },
  });
  await run();
  assert.equal((await run()).provider, "1/two");
  const second = await run();
  h.rate(second.eventId, "down");
  const plan = await s.explain(skill);
  assert.equal(plan.candidates[1].coverage, 0.5);
  assert.equal(plan.candidates[1].benefits.quality, 0.5);
  assert.equal(plan.selected, "1/two");
  assert.deepEqual(
    h.recent().map((x) => x.checked),
    [1, 1, 0],
  );
});
