// Independent extension client. Dependencies are a JSON Schema validator and Node.
import { readFileSync } from "node:fs";
import {
  sign,
  verify,
  createHash,
  randomUUID,
  createPublicKey,
} from "node:crypto";
import Ajv from "ajv/dist/2020.js";
import { DatabaseSync } from "node:sqlite";
const schema = JSON.parse(
  readFileSync(process.env.SPEC || "../../spec/extensions/schema.json"),
);
const validate = new Ajv({ strict: false }).compile(schema);
export function check(ok) {
  if (!ok) throw Error("Extension check failed");
}
export const now = () => Math.floor(Date.now() / 1000);
export function canon(x) {
  if (typeof x === "string") check(x.isWellFormed());
  if (typeof x === "number") check(Number.isSafeInteger(x));
  if (Array.isArray(x)) return "[" + x.map(canon).join(",") + "]";
  if (x && typeof x === "object")
    return (
      "{" +
      Object.keys(x)
        .sort()
        .map((k) => canon(k) + ":" + canon(x[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(x);
}
export const hash = (x) => createHash("sha256").update(canon(x)).digest("hex");
const bytes = (b) => Buffer.from("ACP-EXT-1\n" + canon(b));
export function seal(body, key) {
  const message = {
    body,
    sig: sign(null, bytes(body), key).toString("base64url"),
  };
  check(validate(message));
  return message;
}
export function open(msg, key, from, to, op) {
  check(
    validate(msg) &&
      msg.sig &&
      verify(null, bytes(msg.body), key, Buffer.from(msg.sig, "base64url")),
  );
  const b = msg.body;
  check(b.from === from && b.to === to && b.op === op);
  return b;
}
const features = ["negotiation", "policy", "receipt", "delivery", "workflow"];
export function manifest(m, p) {
  check(
    validate(m) &&
      m.issuer === p.name &&
      features.every((x) => m.features.includes(x)),
  );
}
export async function exchange(p, msg, expected = 200) {
  const url = new URL(p.origin);
  check(
    url.origin === p.origin &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && url.hostname === "127.0.0.1")),
  );
  const body = msg && canon(msg);
  if (msg) check(Buffer.byteLength(body) <= 65536);
  const r = await fetch(p.origin + "/acp/extensions/v1", {
    method: msg ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: msg
      ? {
          Authorization: "Bearer " + p.token,
          "Accept-Encoding": "identity",
          "Content-Type": "application/json",
        }
      : { "Accept-Encoding": "identity" },
    body,
  });
  check((r.headers.get("content-encoding") ?? "identity") === "identity");
  check(
    r.headers
      .get("cache-control")
      ?.toLowerCase()
      .split(",")
      .some((x) => x.trim() === "no-store"),
  );
  const pending =
    r.status === 202 &&
    expected === 200 &&
    ["fetch", "grant"].includes(msg?.body.op);
  check(r.status === expected || pending);
  const chunks = [];
  let n = 0;
  for await (const c of r.body ?? []) {
    n += c.length;
    check(n <= 65536);
    chunks.push(c);
  }
  if (pending) {
    check(n === 0);
    return null;
  }
  if (expected !== 200) {
    check(n === 0);
    return;
  }
  check(r.headers.get("content-type")?.split(";")[0] === "application/json");
  const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    Buffer.concat(chunks),
  );
  const data = JSON.parse(raw);
  check(canon(data) === raw && validate(data));
  return data;
}
export async function ballot(peers, step, limits, context) {
  check(new Set(peers.map((p) => p.name)).size === peers.length);
  const entries = await Promise.allSettled(
    peers.map(async (p) => {
      manifest(await exchange(p), p);
      const q = {
        op: "quote",
        from: p.home,
        to: p.name,
        id: randomUUID(),
        skill: step.skill,
        effect: step.effect,
        maxPrice: limits.maxPrice,
        maxRetention: limits.maxRetention,
        maxEta: limits.maxEta,
      };
      const envelope = await exchange(p, seal(q, p.privateKey));
      if (envelope.body?.op === "decline") {
        const decline = open(envelope, p.publicKey, p.name, p.home, "decline");
        check(decline.quote === q.id);
        throw Error("Declined");
      }
      const o = open(envelope, p.publicKey, p.name, p.home, "offer");
      check(
        o.quote === q.id &&
          o.skill === q.skill &&
          o.effect === q.effect &&
          o.expires > now() &&
          o.expires <= now() + 120 &&
          o.price <= limits.maxPrice &&
          o.retention <= limits.maxRetention &&
          o.eta <= limits.maxEta &&
          o.keys.every(
            (k) => p.allowed.includes(k) && Object.hasOwn(context, k),
          ),
      );
      return { p, o, envelope, q };
    }),
  );
  const choices = entries
    .filter((x) => x.status === "fulfilled")
    .map((x) => x.value);
  choices.sort(
    ({ o: a }, { o: b }) =>
      a.price - b.price ||
      a.retention - b.retention ||
      a.eta - b.eta ||
      (a.from < b.from ? -1 : 1),
  );
  check(choices.length);
  return choices[0];
}
export async function authorize(
  { p, envelope, q },
  step,
  context,
  allow,
  approve,
) {
  const o = structuredClone(
    open(envelope, p.publicKey, p.name, p.home, "offer"),
  );
  check(
    o.quote === q.id &&
      o.price <= q.maxPrice &&
      o.retention <= q.maxRetention &&
      o.eta <= q.maxEta,
  );
  const grant = {
    op: "grant",
    id: randomUUID(),
    step: randomUUID(),
    from: p.home,
    to: p.name,
    offer: o.id,
    terms: hash(o),
    input: structuredClone(step.input),
    context: Object.fromEntries(o.keys.map((k) => [k, context[k]])),
    expires: o.expires,
    revision: 1,
    approved: o.effect === "write",
  };
  check(
    o.skill === step.skill &&
      o.effect === step.effect &&
      o.keys.every((k) => p.allowed.includes(k)),
  );
  const review = () => structuredClone({ grant, offer: o, step });
  check((await allow(review())) === true);
  if (grant.approved) check((await approve(review())) === true);
  check(grant.expires > now());
  return seal(grant, p.privateKey);
}
export function receipt(p, o, g, env) {
  const r = open(env, p.publicKey, p.name, p.home, "receipt");
  check(
    g.from === p.home &&
      g.to === p.name &&
      o.from === p.name &&
      o.to === p.home &&
      g.offer === o.id &&
      g.terms === hash(o) &&
      r.grant === g.id &&
      r.step === g.step &&
      r.request === hash(g) &&
      r.price === o.price &&
      r.revision === g.revision &&
      r.completed <= now(),
  );
  return r;
}
export function inbox(file) {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS incoming(issuer TEXT, rid TEXT, gid TEXT, owner TEXT, thread TEXT, digest TEXT, payload TEXT, PRIMARY KEY(issuer,rid), UNIQUE(issuer,gid))",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS pending(issuer TEXT, gid TEXT, owner TEXT, thread TEXT, binding TEXT, PRIMARY KEY(issuer,gid))",
  );
  return {
    close: () => db.close(),
    reserve({ p, envelope, grant, owner, thread }) {
      const key = hash({
        home: p.home,
        publicKey: p.publicKey
          .export({ format: "der", type: "spki" })
          .toString("hex"),
      });
      const serialized = canon({ envelope, grant, key });
      db.prepare("INSERT INTO pending VALUES(?,?,?,?,?)").run(
        p.name,
        grant.body.id,
        owner,
        thread,
        serialized,
      );
    },
    restore(p, gid, owner, thread) {
      const row = db
        .prepare(
          "SELECT binding FROM pending WHERE issuer=? AND gid=? AND owner=? AND thread=?",
        )
        .get(p.name, gid, owner, thread);
      check(row);
      const { envelope, grant, key } = JSON.parse(row.binding);
      check(
        key ===
          hash({
            home: p.home,
            publicKey: p.publicKey
              .export({ format: "der", type: "spki" })
              .toString("hex"),
          }),
      );
      const o = open(envelope, p.publicKey, p.name, p.home, "offer");
      const g = open(
        grant,
        createPublicKey(p.privateKey),
        p.home,
        p.name,
        "grant",
      );
      check(g.id === gid && g.terms === hash(o) && g.offer === o.id);
      return { p, o, grant, owner, thread, db: this };
    },
    committed(issuer, gid, owner, thread) {
      const row = db
        .prepare(
          "SELECT payload FROM incoming WHERE issuer=? AND gid=? AND owner=? AND thread=?",
        )
        .get(issuer, gid, owner, thread);
      return row && JSON.parse(row.payload);
    },
    store(owner, thread, envelope) {
      const r = envelope.body;
      const result = db
        .prepare("INSERT OR IGNORE INTO incoming VALUES(?,?,?,?,?,?,?)")
        .run(r.from, r.id, r.grant, owner, thread, hash(r), canon(envelope));
      const row = db
        .prepare("SELECT * FROM incoming WHERE issuer=? AND rid=?")
        .get(r.from, r.id);
      check(
        row &&
          row.digest === hash(r) &&
          row.owner === owner &&
          row.thread === thread,
      );
      return result.changes;
    },
  };
}
export async function collect(binding, env) {
  const { p, o, grant, owner, thread, db, validOutput } = binding;
  const g = open(grant, createPublicKey(p.privateKey), p.home, p.name, "grant");
  const cached = db.committed(p.name, g.id, owner, thread);
  if (!env && !cached) {
    const fetchMsg = seal(
      { op: "fetch", from: p.home, to: p.name, grant: g.id },
      p.privateKey,
    );
    const deadline = Date.now() + (binding.timeoutMs ?? 30000);
    let delay = 1000;
    if (env === null)
      await new Promise((resolve) => setTimeout(resolve, delay));
    do {
      check(Date.now() < deadline);
      env = await exchange(p, fetchMsg);
      if (env) break;
      check(Date.now() + delay < deadline);
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(30000, delay * 2);
    } while (!env);
  }
  const r = receipt(p, o, g, env || cached);
  check(
    r.request === hash(g) &&
      r.grant === g.id &&
      r.from === p.name &&
      r.to === p.home,
  );
  check(validOutput(o.skill, structuredClone(r.output)) === true);
  db.store(owner, thread, env || cached);
  const ack = seal(
    {
      op: "ack",
      from: p.home,
      to: p.name,
      receipt: r.id,
      grant: g.id,
      digest: hash(r),
    },
    p.privateKey,
  );
  await exchange(p, ack, 204);
  return r.output;
}
export async function workflow(plan, execute) {
  plan = structuredClone(plan);
  check(validate(plan) && plan.steps);
  const known = new Set();
  for (const s of plan.steps) {
    check(!known.has(s.id) && s.after.every((id) => known.has(id)));
    const fields = new Set(Object.keys(s.input));
    for (const x of s.take) {
      check(known.has(x.source) && !fields.has(x.target));
      fields.add(x.target);
    }
    known.add(s.id);
  }
  const jobs = new Map();
  for (const s of plan.steps) {
    const job = Promise.all(
      [...s.after, ...s.take.map((x) => x.source)].map((k) => jobs.get(k)),
    ).then(async () => {
      for (const x of s.take) {
        const value = await jobs.get(x.source);
        check(
          Object.hasOwn(value, x.field) && typeof value[x.field] === "string",
        );
        s.input[x.target] = value[x.field];
      }
      return execute(structuredClone(s));
    });
    jobs.set(s.id, job);
  }
  const outcomes = await Promise.allSettled(jobs.values());
  return plan.steps.map((s, i) => ({
    id: s.id,
    status: outcomes[i].status,
    ...(s.publish && outcomes[i].status === "fulfilled"
      ? { output: outcomes[i].value }
      : {}),
  }));
}
