import { createServer } from "node:http";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import {
  verifyApplicant,
  downloadAttachment,
  Router,
  trustDirectory,
  enrollSigned,
  packData,
  unpackData,
  readAttachment,
  ResourceStore,
} from "../../sdk/typescript/dist/index.js";
import { SignedStore } from "../../sdk/typescript/dist/journal.js";
import { serve } from "../../integrations/router/server.mjs";
const root = mkdtempSync(join(tmpdir(), "sdk-v1-")),
  children = [];
const lookup = "org.example.lookup.v1",
  second = "org.example.second.v1",
  rich = "org.example.rich.v1",
  write = "org.example.write.v1";
const resources = new ResourceStore(200000);
const fileToken = randomBytes(32).toString("hex");
const fileScope = {
  issuer: "caller",
  audience: "alpha",
  subject: "project",
  expires: Math.floor(Date.now() / 1000) + 120,
};
let downloads = 0;
const files = createServer(async (req, res) => {
  const scope =
    req.headers.authorization === "Bearer " + fileToken ? fileScope : undefined;
  const response = resources.serve(req.url.split("/").at(-1), scope);
  if (response.ok) downloads++;
  res
    .writeHead(response.status, Object.fromEntries(response.headers))
    .end(new Uint8Array(await response.arrayBuffer()));
});
files.listen(0, "127.0.0.1");
await once(files, "listening");
const skills = [lookup, second, rich, write, "org.example.media.v1"];
const raw = (k, type) => k.export({ type, format: "der" }).subarray(-32);
async function peer(issuer, price, retention, callback = {}) {
  const client = generateKeyPairSync("ed25519"),
    provider = generateKeyPairSync("ed25519");
  const token = randomBytes(32).toString("hex");
  const child = spawn("python", ["-B", "sdk_peer.py"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  children.push(child);
  const file = join(root, issuer);
  const lines = createInterface({ input: child.stdout });
  child.stdin.end(
    JSON.stringify({
      name: issuer,
      ...callback,
      filePort: files.address().port,
      fileToken: issuer === "alpha" ? fileToken : "untrusted",
      price,
      retention,
      file,
      private: raw(provider.privateKey, "pkcs8").toString("hex"),
      accounts: {
        caller: {
          public: raw(client.publicKey, "spki").toString("hex"),
          skills,
          token,
        },
      },
    }) + "\n",
  );
  const [line] = await Promise.race([
    once(lines, "line"),
    once(child, "exit").then(() => {
      throw Error("Provider stopped");
    }),
  ]);
  const meta = JSON.parse(line);
  return {
    meta,
    file,
    auditKeys: {
      home_key: raw(client.publicKey, "spki").toString("hex"),
      issuer_key: raw(provider.publicKey, "spki").toString("hex"),
    },
    peer: {
      origin: "http://127.0.0.1:" + meta.port,
      issuer,
      home: "caller",
      token,
      privateKey: client.privateKey
        .export({ format: "der", type: "pkcs8" })
        .toString("base64url"),
      publicKey: raw(provider.publicKey, "spki").toString("base64url"),
      skills,
      allowed: ["region"],
    },
  };
}
let store = new SignedStore(join(root, "home"));
const calls = (x) => {
  const db = new DatabaseSync(x.file, { readOnly: true });
  try {
    return db.prepare("SELECT count(*) AS n FROM calls").get().n;
  } finally {
    db.close();
  }
};
try {
  const a = await peer("alpha", 0, 0),
    b = await peer("bravo", 2, 60);
  const { meta } = a;
  const network = globalThis.fetch;
  try {
    let proof;
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "https://service.example/acp/extensions/v1/proof");
      assert(!init.headers.Authorization);
      if (proof) return proof.clone();
      proof = await network(a.peer.origin + "/acp/extensions/v1/proof", init);
      return proof.clone();
    };
    const applicant = await verifyApplicant("https://service.example", "alpha");
    assert.equal(applicant.key, a.peer.publicKey);
    await assert.rejects(verifyApplicant("https://service.example", "alpha"));
  } finally {
    globalThis.fetch = network;
  }
  console.log(
    "PASS fresh origin proof and rejection of replayed proof with simulated HTTPS origin",
  );
  let snapshot = meta.first;
  const load = () => trustDirectory(snapshot, meta.root, store.checkpoint);
  assert.equal((await enrollSigned(load, async () => undefined)).length, 0);
  const [enrolled] = await enrollSigned(load, async () => a.peer);
  assert.notEqual(await enrolled.publicKey(), a.peer.publicKey);
  snapshot = meta.second;
  assert.equal(await enrolled.publicKey(), a.peer.publicKey);
  store.close();
  store = new SignedStore(join(root, "home"));
  for (const invalid of [
    meta.first,
    meta.bad,
    meta.revived,
    { ...meta.second, body: { ...meta.second.body, sequence: 9 } },
  ]) {
    snapshot = invalid;
    await assert.rejects(enrolled.publicKey());
  }
  snapshot = meta.second;
  console.log(
    "PASS issuer admission, Python directory signature, key rotation, revocation, durable rollback rejection",
  );
  const router = Router.signed([a.peer, b.peer], { allowLoopback: true });
  const scope = store.scope("local", "thread");
  const base = {
    effect: "read",
    policy: { maxPrice: 2, maxRetention: 60, minRecovery: 10, maxEta: 1000 },
    context: { region: "EU", secret: "local" },
    allow: (x) => JSON.stringify(x.grant.context) === '{"region":"EU"}',
    validate: (v) => v.text === "access",
    journal: scope.journal,
  };
  const args = { query: "access" };
  const r = await router.delegate(lookup, args, base);
  assert.equal(r.provider, "bravo");
  assert(r.acknowledged);
  assert.equal(calls(a), 0);
  assert.equal(calls(b), 1);
  const cached = scope.load(r.receipt.body.grant);
  assert.throws(() =>
    store.scope("local", "different").load(r.receipt.body.grant),
  );
  assert(
    (await router.resume(cached.record, base, cached.receipt)).acknowledged,
  );
  assert.equal(calls(b), 1);
  await assert.rejects(router.delegate(second, args, base));
  let fetches = 0,
    disclosures = 0;
  try {
    globalThis.fetch = async (url, init) => {
      const r = await network(url, init);
      const op = init.body && JSON.parse(init.body).body.op;
      if (op === "fetch") fetches++;
      if (op === "grant") {
        disclosures++;
        await r.arrayBuffer();
        throw Error("reply lost");
      }
      return r;
    };
    const recovered = await router.delegate(lookup, args, base);
    assert.equal(recovered.output.text, "access");
    await assert.rejects(
      router.delegate(second, args, {
        ...base,
        policy: { ...base.policy, minRecovery: 0, maxRetention: 0 },
      }),
    );
    assert.equal(fetches, 1);
    assert.equal(disclosures, 2);
  } finally {
    globalThis.fetch = network;
  }
  console.log(
    "PASS lost reply recovered within retention, zero-retention never fetched or replayed",
  );
  const direct = await router.delegate(second, args, {
    ...base,
    policy: { ...base.policy, minRecovery: 0, maxRetention: 0 },
  });
  assert.equal(direct.retention, 0);
  const db = new DatabaseSync(a.file, { readOnly: true });
  assert.equal(
    db
      .prepare("SELECT body FROM results WHERE id=?")
      .get(direct.receipt.body.grant).body,
    null,
  );
  db.close();
  await assert.rejects(
    router.delegate(write, args, {
      ...base,
      effect: "write",
      approve: () => false,
    }),
  );
  assert.equal(calls(a), 2);
  await router.delegate(write, args, {
    ...base,
    effect: "write",
    approve: ({ grant }) => grant.input.query === "access",
  });
  assert.equal(calls(a), 3);
  console.log(
    "PASS SDK selection, private context filtering, zero-retention inline, explicit approval, duplicate delivery",
  );
  const audio = new TextEncoder().encode("ab".repeat(50000)),
    expires = Math.floor(Date.now() / 1000) + 40;
  const ref = await resources.put(
    { ...fileScope, expires },
    "audio/ogg",
    audio,
  );
  assert.equal(
    resources.serve(ref.id, { ...fileScope, audience: "other" }).status,
    404,
  );
  const data = packData({ items: [{ title: "서울", seats: [1, 3] }] }, [ref]);
  await assert.rejects(
    router.delegate(rich, packData({}, [{ ...ref, audience: "unknown" }]), {
      ...base,
      allow: () => true,
    }),
  );
  const rr = await router.delegate(rich, data, {
    ...base,
    allow: ({ grant }) => grant.to === "alpha",
    validate: (x) => unpackData(x).data.length === 100000,
  });
  assert.deepEqual(unpackData(rr.output).data.items, [
    { title: "서울", seats: [1, 3] },
  ]);
  assert.equal(downloads, 1);
  if (process.env.ACP_TEST_ROUTER) {
    const {verifyInstalled}=await import("../../integrations/router/local/verified-check.mjs");
    await verifyInstalled({root,peer:a.peer,durable:b.peer,resources,fileScope});
  }
  resources.revoke(ref.id);
  assert.equal(resources.serve(ref.id, fileScope).status, 404);
  const stream = async () => new Response(audio).body;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "https://files.example/acp/resources/v1/" + ref.id);
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      return new Response(audio, { headers: { "Content-Type": "audio/ogg" } });
    };
    assert.deepEqual(
      await downloadAttachment(
        ref,
        ref,
        100000,
        ["audio/ogg"],
        "https://files.example",
        "test-only-file-token",
      ),
      audio,
    );
  } finally {
    globalThis.fetch = network;
  }
  assert.deepEqual(
    await readAttachment(ref, ref, 100000, ["audio/ogg"], stream),
    audio,
  );
  for (const changed of [
    { expires: 1 },
    { audience: "other" },
    { size: 10 },
    { sha256: "0".repeat(64) },
    { mediaType: "text/html" },
  ]) {
    await assert.rejects(
      readAttachment(
        { ...ref, ...changed },
        ref,
        100000,
        ["audio/ogg"],
        stream,
      ),
    );
  }
  console.log(
    "PASS nested JSON and scoped 100000-byte synthetic attachment, integrity and recipient rejection",
  );
  const token = randomBytes(32).toString("hex");
  const env = { HOME_HASH: createHash("sha256").update(token).digest("hex") };
  const policy = { ...base, limits: base.policy };
  const grants = [a, b].map(({ peer: p }) => {
    env[p.issuer] = p.token;
    env[p.issuer + "Key"] = p.privateKey;
    return {
      provider: p.issuer,
      enabled: true,
      effect: "read",
      transport: "acp",
      skill: lookup,
      capability: "local.lookup",
      pattern: "text",
      url: p.origin,
      secret: p.issuer,
      signed: {
        home: p.home,
        issuer: p.issuer,
        publicKey: p.publicKey,
        allowed: p.allowed,
        allowLoopback: true,
        signingSecret: p.issuer + "Key",
        policy,
      },
    };
  });
  let fallback = 0;
  grants.push({
    provider: "plain",
    enabled: true,
    effect: "read",
    transport: "a2a",
    capability: "local.lookup",
    pattern: "text",
    priority: 999,
    readAdapter: async () => {
      fallback++;
      return "plain";
    },
  });
  async function request(args) {
    const req = new Request("https://router.example/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "acp_local_lookup", arguments: args },
      }),
    });
    const response = await (
      await serve(
        req,
        env,
        grants,
        () => {
          throw Error();
        },
        0,
      )
    ).json();
    return JSON.parse(response.result.content[0].text);
  }
  const result = await request({ subject: "access" });
  assert.equal(result.provider, "bravo");
  assert.equal(result.termsSource, "signed");
  assert(result.acknowledged);
  assert.equal(
    (await request({ subject: "access", provider: "plain" })).status,
    "unavailable",
  );
  grants[1].signed.publicKey = a.peer.publicKey;
  assert.notEqual((await request({ subject: "access" })).status, "completed");
  assert.equal(fallback, 0);
  console.log(
    "PASS MCP Router to signed SDK provider, no downgrade on key failure or direct pin",
  );
  const callbackToken = randomBytes(32).toString("hex");
  let deliver, raw;
  const pushed = Promise.withResolvers();
  const listener = createServer(async (req, res) => {
    if (
      req.url !== "/acp/extensions/v1/return" ||
      req.headers.authorization !== "Bearer " + callbackToken
    )
      return res.writeHead(403).end();
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      raw = Buffer.concat(chunks);
      const reply = await deliver(raw);
      res.writeHead(reply.status, Object.fromEntries(reply.headers)).end();
      pushed.resolve(reply.status);
    } catch (e) {
      res.writeHead(500).end();
      pushed.reject(e);
    }
  });
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  try {
    const c = await peer("charlie", 1, 60, {
      callbackPort: listener.address().port,
      callbackToken,
    });
    let pin = c.peer.publicKey;
    const home = Router.signed([{ ...c.peer, publicKey: async () => pin }], {
      allowLoopback: true,
    });
    const inbox = () => store.scope("local", "offline");
    deliver = (payload, sub = inbox()) =>
      home.receiveReturn(
        new Request("https://home.example/acp/extensions/v1/return", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        }),
        sub,
        "charlie",
        (out, skill) => skill === lookup && base.validate(out),
      );
    const { record, response } = await home.start(lookup, args, {
      ...base,
      journal: inbox().journal,
    });
    assert.equal(response, 202);
    assert.equal(
      await Promise.race([
        pushed.promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("push timeout")), 7000).unref(),
        ),
      ]),
      204,
    );
    store.close();
    store = new SignedStore(join(root, "home"));
    const gid = record.grant.body.id;
    assert.deepEqual(inbox().deliveries(), [gid]);
    assert.equal(inbox().load(gid).receipt.body.output.text, "access");
    assert.deepEqual(inbox().pending(), []);
    assert.equal(
      (await deliver(raw, store.scope("local", "other"))).status,
      400,
    );
    assert.equal(
      (await deliver(raw.toString().replace("access", "forged"))).status,
      400,
    );
    pin = a.peer.publicKey;
    assert.equal((await deliver(raw)).status, 400);
    pin = c.peer.publicKey;
    const saved = inbox().load(gid);
    execFileSync("python", ["-B", "audit.py"], {
      input: JSON.stringify({
        ...c.auditKeys,
        home: "caller",
        issuer: "charlie",
        skill: lookup,
        grant_id: gid,
        offer: saved.record.offer,
        grant: saved.record.grant,
        receipt: saved.receipt,
      }),
    });
    console.log(
      "PASS detached audit with public pins, wrong grant, issuer, skill and altered result",
    );
    inbox().delivered(gid);
    assert.equal((await deliver(raw)).status, 204);
    assert.deepEqual(inbox().deliveries(), []);
    assert.equal(calls(c), 1);
    console.log(
      "PASS Python signed push, durable offline delivery, scoped replay, tampering and key replacement",
    );
  } finally {
    listener.close();
  }
} finally {
  store.close();
  files.close();
  for (const child of children) child.kill();
  rmSync(root, { recursive: true, force: true });
}
