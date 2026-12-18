import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import {
  decode,
  encode,
  EXTENSION,
  LIMIT,
  parseRequest,
} from "../../site/engine/wire.js";
import { callNative, compete } from "./native.mjs";

const url = "https://library.example";
const skill = "org.example.library.topic.v1";
const route = { url, skill, secret: "TOKEN" };
const env = {
  TOKEN: "sample-principal-credential",
  alpha: "alpha-local-test-token",
  bravo: "bravo-local-test-token",
};
const subject = "문서 검색";
const mime = "application/a2a+json";
const unavailable = { message: "ACP provider unavailable" };

function provider(t, alter = () => {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (address, options) => {
    const request = options.body
      ? parseRequest(decode(options.body))
      : { op: "card" };
    calls.push({ address, ...options, request });
    if (request.op === "card") {
      const card = {
        supportedInterfaces: [
          {
            url: new URL(address).origin + "/acp",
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
      };
      return alter("card", card) ?? Response.json(card);
    }
    const data =
      request.op === "propose"
        ? {
            op: "offer",
            inReplyTo: request.messageId,
            skill,
            locale: "en",
            effect: "read",
            requiredContext: [],
            priceMicros: 0,
            retentionSeconds: 0,
            etaMs: 10,
            offerId: crypto.randomUUID(),
            expiresAt: Math.floor(Date.now() / 1000) + 30,
          }
        : {
            op: "result",
            inReplyTo: request.messageId,
            skill,
            offerId: request.offerId,
            priceMicros: 0,
            output: { text: "Reference guide" },
          };
    return (
      alter(data.op, data) ??
      new Response(encode(data, "ROLE_AGENT").body, {
        headers: { "Content-Type": mime + "; charset=UTF-8" },
      })
    );
  });
  return calls;
}

test("anonymous discovery, authenticated quote, then a single context-free read", async (t) => {
  const calls = provider(t);
  assert.deepEqual(await callNative(route, subject, env), {
    text: "Reference guide",
    source: url,
  });
  const [card, quote, accept] = calls;
  assert.equal(calls.length, 3);
  assert.equal(card.address, url + "/.well-known/agent-card.json");
  assert.equal(card.method, "GET");
  assert.equal(card.headers.Authorization, undefined);
  assert.equal(card.body, undefined);
  assert.equal(card.redirect, "manual");
  for (const post of [quote, accept]) {
    assert.equal(post.address, url + "/acp/message:send");
    assert.equal(post.redirect, "manual");
    assert.equal(post.method, "POST");
    assert.equal(post.headers.Authorization, "Bearer " + env.TOKEN);
    assert.equal(post.headers["Content-Type"], mime);
    assert.equal(post.headers["A2A-Extensions"], EXTENSION);
    assert.equal(post.headers["A2A-Version"], "1.0");
    assert.equal(post.signal, card.signal);
  }
  assert.deepEqual(quote.request, {
    op: "propose",
    messageId: quote.request.messageId,
    skill,
    locale: "en",
    effect: "read",
    maxPriceMicros: 0,
    maxRetentionSeconds: 0,
    maxEtaMs: 30000,
  });
  assert.deepEqual(accept.request.input, { query: subject });
  assert.deepEqual(accept.request.context, {});
});

test("reject invalid origins, grants and credentials before discovery", async (t) => {
  const calls = provider(t);
  for (const invalid of [
    { url: "http://library.example" },
    { url: "https://localhost" },
    { url: "https://10.0.0.1" },
    { url: url + "/path" },
    { url: url + "?token=bad" },
    { url: "https://user@library.example" },
    { secret: "missing" },
    { secret: "bad" },
    { effect: "write" },
    { skill: "invalid" },
  ]) {
    await assert.rejects(
      callNative({ ...route, ...invalid }, subject, { ...env, bad: "short" }),
      unavailable,
    );
  }
  assert.equal(calls.length, 0);
});

test("no credentials on incompatible discovery or untrusted HTTP responses", async (t) => {
  let change;
  const calls = provider(t, (op, card) => {
    if (op === "card") return change(card);
  });
  const failures = [
    (card) => {
      card.supportedInterfaces[0].url = "https://elsewhere.example/acp";
    },
    (card) => {
      card.skills = [];
    },
    (card) => {
      card.capabilities.extensions[0].required = false;
    },
    () => Response.redirect("https://elsewhere.example"),
    (card) => Response.json(card, { status: 201 }),
    (card) => Response.json(card, { headers: { "Content-Encoding": "gzip" } }),
    (card) =>
      Response.json(card, {
        headers: { "Content-Type": "application/json, text/plain" },
      }),
    (card) => Response.json(card, { headers: { "Content-Length": "123" } }),
    () =>
      new Response(" ".repeat(LIMIT + 1), {
        headers: { "Content-Type": "application/json" },
      }),
  ];
  for (change of failures)
    await assert.rejects(callNative(route, subject, env), unavailable);
  assert.equal(calls.length, failures.length);
  assert.ok(calls.every((c) => c.method === "GET"));
});

test("reject unsuitable, declined or expired offers before disclosure", async (t) => {
  let patch;
  const calls = provider(t, (op, data) => {
    if (op !== "offer") return;
    if (patch === "decline") {
      const refusal = {
        op: "decline",
        inReplyTo: data.inReplyTo,
        reason: "busy",
      };
      return new Response(encode(refusal, "ROLE_AGENT").body, {
        headers: { "Content-Type": mime },
      });
    }
    Object.assign(data, patch);
  });
  for (patch of [
    "decline",
    { requiredContext: ["email"] },
    { priceMicros: 1 },
    { retentionSeconds: 1 },
    { etaMs: 30001 },
    { effect: "write" },
    { expiresAt: 0 },
    { locale: "ko" },
    { skill: "org.example.unrelated.v1" },
    { inReplyTo: crypto.randomUUID() },
  ])
    await assert.rejects(callNative(route, subject, env), unavailable);
  assert.ok(calls.every((c) => c.request.op !== "accept"));
});

test("never retry a lost acceptance or reuse an offer", async (t) => {
  const offerId = crypto.randomUUID();
  const calls = provider(t, (op, data) => {
    if (op === "offer") data.offerId = offerId;
    if (op === "result") throw new Error(env.TOKEN);
  });
  await assert.rejects(callNative(route, subject, env), unavailable);
  await assert.rejects(callNative(route, subject, env), unavailable);
  assert.equal(calls.filter((c) => c.request.op === "accept").length, 1);
});

test("reject malformed or unrelated results without relaying diagnostics", async (t) => {
  let response;
  provider(t, (op, data) => {
    if (op === "result") return response(data);
  });
  for (response of [
    (data) => {
      data.offerId = crypto.randomUUID();
    },
    (data) => {
      data.output.text = env.TOKEN;
    },
    (data) => {
      data.output.extra = "unknown";
    },
    (data) => {
      data.output.text = "가".repeat(2049);
    },
    (data) => Response.json(decode(encode(data, "ROLE_AGENT").body)),
    (data) => {
      const json = new TextDecoder().decode(encode(data, "ROLE_AGENT").body);
      return new Response(
        json.replace('"text":', '"text":"duplicate","text":'),
        {
          headers: { "Content-Type": mime },
        },
      );
    },
  ])
    await assert.rejects(callNative(route, subject, env), unavailable);
});

// Only the test transport maps the fixed HTTPS origin to a loopback socket.
const sdk = new URL("../../sdk/typescript/dist/provider.js", import.meta.url);
test(
  "exchange with the built TypeScript reference provider",
  {
    skip:
      !existsSync(sdk) && "Build sdk/typescript before running the cross-check",
  },
  async (t) => {
    const { Provider } = await import(sdk.href);
    let runs = 0;
    const peer = new Provider({
      name: "Library",
      credentials: [{ token: env.TOKEN, principal: "reader", skills: [skill] }],
      skills: [
        {
          id: skill,
          description: "Find a topic",
          handler(input, context, call) {
            assert.deepEqual(input, { term: subject });
            assert.deepEqual(context, {});
            assert.equal(call.principal, "reader");
            runs++;
            return { value: "Library index" };
          },
        },
      ],
    });
    const server = createServer(peer.handler(url));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const send = fetch;
    t.mock.method(globalThis, "fetch", (address, options) => {
      assert.equal(new URL(address).origin, url);
      return send(
        "http://127.0.0.1:" + server.address().port + new URL(address).pathname,
        options,
      );
    });
    assert.deepEqual(
      await callNative({ ...route, argument: "term" }, subject, env),
      {
        source: url,
        text: "Library index",
      },
    );
    assert.equal(runs, 1);
  },
);

test("fresh terms change the winner without changing cards or sending losing inputs", async (t) => {
  let round = 0,
    quotes = 0;
  const calls = provider(t, (op, data) => {
    if (op === "offer") data.etaMs = quotes++ % 2 === round ? 10 : 100;
  });
  const routes = ["alpha", "bravo"].map((provider) => ({
    ...route,
    url: "https://" + provider + ".example",
    secret: provider,
    provider,
    capability: "library",
    transport: "acp",
    enabled: true,
    effect: "read",
  }));
  assert.equal(
    (await compete(routes, subject, { ...env, bravo: env.alpha })).status,
    "unavailable",
  );
  assert.equal(calls.length, 0);
  for (round = 0; round < 2; round++) {
    // Serve each card at the origin that published it.
    const result = await compete(routes, subject, env);
    assert.equal(result.provider, routes[round].provider);
    assert.equal(result.status, "completed");
  }
  assert.equal(quotes, 4);
  assert.deepEqual(
    calls
      .filter((c) => c.request.op === "accept")
      .map((c) => new URL(c.address).origin),
    routes.map((r) => r.url),
  );
  assert.ok(
    calls
      .filter((c) => c.request.op === "propose")
      .every((c) => !JSON.stringify(c.request).includes(subject)),
  );
});

test("an uncertain winner never discloses the subject again", async (t) => {
  const calls = provider(t, (op) =>
    op === "result" ? new Response("", { status: 503 }) : undefined,
  );
  const routes = ["alpha", "bravo"].map((provider) => ({
    ...route,
    url: "https://" + provider + ".example",
    secret: provider,
    provider,
    capability: "library",
    transport: "acp",
    enabled: true,
    effect: "read",
  }));
  const reply = await compete(routes, subject, env);
  assert.equal(reply.status, "uncertain");
  assert.equal(calls.filter((c) => c.request.op === "accept").length, 1);
});

test("an explicit host captures the accepted task and the original thread", async (t) => {
  let saved;
  const calls = provider(t, (op, data) => {
    if (op === "result")
      return Response.json(
        {
          task: {
            id: "long-read",
            metadata: {
              [EXTENSION]: { offerId: data.offerId, acceptId: data.inReplyTo },
            },
          },
        },
        { headers: { "Content-Type": mime } },
      );
  });
  const pending = await callNative(route, subject, env, undefined, {
    principal: "alice",
    thread: "thread",
    runtime: {
      reserve() {},
      attach(binding, task, thread) {
        saved = { binding, task, thread };
        return binding.acceptId;
      },
    },
  });
  assert.equal(pending.status, "pending");
  assert.equal(saved.binding.acceptId, calls[2].request.messageId);
  assert.equal(saved.binding.offer.offerId, calls[2].request.offerId);
  assert.equal(saved.thread, "thread");
  assert.equal(saved.task.id, "long-read");
});

test("retention, price and context exclusions disclose no subject even when every peer replies", async (t) => {
  const calls = provider(t, (op, data) => {
    if (op === "offer") {
      data.retentionSeconds = 30;
      data.requiredContext = ["email"];
      data.priceMicros = 25;
    }
  });
  const routes = ["alpha", "bravo"].map((provider) => ({
    ...route,
    url: "https://" + provider + ".example",
    provider,
    secret: provider,
    capability: "library",
    transport: "acp",
    enabled: true,
    effect: "read",
  }));
  assert.equal((await compete(routes, subject, env)).status, "unavailable");
  assert.equal(calls.filter((c) => c.request.op === "propose").length, 2);
  assert(
    calls.every(
      (c) =>
        c.request.op !== "accept" &&
        !JSON.stringify(c.request).includes(subject),
    ),
  );
});

test("mixed offer ballot discloses only to a correlated winner and rejects missing retention", async (t) => {
  const calls = provider(t);
  let missing = false,
    accepted = 0;
  const native = {
    ...route,
    provider: "one",
    capability: "lookup",
    effect: "read",
    enabled: true,
    transport: "acp",
  };
  const bridge = {
    ...native,
    provider: "two",
    url: "https://other.example",
    transport: "mcp",
    quoteAdapter: async (request) => {
      assert(!JSON.stringify(request).includes(subject));
      return {
        op: "offer",
        inReplyTo: request.messageId,
        offerId: crypto.randomUUID(),
        skill,
        effect: "read",
        locale: "en",
        requiredContext: [],
        priceMicros: 0,
        ...(!missing && { retentionSeconds: 0 }),
        etaMs: 1,
        expiresAt: Math.floor(Date.now() / 1000) + 60,
      };
    },
    acceptAdapter: async (req) => {
      accepted++;
      assert.equal(req.input.query, subject);
      return {
        op: "result",
        inReplyTo: req.messageId,
        skill,
        offerId: req.offerId,
        priceMicros: 0,
        output: { text: "guide" },
      };
    },
  };
  const a = await compete([native, bridge], subject, env);
  assert.equal(a.termsSource, "adapter");
  assert.equal(a.answer, "guide");
  assert(!calls.some((c) => c.request.op === "accept"));
  missing = true;
  assert.equal(
    (await compete([native, bridge], subject, env)).termsSource,
    "native",
  );
  assert.equal(accepted, 1);
});
