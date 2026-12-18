// Run after building sdk/typescript. Synthetic data on literal loopback only.
import { Provider, Router } from "../../sdk/typescript/dist/index.js";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const skill = "org.example.lookup.v1",
  servers = [],
  peers = [],
  input = { query: "synthetic-marker" };
let requests, bytes, recipients, wrong;
for (const etaMs of [90, 50, 180]) {
  const token = randomUUID();
  const server = createServer();
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const provider = new Provider({
    name: "Benchmark",
    credentials: [{ token, principal: "benchmark", skills: [skill] }],
    skills: [{ id: skill, description: "lookup", etaMs, handler: (q) => q }],
  });
  const handle = provider.handler(origin, { allowLoopback: true });
  server.on("request", (req, res) => {
    requests++;
    let raw = "";
    req.on("data", (chunk) => {
      bytes += chunk.length;
      raw += chunk;
    });
    req.on("end", () => {
      if (raw.includes(input.query)) {
        recipients.add(origin);
        if (
          req.url !== "/direct" &&
          JSON.parse(raw).message.parts[0].data.op !== "accept"
        )
          wrong++;
      }
      if (req.url === "/direct") {
        assert.equal(req.headers.authorization, "Bearer " + token);
        res.writeHead(200, { "Content-Type": "application/json" }).end(raw);
      }
    });
    if (req.url !== "/direct") handle(req, res);
  });
  peers.push({ origin, token });
}
async function direct() {
  const { origin, token } = peers[0];
  const req = request(origin + "/direct", {
    method: "POST",
    agent: false,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
  });
  const pending = once(req, "response");
  req.end(JSON.stringify(input));
  const [res] = await pending;
  let body = "";
  for await (const chunk of res) body += chunk;
  return JSON.parse(body);
}
const measurements = [];
try {
  for (const n of [0, 1, 3]) {
    const run = n
      ? new Router(peers.slice(0, n), { allowLoopback: true })
      : null;
    const times = [];
    for (let i = -5; i < 100; i++) {
      requests = bytes = wrong = 0;
      recipients = new Set();
      const start = performance.now();
      const output = n
        ? (await run.delegate(skill, input)).output
        : await direct();
      const elapsed = performance.now() - start;
      assert.equal(output.query, input.query);
      assert.equal(recipients.size, 1);
      assert.equal(wrong, 0);
      assert.equal(requests, 2 * n + 1);
      if (i >= 0) times.push(elapsed);
    }
    times.sort((a, b) => a - b);
    measurements.push({
      mode: n ? "ACP" : "direct HTTP",
      providers: n || 1,
      requests,
      requestBodyBytes: bytes,
      workloadRecipients: recipients.size,
      p50Ms: +times[49].toFixed(3),
      p95Ms: +times[94].toFixed(3),
    });
  }
  console.log(
    JSON.stringify(
      {
        transport: "HTTP loopback, no TLS, fresh sockets",
        node: process.version,
        samplesPerMode: 100,
        warmup: 5,
        measurements,
      },
      null,
      2,
    ),
  );
} finally {
  servers.forEach((s) => s.close());
}
