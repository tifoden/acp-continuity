import {
  bounded,
  check,
  exact,
  keyList,
  object,
  snapshot,
  validSkill,
  type Json,
  type JsonObject,
} from "./wire.js";

const utf = (s: string) => new TextEncoder().encode(s);
const now = () => Math.floor(Date.now() / 1000);
const id = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    v,
  );
function canon(x: Json): string {
  if (Array.isArray(x)) return "[" + x.map(canon).join(",") + "]";
  if (object(x))
    return (
      "{" +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canon(x[k]!))
        .join(",") +
      "}"
    );
  if (typeof x === "number") check(Number.isSafeInteger(x));
  return JSON.stringify(x);
}
function encode(a: Uint8Array) {
  return btoa(String.fromCharCode(...a))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function bytes(key: string) {
  const a = Uint8Array.from(
    atob(key.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  check(encode(a) === key);
  return a;
}
export async function sha256(a: Uint8Array<ArrayBuffer>) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", a)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
const hash = (x: JsonObject) => sha256(utf(canon(x)));
const signing = (x: JsonObject, tag: string) => utf(tag + "\n" + canon(x));
async function sign(body: JsonObject, key: string) {
  const k = await crypto.subtle.importKey(
    "pkcs8",
    bytes(key),
    "Ed25519",
    false,
    ["sign"],
  );
  const sig = encode(
    new Uint8Array(
      await crypto.subtle.sign("Ed25519", k, signing(body, "ACP-EXT-1")),
    ),
  );
  return snapshot({ body, sig });
}
async function open(m: JsonObject, key: string, tag = "ACP-EXT-1") {
  exact(m, ["body", "sig"]);
  check(object(m.body) && typeof m.sig === "string");
  const k = await crypto.subtle.importKey("raw", bytes(key), "Ed25519", false, [
    "verify",
  ]);
  check(
    await crypto.subtle.verify(
      "Ed25519",
      k,
      bytes(m.sig),
      signing(m.body, tag),
    ),
  );
  return m.body;
}
function flat(x: unknown): asserts x is JsonObject {
  check(object(x));
  keyList(Object.keys(x));
  check(
    Object.values(x).every(
      (v) => typeof v === "string" && Array.from(v).length <= 4096,
    ),
  );
}
function origin(url: string, loop = false) {
  const u = new URL(url);
  check(
    url === u.origin &&
      (u.protocol === "https:" ||
        (loop && u.protocol === "http:" && u.hostname === "127.0.0.1")),
  );
}
async function read(r: Response) {
  check(
    !r.redirected &&
      r.headers.get("content-type")?.split(";")[0] === "application/json" &&
      (r.headers.get("content-encoding") ?? "identity") === "identity",
  );
  const buf = new Uint8Array(65536);
  let n = 0;
  check(r.body);
  for await (const chunk of r.body) {
    check(n + chunk.length <= buf.length);
    buf.set(chunk, n);
    n += chunk.length;
  }
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(buf.subarray(0, n));
  const data = snapshot(JSON.parse(text));
  check(text === canon(data));
  return data;
}

export type Checkpoint = (
  authority: string,
  sequence: number,
  digest: string,
  revoked: readonly string[],
) => Promise<boolean>;
/** The pinned authority attests an issuer, origin and current key. Never obtain the authority key from the candidate. */
export async function trustDirectory(
  envelope: JsonObject,
  root: string,
  checkpoint: Checkpoint,
) {
  const b = await open(snapshot(envelope), root, "ACP-DIRECTORY-1");
  exact(b, ["sequence", "issued", "expires", "entries", "revoked"]);
  check(
    bounded(b.sequence) &&
      b.sequence > 0 &&
      bounded(b.issued) &&
      bounded(b.expires) &&
      b.issued <= now() &&
      b.expires > now() &&
      b.expires - b.issued <= 86400,
  );
  check(
    Array.isArray(b.entries) &&
      Array.isArray(b.revoked) &&
      b.revoked.every((x) => typeof x === "string" && bytes(x).length === 32),
  );
  const entries = new Map<string, { origin: string; key: string }>(),
    keys = new Set<string>(),
    urls = new Set<string>();
  for (const x of b.entries) {
    check(object(x));
    exact(x, ["issuer", "origin", "key"]);
    keyList([x.issuer]);
    check(
      typeof x.issuer === "string" &&
        typeof x.origin === "string" &&
        typeof x.key === "string" &&
        bytes(x.key).length === 32,
    );
    origin(x.origin);
    check(
      !entries.has(x.issuer) &&
        !keys.has(x.key) &&
        !urls.has(x.origin) &&
        !b.revoked.includes(x.key),
    );
    entries.set(x.issuer, { origin: x.origin, key: x.key });
    keys.add(x.key);
    urls.add(x.origin);
  }
  check(
    (await checkpoint(
      root,
      b.sequence,
      await hash(b),
      b.revoked as string[],
    )) === true,
  );
  const expires = b.expires;
  return [...entries].map(([issuer, p]) => ({ issuer, ...p, expires }));
}
export async function discoverSigned(
  directory: string,
  root: string,
  checkpoint: Checkpoint,
) {
  origin(directory);
  const r = await fetch(directory + "/.well-known/acp-directory-v1.json", {
    redirect: "error",
    headers: { "Accept-Encoding": "identity" },
    signal: AbortSignal.timeout(5000),
  });
  check(r.status === 200);
  return trustDirectory(await read(r), root, checkpoint);
}
export interface SignedPeer {
  origin: string;
  issuer: string;
  home: string;
  token: string;
  privateKey: string;
  publicKey: string | (() => Promise<string>);
  skills: readonly string[];
  allowed: readonly string[];
}
export interface Journal {
  reserve(record: JsonObject): Promise<boolean>;
  commit(record: JsonObject, receipt: JsonObject): Promise<boolean>;
  acknowledge?(record: JsonObject): Promise<void>;
}
export interface SignedPolicy {
  maxPrice: number;
  maxRetention: number;
  maxEta: number;
  minRecovery: number;
}
export interface SignedOptions {
  effect: "read" | "write";
  context: JsonObject;
  policy: SignedPolicy;
  journal: Journal;
  allow: (review: JsonObject) => Promise<boolean> | boolean;
  approve?: (review: JsonObject) => Promise<boolean> | boolean;
  validate: (output: JsonObject) => boolean;
}
async function current(p: SignedPeer) {
  return typeof p.publicKey === "string" ? p.publicKey : await p.publicKey();
}
async function send(p: SignedPeer, msg?: JsonObject) {
  const body = msg ? canon(msg) : undefined;
  check(!body || utf(body).length <= 65536);
  const r = await fetch(p.origin + "/acp/extensions/v1", {
    method: msg ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: {
      "Accept-Encoding": "identity",
      ...(msg
        ? {
            "Content-Type": "application/json",
            Authorization: "Bearer " + p.token,
          }
        : {}),
    },
    ...(body ? { body } : {}),
  });
  check(
    r.headers
      .get("cache-control")
      ?.split(",")
      .some((x) => x.trim().toLowerCase() === "no-store"),
  );
  if (r.status === 204 || r.status === 202) {
    check(
      r.status === 204
        ? object(msg?.body) && msg.body.op === "ack"
        : object(msg?.body) && ["grant", "fetch"].includes(String(msg.body.op)),
    );
    check(!(await r.body?.getReader().read())?.value);
    return r.status;
  }
  check(r.status === 200);
  return read(r);
}
async function received(p: SignedPeer, m: JsonObject, key: string, op: string) {
  check((await current(p)) === key);
  const b = await open(m, key);
  check(b.from === p.issuer && b.to === p.home && b.op === op);
  return b;
}
export class SignedRefusal extends Error {
  constructor(readonly status: "unavailable" | "denied") {
    super(status);
  }
}
export class SignedRouter {
  readonly #peers: SignedPeer[];
  constructor(
    peers: readonly SignedPeer[],
    options: { allowLoopback?: boolean } = {},
  ) {
    check(peers.length > 0 && peers.length <= 32);
    for (const k of ["origin", "issuer", "token"] as const)
      check(new Set(peers.map((p) => p[k])).size === peers.length);
    this.#peers = peers.map((p) => {
      origin(p.origin, options.allowLoopback === true);
      keyList([p.issuer, p.home]);
      keyList(p.allowed);
      check(
        p.skills.length &&
          p.skills.every(validSkill) &&
          /^[a-zA-Z0-9._~+/-]{16,4096}={0,2}$/.test(p.token),
      );
      return { ...p, allowed: [...p.allowed], skills: [...p.skills] };
    });
  }
  async delegate(skill: string, input: JsonObject, options: SignedOptions) {
    const { record, response } = await this.start(skill, input, options);
    return this.resume(record, options, response);
  }
  async start(skill: string, input: JsonObject, options: SignedOptions) {
    const { effect, journal, allow, approve } = options;
    const args = snapshot(input),
      context = snapshot(options.context);
    flat(args);
    const refs = Object.hasOwn(args, "acpData")
      ? unpackData(args).attachments
      : [];
    const freshRefs = () => refs.every((ref) => ref.expires > now());
    check(freshRefs());
    const { maxPrice, maxRetention, maxEta, minRecovery } = options.policy;
    check(
      validSkill(skill) &&
        ["read", "write"].includes(effect) &&
        [maxPrice, maxRetention, maxEta, minRecovery].every(bounded) &&
        minRecovery <= maxRetention,
    );
    const choices = await Promise.allSettled(
      this.#peers
        .filter(
          (p) =>
            p.skills.includes(skill) &&
            refs.every(
              (ref) => ref.audience === p.issuer && ref.issuer === p.home,
            ),
        )
        .map(async (p) => {
          const key = await current(p);
          check(bytes(key).length === 32);
          const m = await send(p);
          check(object(m));
          exact(m, ["issuer", "features", "version"]);
          const features = m.features;
          check(
            m.issuer === p.issuer &&
              m.version === 1 &&
              Array.isArray(features) &&
              ["negotiation", "policy", "receipt", "delivery"].every((x) =>
                features.includes(x),
              ),
          );
          const q = {
            op: "quote",
            from: p.home,
            to: p.issuer,
            id: crypto.randomUUID(),
            skill,
            effect,
            maxPrice,
            maxRetention,
            maxEta,
          };
          const envelope = await send(p, await sign(q, p.privateKey));
          check(object(envelope));
          if (object(envelope.body) && envelope.body.op === "decline") {
            const decline = await received(p, envelope, key, "decline");
            exact(decline, ["op", "from", "to", "quote"]);
            check(decline.quote === q.id);
            throw new SignedRefusal("unavailable");
          }
          const o = await received(p, envelope, key, "offer");
          exact(o, [
            "op",
            "from",
            "to",
            "id",
            "quote",
            "skill",
            "effect",
            "price",
            "retention",
            "eta",
            "keys",
            "expires",
          ]);
          check(
            id(o.id) &&
              o.quote === q.id &&
              o.skill === skill &&
              o.effect === effect &&
              bounded(o.expires) &&
              o.expires > now() &&
              o.expires <= now() + 120 &&
              refs.every((ref) => ref.expires <= Number(o.expires)),
          );
          check(
            bounded(o.price) &&
              o.price <= maxPrice &&
              bounded(o.eta) &&
              o.eta <= maxEta &&
              bounded(o.retention) &&
              o.retention <= maxRetention &&
              o.retention >= minRecovery,
          );
          keyList(o.keys);
          check(
            o.keys.every(
              (k) => p.allowed.includes(k) && Object.hasOwn(context, k),
            ),
          );
          const selected = snapshot(
            Object.fromEntries(o.keys.map((k) => [k, context[k]])),
          );
          flat(selected);
          return {
            p,
            key,
            o,
            envelope,
            selected,
            price: o.price,
            retention: o.retention,
            eta: o.eta,
            expires: o.expires,
          };
        }),
    );
    const [winner] = choices
      .flatMap((r) =>
        r.status === "fulfilled" && r.value.expires > now() ? [r.value] : [],
      )
      .sort(
        (a, b) =>
          a.price - b.price ||
          a.retention - b.retention ||
          a.eta - b.eta ||
          (a.p.issuer < b.p.issuer ? -1 : 1),
      );
    if (!winner) throw new SignedRefusal("unavailable");
    const { p, key, o, envelope, selected, expires } = winner;
    const body = snapshot({
      op: "grant",
      from: p.home,
      to: p.issuer,
      id: crypto.randomUUID(),
      step: crypto.randomUUID(),
      offer: o.id,
      terms: await hash(o),
      input: args,
      context: selected,
      expires,
      revision: 1,
      approved: effect === "write",
    });
    const review = snapshot({ origin: p.origin, offer: o, grant: body });
    if ((await allow(review)) !== true) throw new SignedRefusal("denied");
    if (effect === "write" && (!approve || (await approve(review)) !== true))
      throw new SignedRefusal("denied");
    const grant = await sign(body, p.privateKey);
    check(utf(canon(grant)).length <= 65536);
    const record = snapshot({ origin: p.origin, key, offer: envelope, grant });
    check((await current(p)) === key && now() < expires && freshRefs());
    check((await journal.reserve(record)) === true);
    check((await current(p)) === key && now() < expires && freshRefs());
    let response;
    try {
      response = await send(p, grant);
    } catch {
      response = undefined;
    }
    return { record, response };
  }
  // The host authenticates and selects the subscription before decoding.
  async receiveReturn(
    request: Request,
    scope: { journal: Journal; load(id: string): { record: JsonObject } },
    issuer: string,
    validate: (output: JsonObject, skill: string) => boolean,
  ) {
    const reply = (status: number) =>
      new Response(null, { status, headers: { "Cache-Control": "no-store" } });
    try {
      check(request.method === "POST" && request.body);
      const env = await read(
        new Response(request.body, { headers: request.headers }),
      );
      check(
        object(env.body) &&
          env.body.op === "receipt" &&
          env.body.from === issuer &&
          id(env.body.grant),
      );
      const { record } = scope.load(env.body.grant);
      const offer = record.offer;
      check(
        object(offer) &&
          object(offer.body) &&
          offer.body.from === issuer &&
          typeof offer.body.skill === "string" &&
          bounded(offer.body.retention) &&
          offer.body.retention > 0,
      );
      const skill = offer.body.skill;
      const result = await this.resume(
        record,
        { journal: scope.journal, validate: (out) => validate(out, skill) },
        env,
      );
      return reply(result.acknowledged ? 204 : 503);
    } catch {
      return reply(400);
    }
  }
  async resume(
    saved: JsonObject,
    { journal, validate }: Pick<SignedOptions, "journal" | "validate">,
    initial?: JsonObject | number,
  ) {
    const record = snapshot(saved);
    const p = this.#peers.find((x) => x.origin === record.origin);
    check(
      p &&
        object(record.offer) &&
        object(record.grant) &&
        typeof record.key === "string",
    );
    const key = record.key;
    const o = await received(p, record.offer, key, "offer");
    const g = record.grant.body;
    check(object(g) && (await sign(g, p.privateKey)).sig === record.grant.sig);
    check(
      object(g) &&
        g.from === p.home &&
        g.to === p.issuer &&
        g.offer === o.id &&
        g.terms === (await hash(o)) &&
        typeof o.skill === "string" &&
        p.skills.includes(o.skill),
    );
    const request = { from: p.home, to: p.issuer, grant: g.id };
    let env = initial;
    if (!object(env)) {
      check(bounded(o.retention) && o.retention > 0);
      const fetchMsg = await sign(
        snapshot({ ...request, op: "fetch" }),
        p.privateKey,
      );
      const end = Date.now() + Math.min(15000, o.retention * 1000);
      for (
        let delay = initial === 202 ? 1000 : 0;
        Date.now() + delay < end;
        delay = delay ? delay * 2 : 1000
      ) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        check((await current(p)) === key);
        env = await send(p, fetchMsg);
        if (env !== 202) break;
      }
    }
    check(object(env));
    const r = await received(p, env, key, "receipt");
    exact(r, [
      "op",
      "from",
      "to",
      "id",
      "grant",
      "step",
      "request",
      "price",
      "revision",
      "output",
      "completed",
    ]);
    check(
      id(r.id) &&
        r.grant === g.id &&
        r.step === g.step &&
        r.request === (await hash(g)) &&
        r.price === o.price &&
        r.revision === g.revision &&
        bounded(r.completed) &&
        r.completed <= now(),
    );
    flat(r.output);
    if (Object.hasOwn(r.output, "acpData")) {
      check(
        unpackData(r.output).attachments.every(
          (a) =>
            a.issuer === p.issuer && a.audience === p.home && a.expires > now(),
        ),
      );
    }
    check(validate(r.output) === true);
    check((await current(p)) === key);
    check((await journal.commit(record, env)) === true);
    const ack = await sign(
      snapshot({ ...request, op: "ack", receipt: r.id, digest: await hash(r) }),
      p.privateKey,
    );
    check((await current(p)) === key);
    let acknowledged = false;
    try {
      acknowledged = (await send(p, ack)) === 204;
    } catch {}
    if (acknowledged && journal.acknowledge) await journal.acknowledge(record);
    return {
      provider: p.issuer,
      output: r.output,
      receipt: env,
      acknowledged,
      retention: o.retention,
      price: o.price,
      eta: o.eta,
    };
  }
}

export type ResourceScope = {
  issuer: string;
  audience: string;
  subject: string;
  expires: number;
};
export type Attachment = ResourceScope & {
  id: string;
  mediaType: string;
  size: number;
  sha256: string;
};
function resource(a: JsonObject): asserts a is Attachment {
  exact(a, [
    "issuer",
    "audience",
    "subject",
    "expires",
    "id",
    "mediaType",
    "size",
    "sha256",
  ]);
  for (const k of ["issuer", "audience", "subject"]) keyList([a[k]]);
  check(
    id(a.id) &&
      bounded(a.expires) &&
      bounded(a.size) &&
      a.size > 0 &&
      typeof a.sha256 === "string" &&
      /^[a-f0-9]{64}$/.test(a.sha256),
  );
  check(
    typeof a.mediaType === "string" &&
      /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(a.mediaType),
  );
}
export function packData(
  data: JsonObject,
  attachments: readonly Attachment[] = [],
) {
  const x = snapshot({ data, attachments });
  for (const a of attachments) resource(a);
  check(
    attachments.length <= 16 &&
      new Set(attachments.map((a) => a.id)).size === attachments.length,
  );
  const result = { acpData: canon(x) };
  flat(result);
  return result;
}
export function unpackData(input: JsonObject) {
  exact(input, ["acpData"]);
  flat(input);
  check(typeof input.acpData === "string");
  const x = snapshot(JSON.parse(input.acpData));
  exact(x, ["data", "attachments"]);
  check(object(x.data) && Array.isArray(x.attachments));
  const attachments = x.attachments.map((a: unknown) => {
    check(object(a));
    resource(a);
    return a;
  });
  check(packData(x.data, attachments).acpData === input.acpData);
  return { data: x.data, attachments };
}
export async function readAttachment(
  ref: Attachment,
  scope: ResourceScope,
  maxBytes: number,
  types: readonly string[],
  read: (id: string) => Promise<ReadableStream<Uint8Array>>,
) {
  const a = snapshot(ref);
  resource(a);
  check(
    a.issuer === scope.issuer &&
      a.audience === scope.audience &&
      a.subject === scope.subject &&
      a.expires <= scope.expires &&
      now() < a.expires,
  );
  check(types.includes(a.mediaType) && bounded(maxBytes) && a.size <= maxBytes);
  const chunks: Uint8Array[] = [];
  let n = 0;
  for await (const part of await read(a.id)) {
    n += part.byteLength;
    check(n <= a.size && now() < a.expires);
    chunks.push(part.slice());
  }
  check(n === a.size);
  const data = new Uint8Array(n);
  let offset = 0;
  for (const c of chunks) {
    data.set(c, offset);
    offset += c.length;
  }
  check((await sha256(data)) === a.sha256 && now() < a.expires);
  return data;
}

/** Discovery never supplies secrets or permissions. Only locally provisioned identities can join. */
export async function enrollSigned(
  load: () => ReturnType<typeof trustDirectory>,
  provision: (
    issuer: string,
    origin: string,
  ) => Promise<Omit<SignedPeer, "issuer" | "origin" | "publicKey"> | undefined>,
) {
  const peers: SignedPeer[] = [];
  for (const entry of await load()) {
    const { issuer, origin } = entry;
    if (entry.expires <= now()) continue;
    const local = await provision(issuer, origin);
    if (!local) continue;
    peers.push({
      ...local,
      origin,
      issuer,
      publicKey: async () => {
        const live = (await load()).find(
          (x) => x.issuer === issuer && x.origin === origin,
        );
        check(live && live.expires > now());
        return live.key;
      },
    });
  }
  return peers;
}

/** Only call with an operator-allowlisted origin. Proves control of a key at that origin, not corporate identity. */
export async function verifyApplicant(url: string, issuer: string) {
  origin(url);
  keyList([issuer]);
  const nonce = crypto.randomUUID();
  const request = { issuer, origin: url, nonce };
  const r = await fetch(url + "/acp/extensions/v1/proof", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: {
      "Content-Type": "application/json",
      "Accept-Encoding": "identity",
    },
    body: canon(request),
  });
  check(r.status === 200);
  const doc = await read(r);
  check(object(doc.body) && typeof doc.body.key === "string");
  const key = doc.body.key;
  const proof = await open(doc, key, "ACP-ORIGIN-1");
  exact(proof, ["issuer", "origin", "nonce", "key"]);
  check(
    proof.origin === url && proof.issuer === issuer && proof.nonce === nonce,
  );
  return { issuer, origin: url, key };
}

export async function downloadAttachment(
  ref: Attachment,
  scope: ResourceScope,
  maxBytes: number,
  types: readonly string[],
  resourceOrigin: string,
  token: string,
) {
  origin(resourceOrigin);
  check(/^[a-zA-Z0-9._~+/-]{16,4096}={0,2}$/.test(token));
  const a = snapshot(ref);
  resource(a);
  return readAttachment(a, scope, maxBytes, types, async (uuid) => {
    const r = await fetch(resourceOrigin + "/acp/resources/v1/" + uuid, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: "Bearer " + token,
        "Accept-Encoding": "identity",
      },
    });
    check(
      r.status === 200 &&
        !r.redirected &&
        r.body &&
        r.headers.get("content-type") === a.mediaType &&
        (r.headers.get("content-encoding") ?? "identity") === "identity",
    );
    const size = r.headers.get("content-length");
    check(size === null || size === String(a.size));
    return r.body;
  });
}

/** Bounded in-memory resource origin. Mount behind a host authenticator. */
export class ResourceStore {
  readonly #items = new Map<
    string,
    { ref: Attachment; data: Uint8Array<ArrayBuffer> }
  >();
  readonly #limit: number;
  #used = 0;
  constructor(byteLimit: number) {
    check(bounded(byteLimit) && byteLimit > 0);
    this.#limit = byteLimit;
  }
  sweep() {
    for (const [id, { ref }] of this.#items)
      if (ref.expires <= now()) this.revoke(id);
  }
  revoke(id: string) {
    const item = this.#items.get(id);
    if (item) {
      this.#used -= item.data.length;
      this.#items.delete(id);
    }
  }
  async put(scope: ResourceScope, mediaType: string, source: Uint8Array) {
    check(source.length <= this.#limit);
    const data = new Uint8Array(source);
    const ref = snapshot({
      ...scope,
      id: crypto.randomUUID(),
      mediaType,
      size: data.length,
      sha256: await sha256(data),
    });
    resource(ref);
    this.sweep();
    check(ref.expires > now() && this.#used + data.length <= this.#limit);
    this.#items.set(ref.id, { ref, data });
    this.#used += data.length;
    return ref;
  }
  serve(id: string, authenticated: ResourceScope | undefined) {
    this.sweep();
    const item = this.#items.get(id);
    const headers = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "attachment",
    };
    if (
      !item ||
      !authenticated ||
      item.ref.issuer !== authenticated.issuer ||
      item.ref.audience !== authenticated.audience ||
      item.ref.subject !== authenticated.subject ||
      !bounded(authenticated.expires) ||
      authenticated.expires <= now()
    )
      return new Response(null, { status: 404, headers });
    return new Response(item.data, {
      headers: {
        ...headers,
        "Content-Type": item.ref.mediaType,
        "Content-Length": String(item.ref.size),
      },
    });
  }
}
