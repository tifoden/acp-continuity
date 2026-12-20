// Internal Extensions v1 binding. Both principals belong to the paired gateway.
// No private key or job content crosses the control HTTP interface.
const utf = (x) => new TextEncoder().encode(x);
const hex = (b) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
const digest = async (x) => hex(await crypto.subtle.digest("SHA-256", utf(x)));
const encode = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const decode = (x) =>
  Uint8Array.from(atob(x.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
const now = () => Math.floor(Date.now() / 1000);
const uuid = () => crypto.randomUUID();
function check(x) {
  if (!x) throw Error("Signed inbox rejected");
}
function canon(x) {
  if (Array.isArray(x)) return "[" + x.map(canon).join(",") + "]";
  if (x && typeof x === "object")
    return (
      "{" +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canon(x[k]))
        .join(",") +
      "}"
    );
  check(
    typeof x === "string" || typeof x === "boolean" || Number.isSafeInteger(x),
  );
  return JSON.stringify(x);
}
const hash = (x) => digest(canon(x));
const bytes = (body) => utf("ACP-EXT-1\n" + canon(body));
const registry = (env) => env.INBOX.getByName("acp:inbox:authority:v1");
const home = "router.home",
  peer = "router.inbox";
const roles = [home, peer];
async function generate(revision) {
  const keys = {},
    publicKeys = {};
  for (const role of roles) {
    const pair = await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ]);
    keys[role] = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
    publicKeys[role] = encode(
      await crypto.subtle.exportKey("raw", pair.publicKey),
    );
  }
  return { revision, publicKeys, keys };
}
// Called only via internal DO RPC, under an input gate. One authoritative
// generation, no local TTLs or notification races. Retired private keys are dropped.
export async function authority(db, op, revision, body) {
  let state = await db.get("ring");
  if (!state) {
    state = await generate(1);
    await db.put("ring", state);
  }
  if (op === "rotate") {
    if (revision !== state.revision) return null;
    state = await generate(revision + 1);
    await db.put("ring", state);
  }
  if (op === "sign") {
    check(state.revision === revision && roles.includes(body.from));
    const k = await crypto.subtle.importKey(
      "pkcs8",
      state.keys[body.from],
      "Ed25519",
      false,
      ["sign"],
    );
    return {
      body,
      sig: encode(await crypto.subtle.sign("Ed25519", k, bytes(body))),
    };
  }
  return { revision: state.revision, publicKeys: state.publicKeys };
}
async function verify(ring, e, from, to) {
  check(
    e.body.from === from && e.body.to === to && encode(decode(e.sig)) === e.sig,
  );
  const key = await crypto.subtle.importKey(
    "raw",
    decode(ring.publicKeys[from]),
    "Ed25519",
    false,
    ["verify"],
  );
  check(
    await crypto.subtle.verify("Ed25519", key, decode(e.sig), bytes(e.body)),
  );
  return e.body;
}
const sign = (env, rev, body) => registry(env).keyOperation("sign", rev, body);
const read = (env) => registry(env).keyOperation("read");
async function current(env, revision) {
  const ring = await read(env);
  check(revision === ring.revision);
  return ring;
}
const request = (channel, data) => ({
  channel,
  subject: data.subject,
  action: data.action ?? "",
});
async function authorize(env, channel, data) {
  const ring = await read(env),
    rev = ring.revision;
  const skill = "org.acp.inbox.v1",
    effect = "read";
  const q = await verify(
    ring,
    await sign(env, rev, {
      op: "quote",
      from: home,
      to: peer,
      id: uuid(),
      skill,
      effect,
      maxPrice: 0,
      maxEta: 600000,
      maxRetention: 600,
    }),
    home,
    peer,
  );
  const offer = await sign(env, rev, {
    op: "offer",
    from: peer,
    to: home,
    id: uuid(),
    quote: q.id,
    skill,
    effect,
    price: 0,
    eta: 600000,
    retention: 600,
    keys: [],
    expires: now() + 120,
  });
  const o = await verify(ring, offer, peer, home);
  check(
    o.quote === q.id &&
      o.price <= q.maxPrice &&
      o.retention <= q.maxRetention &&
      o.eta <= q.maxEta &&
      o.keys.length === 0 &&
      o.effect === effect &&
      o.skill === skill,
  );
  const grant = await sign(env, rev, {
    op: "grant",
    from: home,
    to: peer,
    id: uuid(),
    step: uuid(),
    offer: o.id,
    terms: await hash(o),
    input: request(channel, data),
    context: {},
    expires: o.expires,
    revision: 1,
    approved: false,
  });
  return { rev, offer, grant };
}
export async function validateGrant(ring, proof, channel, item) {
  check(proof.rev === ring.revision);
  const o = await verify(ring, proof.offer, peer, home),
    g = await verify(ring, proof.grant, home, peer);
  check(
    o.op === "offer" &&
      o.effect === "read" &&
      o.skill === "org.acp.inbox.v1" &&
      o.price === 0 &&
      g.op === "grant" &&
      g.approved === false &&
      g.revision === 1 &&
      g.offer === o.id &&
      g.terms === (await hash(o)) &&
      g.expires === o.expires &&
      canon(g.input) === canon(request(channel, item)),
  );
  return g;
}
// The wake ID is only a notification. Retrying it must never replace a job,
// extend its lifetime, or touch a claimed, private or unsigned request.
export function observeWake(state, response, time = Date.now()) {
  if (!response.event) return false;
  const job = state.jobs.find((j) => j.event === response.event);
  if (
    !job?.proof ||
    job.privateKey ||
    job.status !== "queued" ||
    job.expires <= time
  )
    return false;
  if (job.observedAt === undefined) {
    job.observedAt = time;
    return true;
  }
  if (
    job.reawakened ||
    time - job.observedAt < 90000 ||
    job.expires - time < 30000
  )
    return false;
  job.reawakened = true;
  response.event = job.event = uuid();
  return true;
}

export async function signedTransition(self, state, op, data, transition) {
  const env = self.env,
    channel = self.ctx.id.toString(),
    time = Date.now();
  const item = state.jobs.find(
    (j) =>
      j.expires > time &&
      (op === "claim" ? j.status === "queued" : j.job === data.job),
  );
  if (op === "enqueue") {
    const proof = await authorize(env, channel, data);
    const ring = await current(env, proof.rev);
    const g = await validateGrant(ring, proof, channel, data);
    check(now() < g.expires);
    const prior = new Set(state.jobs.map((j) => j.job));
    const result = transition(state, op, data);
    if (result.job && !prior.has(result.job))
      state.jobs.find((j) => j.job === result.job).proof = proof;
    return result;
  }
  // Private reads retain the separate per-request approval contract.
  if (!item || item.privateKey) return transition(state, op, data, time);
  check(item.proof);
  const proof = item.proof;
  const ring = await read(env);
  if (ring.revision !== proof.rev) {
    item.status = "unavailable";
    delete item.answer;
    delete proof.receipt;
    return op === "claim"
      ? { status: "empty" }
      : { status: "unavailable", job: item.job };
  }
  const g = await validateGrant(ring, proof, channel, item);
  const result = transition(state, op, data, time);
  if (op === "claim" && result.job) {
    check(result.job === item.job);
    item.claimedAt = time;
  }
  if (op === "result" && result.status === "pending")
    result.phase =
      item.status === "claimed" ? "receiver_processing" : "awaiting_receiver";
  if (
    op === "result" &&
    result.delivery === "delayed" &&
    item.status === "queued"
  ) {
    result.wakeObserved = item.observedAt !== undefined;
    result.instruction = result.wakeObserved
      ? "A watch event was served but no claim arrived. Keep collecting this job only. Do not resubmit."
      : "No watch or claim observed. Check that the paired receiver is awake and connected. Keep collecting this job only. Do not resubmit.";
  }
  if (op === "complete" && result.status === "completed") {
    proof.receipt = await sign(env, proof.rev, {
      op: "receipt",
      from: peer,
      to: home,
      id: uuid(),
      grant: g.id,
      step: g.step,
      request: await hash(g),
      price: 0,
      revision: g.revision,
      output: {
        answer: item.answer,
        job: item.job,
        ...(Number.isSafeInteger(item.claimedAt) && {
          queuedMs: String(item.queuedAt),
          claimedMs: String(item.claimedAt),
          completedMs: String(item.completed),
        }),
      },
      completed: Math.floor(item.completed / 1000),
    });
  }
  if (op === "result" && result.status === "completed") {
    const r = await verify(ring, proof.receipt, peer, home);
    check(
      r.op === "receipt" &&
        r.grant === g.id &&
        r.step === g.step &&
        r.revision === g.revision &&
        r.request === (await hash(g)) &&
        r.price === 0 &&
        r.completed === Math.floor(item.completed / 1000) &&
        r.output.job === result.job &&
        r.output.answer === result.answer,
    );
    const timing = {};
    if (item.claimedAt !== undefined || r.output.claimedMs !== undefined) {
      for (const [field, value] of Object.entries({
        queuedMs: item.queuedAt,
        claimedMs: item.claimedAt,
        completedMs: item.completed,
      })) {
        check(Number.isSafeInteger(value) && r.output[field] === String(value));
        timing[field] = value;
      }
    }
    result.signed = {
      ...timing,
      by: "ACP Router",
      verified: true,
      epoch: ring.revision,
      grant: g.id,
      receipt: r.id,
      digest: await hash(r),
    };
  }
  await current(env, proof.rev);
  check(item.expires > Date.now());
  if (result.signed) item.firstVerifiedMs ??= Date.now();
  return result;
}
// Read-only evidence. Never run collection, sign, wake or reveal a task input.
export async function timeline(db) {
  const state = await db.get("state");
  return (state?.jobs ?? [])
    .filter((j) => !j.privateKey && j.proof && j.expires > Date.now())
    .map((j) => ({
      status: j.status,
      queuedMs: j.queuedAt,
      claimedMs: j.claimedAt,
      completedMs: j.completed,
      firstVerifiedMs: j.firstVerifiedMs,
      receipt: j.proof.receipt?.body.id,
    }));
}
export function control(request, env, routes = []) {
  if (new URL(request.url).pathname !== "/admin/inbox-keys") return;
  return (async () => {
    const token = /^Bearer ([a-fA-F0-9]{64})$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (
      !token ||
      (await digest(token)) !== env.OWNER_HASH ||
      env.OWNER_HASH === env.HOME_HASH
    )
      return new Response(null, { status: 403 });
    const headers = { "cache-control": "no-store" };
    if (
      request.method === "POST" &&
      request.headers.get("x-acp-action") === "timeline"
    ) {
      const active = routes.filter(
        (r) =>
          r.enabled &&
          r.transport === "inbox" &&
          r.effect === "read" &&
          env[r.receiver],
      );
      if (active.some((r) => env[r.receiver] === env.OWNER_HASH))
        return new Response(null, { status: 403 });
      const rows = await Promise.all(
        active.map(async (r) => {
          const channel = JSON.stringify([
            env.HOME_HASH,
            env[r.receiver],
            r.provider,
            r.discover ? [r.namespace, r.pattern, r.discover] : r.capability,
            r.validate,
            ...(r.personal ? ["personal", env.OWNER_HASH] : []),
          ]);
          return {
            provider: r.provider,
            jobs: await env.INBOX.getByName(channel).receiptTimeline(),
          };
        }),
      );
      return Response.json(
        rows.filter((r) => r.jobs.length),
        { headers },
      );
    }
    if (
      request.method === "POST" &&
      request.headers.get("x-acp-action") === "probe"
    ) {
      const nodes = await Promise.all(
        ["west", "east"].map(async (name) => {
          const stub = env.INBOX.getByName("acp:inbox:probe:" + name);
          return stub.keyProbe();
        }),
      );
      return Response.json(nodes, { headers });
    }
    if (request.method === "GET")
      return Response.json(await read(env), { headers });
    if (
      request.method !== "POST" ||
      request.headers.get("x-acp-action") !== "rotate"
    )
      return new Response(null, { status: 400 });
    const result = await registry(env).keyOperation(
      "rotate",
      Number(request.headers.get("if-match")),
    );
    return result
      ? Response.json(result, { headers })
      : new Response(null, { status: 409 });
  })();
}

// Dedicated probe objects never dispatch to an external receiver.
export async function probe(self) {
  const state = (await self.ctx.storage.get("probe")) ?? { jobs: [] };
  const run = (op, data) =>
    signedTransition(self, state, op, data, (s, o, d) => {
      if (o === "enqueue") {
        const job = uuid();
        s.jobs = [
          { ...d, job, expires: Date.now() + 600000, status: "queued" },
        ];
        return { job };
      }
      const item = s.jobs[0];
      if (o === "complete") {
        item.completed = Date.now();
        item.answer = "ok";
        item.status = "completed";
      }
      return { job: item.job, status: item.status, answer: item.answer };
    });
  const previous = state.jobs[0];
  const prior =
    previous && previous.expires > Date.now()
      ? (await run("result", { job: previous.job })).status
      : null;
  const { job } = await run("enqueue", { subject: "example" });
  await run("complete", { job });
  const { signed } = await run("result", { job });
  await self.ctx.storage.put("probe", state);
  return { epoch: signed.epoch, verified: signed.verified, prior };
}
