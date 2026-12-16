// Optional development check. No build, hosted provider or browser download required.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright-core"));
} catch {
  throw new Error(
    "From site/ run npm install --no-save --package-lock=false playwright-core",
  );
}
const executablePath =
  process.env.CHROME_BIN ||
  [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    process.env.PROGRAMFILES &&
      process.env.PROGRAMFILES + "/Google/Chrome/Application/chrome.exe",
  ].find((path) => path && existsSync(path));
if (!executablePath)
  throw new Error("Set CHROME_BIN to a local Chrome or Chromium executable.");

// Mount beneath a path prefix to exercise project-site routing. Serve only the demo modules.
const root = new URL("../engine/", import.meta.url);
const server = createServer(async (req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; connect-src 'none'; worker-src 'self'; img-src 'none'",
  );
  if (req.url === "/acp/") {
    return res
      .writeHead(200, { "Content-Type": "text/html" })
      .end("<!doctype html><title>Engine test</title>");
  }
  const match = /^\/acp\/engine\/([a-z]+\.js)$/.exec(req.url);
  if (match) {
    try {
      const data = await readFile(new URL(match[1], root));
      return res
        .writeHead(200, { "Content-Type": "text/javascript" })
        .end(data);
    } catch {
      /* fall through to 404 */
    }
  }
  res.writeHead(404).end();
});

const names = ["Atlas", "Relay", "Index"];
const ids = new Set();
const bodies = [];
function unique(id) {
  assert.match(
    id,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  assert(!ids.has(id), "Duplicate wire identifier");
  ids.add(id);
}

function checkRun({
  info,
  share,
  fast,
  proposal,
  candidates,
  selected,
  output,
  observedAt,
}) {
  assert.equal(selected, share ? (fast ? "Relay" : "Atlas") : null);
  if (share) assert(typeof output.text === "string" && output.text.length > 0);
  else assert.equal(output, null);
  assert.deepEqual(
    candidates.map((c) => c.name),
    names,
  );
  assert.deepEqual(
    candidates.map((c) => c.reason),
    [
      fast ? "declined-latency" : share ? "selected" : "context-denied",
      !fast ? "declined-price" : share ? "selected" : "context-denied",
      "context-denied",
    ],
  );
  assert.equal(proposal.maxEtaMs, fast ? 150 : 30000);
  assert.equal(proposal.maxPriceMicros, fast ? 2000 : 0);
  assert.equal(proposal.op, "propose");
  assert.equal(proposal.effect, "read");

  for (const { name, offer, sent, trace, reason } of candidates) {
    const payload = (i) => trace[i].body.message.parts[0].data;
    assert.deepEqual(payload(0), proposal);
    assert.equal(trace.length, name === selected ? 4 : 2);
    assert(!JSON.stringify(trace.slice(0, 2)).includes(info.question));
    assert(!JSON.stringify(trace.slice(0, 2)).includes(info.value));
    if (name === selected) {
      assert.deepEqual(sent, {
        input: { query: info.question },
        context: { [info.key]: info.value },
      });
      assert.deepEqual(payload(2), {
        op: "accept",
        offerId: offer.offerId,
        ...sent,
      });
      assert.equal(payload(3).op, "result");
      assert.equal(payload(3).offerId, offer.offerId);
      assert.equal(payload(3).priceMicros, offer.priceMicros);
      assert.equal(payload(3).skill, proposal.skill);
      assert.deepEqual(payload(3).output, output);
    } else {
      assert.equal(sent, null);
    }
    if (offer) {
      assert.deepEqual(offer, payload(1));
      unique(offer.offerId);
      assert(
        offer.expiresAt > observedAt && offer.expiresAt <= observedAt + 120,
      );
      assert.equal(offer.skill, proposal.skill);
      assert.equal(offer.etaMs, { Atlas: 350, Relay: 80, Index: 90 }[name]);
      assert.equal(offer.priceMicros, name === "Relay" ? 2000 : 0);
      assert.deepEqual(
        offer.requiredContext,
        name === "Index" ? [info.key, info.privateKey] : [info.key],
      );
    } else {
      assert.equal(payload(1).op, "decline");
      assert.equal(reason, "declined-" + payload(1).reason);
    }
    for (const [i, { direction, body }] of trace.entries()) {
      assert.equal(direction, i % 2 ? "in" : "out");
      assert.equal(body.message.role, i % 2 ? "ROLE_AGENT" : "ROLE_USER");
      unique(body.message.messageId);
      assert(!JSON.stringify(body).includes("Private sample"));
      if (i % 2)
        assert.equal(payload(i).inReplyTo, trace[i - 1].body.message.messageId);
      bodies.push({ direction, body });
    }
  }
}

async function matrix() {
  const { scenarios, runExchange } = await import("./engine/exchange.js");
  const rows = [];
  for (const [scenario, info] of Object.entries(scenarios)) {
    for (const share of [true, false]) {
      for (const fast of [true, false]) {
        const result = await runExchange({ scenario, share, fast });
        rows.push({
          scenario,
          info,
          share,
          fast,
          ...result,
          observedAt: Date.now() / 1000,
        });
      }
    }
  }
  return rows;
}

// Send concurrent accept messages with distinct message IDs for the same local reservation.
async function oneShot() {
  const { connect, send, discover } = await import("./engine/ports.js");
  const { encode, proposal } = await import("./engine/wire.js");
  const agent = connect("Atlas");
  try {
    const skill = (await discover(agent, 3000)).find((id) =>
      id.endsWith(".places.search.v1"),
    );
    const offer = await send(agent, 3000, encode(proposal(skill, {})));
    const packet = () =>
      encode({
        op: "accept",
        offerId: offer.offerId,
        input: { query: "quiet café" },
        context: { district: "Le Marais, Paris" },
      });
    const outcomes = await Promise.allSettled([
      send(agent, 3000, packet()),
      send(agent, 3000, packet()),
    ]);
    return outcomes.map((o) => o.status).sort();
  } finally {
    agent.close();
  }
}

async function run() {
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    await page.context().route("**/*", (route) => {
      if (
        route
          .request()
          .url()
          .startsWith(origin + "/acp/")
      )
        return route.continue();
      problems.push("Unexpected external request");
      return route.abort();
    });
    await page.goto(origin + "/acp/");
    const rows = await page.evaluate(matrix);
    assert.equal(rows.length, 12);
    assert.deepEqual([...new Set(rows.map((r) => r.scenario))].sort(), [
      "code",
      "places",
      "research",
    ]);
    for (const row of rows) checkRun(row);
    assert.equal(bodies.length, 84);
    assert.equal(ids.size, 108);
    assert.deepEqual(await page.evaluate(oneShot), ["fulfilled", "rejected"]);
    assert.deepEqual(problems, []);
    console.log(
      "PASS  12 browser combinations, 84 envelopes, 108 unique IDs, one-shot execution",
    );
  } finally {
    await browser.close();
  }
}

server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  await run();
} finally {
  server.close();
}
if (process.argv.includes("--schema")) {
  const script = fileURLToPath(new URL("validate.py", import.meta.url));
  const result = spawnSync(process.env.PYTHON || "python3", ["-B", script], {
    input: JSON.stringify(bodies),
    stdio: ["pipe", "inherit", "inherit"],
    timeout: 30000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "Schema check failed");
}
