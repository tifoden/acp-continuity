// Loopback-only three-way comparison. No live accounts or model calls.
import { createServer, request } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Provider, Router } from "../../sdk/typescript/dist/index.js";

const skill = "org.example.public.hours.v1",
  input = { query: "synthetic-question" },
  memory = { district: "synthetic-area", phone: "withheld-marker" };
const candidates = [],
  servers = [];
let trace, round;
const terms = (i) => ({
  fee: 0,
  keep: 0,
  fields: i === 2 ? ["phone"] : ["district"],
  eta: i === round % 2 ? 10 : 30,
});
const output = { text: "09:00-17:00" };
const extension = "https://example.invalid/demo/negotiation";
function packet(data, role = "ROLE_USER") {
  return {
    message: {
      messageId: randomUUID(),
      role,
      extensions: [extension],
      parts: [{ data }],
    },
  };
}
function answer(x, c) {
  assert.deepEqual(x, input);
  assert.deepEqual(c, { district: memory.district });
  return output;
}
for (let index = 0; index < 3; index++) {
  const server = createServer();
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port,
    token = randomUUID();
  candidates.push({ origin, token });
  const handlers = [0, 1].map((turn) =>
    new Provider({
      name: "Synthetic directory",
      credentials: [{ token, principal: "test", skills: [skill] }],
      skills: [
        {
          id: skill,
          description: "Public hours",
          requiredContext: terms(index).fields,
          etaMs: index === turn ? 10 : 30,
          handler: answer,
        },
      ],
    }).handler(origin, { allowLoopback: true }),
  );
  const offers = new Map();
  server.on("request", (req, res) => {
    const path = req.url;
    const observe = trace;
    observe.requests++;
    let raw = "";
    req.on("data", (b) => {
      raw += b;
      observe.bytes += b.length;
    });
    req.on("end", () => {
      const workload =
        raw.includes(input.query) || raw.includes(memory.district);
      if (workload) observe.recipients.push(index);
      assert(!raw.includes(memory.phone));
      if (!path.startsWith("/custom") && path !== "/fixed") {
        if (workload)
          assert.equal(JSON.parse(raw).message.parts[0].data.op, "accept");
        return;
      }
      const reply = (body, type = "application/json") =>
        res.writeHead(200, { "Content-Type": type }).end(JSON.stringify(body));
      if (path === "/custom/card") {
        return reply({
          skills: [{ id: skill }],
          capabilities: { extensions: [{ uri: extension, required: true }] },
        });
      }
      assert.equal(req.headers.authorization, "Bearer " + token);
      const value = JSON.parse(raw);
      if (path === "/fixed") return reply(answer(value.input, value.context));
      const { message: m } = value,
        d = m.parts[0].data;
      assert.equal(m.extensions[0], extension);
      const respond = (data) =>
        reply(
          packet({ ...data, ref: m.messageId }, "ROLE_AGENT"),
          "application/a2a+json",
        );
      if (d.kind === "terms") {
        assert(!workload);
        assert.equal(d.skill, skill);
        const id = randomUUID(),
          until = Date.now() + 60000;
        offers.set(id, { until, token });
        return respond({ kind: "bid", id, until, ...terms(index) });
      }
      assert.equal(d.kind, "run");
      const hold = offers.get(d.id);
      assert(hold && hold.token === token && hold.until > Date.now());
      offers.delete(d.id);
      respond({
        kind: "done",
        id: d.id,
        fee: 0,
        result: answer(d.input, d.context),
      });
    });
    if (!path.startsWith("/custom") && path !== "/fixed")
      handlers[round % 2](req, res);
  });
}
async function call(peer, path, payload) {
  const req = request(peer.origin + path, {
    method: payload ? "POST" : "GET",
    agent: false,
    headers: payload
      ? {
          Authorization: "Bearer " + peer.token,
          "Content-Type":
            path === "/fixed" ? "application/json" : "application/a2a+json",
          "A2A-Version": "1.0",
        }
      : {},
  });
  const pending = once(req, "response");
  req.end(payload && JSON.stringify(payload));
  const [res] = await pending;
  assert.equal(res.statusCode, 200);
  let body = "";
  for await (const part of res) body += part;
  return JSON.parse(body);
}
async function custom(peer, data) {
  const msg = packet(data),
    res = await call(peer, "/custom/message:send", msg);
  assert.equal(res.message.role, "ROLE_AGENT");
  const b = res.message.parts[0].data;
  assert.equal(b.ref, msg.message.messageId);
  return b;
}
async function bilateral() {
  const bids = await Promise.all(
    candidates.map(async (p) => {
      const card = await call(p, "/custom/card");
      assert.equal(card.skills[0].id, skill);
      const b = await custom(p, {
        kind: "terms",
        skill,
        maxFee: 0,
        maxKeep: 0,
        maxEta: 500,
      });
      return { p, b };
    }),
  );
  const [{ p, b }] = bids
    .filter(
      ({ b }) =>
        b.kind === "bid" &&
        b.fee === 0 &&
        b.keep === 0 &&
        b.eta <= 500 &&
        b.until > Date.now() &&
        b.fields.join() === "district",
    )
    .sort((x, y) => x.b.eta - y.b.eta);
  const result = await custom(p, {
    kind: "run",
    id: b.id,
    input,
    context: { district: memory.district },
  });
  assert.equal(result.id, b.id);
  assert.equal(result.fee, b.fee);
  return result.result;
}
const router = new Router(candidates, { allowLoopback: true });
const modes = {
  fixed: () =>
    call(candidates[0], "/fixed", {
      input,
      context: { district: memory.district },
    }),
  bilateral,
  acp: async () =>
    (
      await router.delegate(skill, input, {
        memory,
        policy: { allowedContext: ["district"], maxEtaMs: 500 },
      })
    ).output,
};
const runs = {};
try {
  for (round = 0; round < 105; round++) {
    const names = Object.keys(modes);
    for (let j = 0; j < 3; j++) {
      const name = names[(j + round) % 3];
      trace = { requests: 0, bytes: 0, recipients: [] };
      const start = performance.now();
      assert.deepEqual(await modes[name](), output);
      const elapsed = performance.now() - start;
      assert.equal(trace.requests, name === "fixed" ? 1 : 7);
      assert.deepEqual(trace.recipients, [name === "fixed" ? 0 : round % 2]);
      if (round < 5) continue;
      const r = (runs[name] ??= {
        n: 0,
        fastestEligible: 0,
        requests: 0,
        requestBodyBytes: 0,
        ms: [],
      });
      r.n++;
      r.requests += trace.requests;
      r.requestBodyBytes += trace.bytes;
      r.ms.push(elapsed);
      if (trace.recipients[0] === round % 2) r.fastestEligible++;
    }
  }
  for (const r of Object.values(runs)) {
    r.ms.sort((a, b) => a - b);
    r.p50Ms = +r.ms[49].toFixed(3);
    r.p95Ms = +r.ms[94].toFixed(3);
    delete r.ms;
  }
  console.log(
    JSON.stringify(
      {
        synthetic: true,
        transport: "loopback HTTP, fresh sockets",
        runtime: process.version,
        warmups: 5,
        runs,
      },
      null,
      2,
    ),
  );
} finally {
  for (const server of servers) server.close();
}
