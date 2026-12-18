import assert from "node:assert/strict";
import { randomBytes, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  authorize,
  ballot,
  workflow,
  collect,
  exchange,
  hash,
  inbox,
  manifest,
  receipt,
  seal,
} from "./home.mjs";
const plan = JSON.parse(
  readFileSync(process.env.VECTORS || "../../spec/extensions/vectors.json"),
).plan;
const dir = mkdtempSync(join(tmpdir(), "acp-extensions-"));
const children = [];
const raw = (key, type) =>
  key.export({ type, format: "der" }).subarray(-32).toString("hex");
const skills = plan.steps.map((s) => s.skill);
function pair(name, price) {
  const provider = generateKeyPairSync("ed25519");
  const p = {
    name,
    publicKey: provider.publicKey,
    config: {
      file: join(dir, name),
      deferWrites: true,
      name,
      price,
      private: raw(provider.privateKey, "pkcs8"),
      accounts: {},
    },
  };
  for (const home of ["owner", "other"]) {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const token = randomBytes(32).toString("hex");
    p.config.accounts[home] = { public: raw(publicKey, "spki"), token, skills };
    p[home] = {
      name,
      publicKey: provider.publicKey,
      privateKey,
      token,
      home,
      allowed: ["region"],
    };
  }
  return p;
}
async function start(p) {
  const proc = spawn(process.env.PYTHON || "python", ["-B", "peer.py"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  children.push(proc);
  p.proc = proc;
  const lines = createInterface({ input: proc.stdout });
  proc.stdin.end(JSON.stringify(p.config) + "\n");
  const [port] = await Promise.race([
    once(lines, "line"),
    once(proc, "exit").then(() => {
      throw Error("Peer stopped");
    }),
  ]);
  p.owner.origin = p.other.origin = "http://127.0.0.1:" + Number(port);
}
const limits = { maxPrice: 30, maxEta: 500, maxRetention: 60 },
  context = { region: "EU", private: "excluded" };
const A = pair("alpha", 0),
  B = pair("beta", 20);
let db = inbox(join(dir, "inbox"));
const yes = () => true,
  no = () => false;
try {
  await Promise.all([start(A), start(B)]);
  const peers = [B.owner, A.owner];
  const c = A.owner;
  const probe = spawnSync(process.execPath, ["probe.mjs"], {
    encoding: "utf8",
    timeout: 20000,
    input: JSON.stringify({
      name: c.name,
      home: c.home,
      token: c.token,
      origin: c.origin,
      privatePem: c.privateKey.export({ format: "pem", type: "pkcs8" }),
      publicPem: c.publicKey.export({ format: "pem", type: "spki" }),
    }),
  });
  assert.equal(probe.status, 0, probe.stderr);
  console.log(probe.stdout.trim());
  assert.throws(() =>
    manifest({ version: 2, issuer: "alpha", features: [] }, A.owner),
  );
  await assert.rejects(
    ballot(peers, plan.steps[0], { ...limits, maxRetention: 0 }, context),
  );
  await assert.rejects(ballot(peers, plan.steps[0], limits, {}));
  let running = 0,
    peak = 0,
    done = 0,
    reviewed = 0;
  const run = async (step) => {
    peak = Math.max(peak, ++running);
    const selected = await ballot(peers, step, limits, context);
    const { p, o } = selected;
    assert.equal(p.name, "alpha");
    const grant = await authorize(
      selected,
      step,
      context,
      ({ grant }) => Object.keys(grant.context).join() === "region",
      ({ grant }) => {
        assert.equal(done, 2);
        assert.equal(grant.input.text, plan.steps[0].input.query);
        reviewed++;
        return true;
      },
    );
    if (step.effect === "write") {
      await assert.rejects(authorize(selected, step, context, yes, no));
      await exchange(
        p,
        seal({ ...grant.body, approved: false }, p.privateKey),
        403,
      );
    }
    db.reserve({
      ...selected,
      grant,
      owner: "account",
      thread: "conversation",
    });
    const env = await exchange(p, grant);
    const binding = {
      p,
      o,
      grant,
      owner: "account",
      thread: "conversation",
      db,
      validOutput: (skill, out) =>
        skill === skills[0]
          ? out.text === step.input.query
          : out.saved === step.input.text,
    };
    if (step.id === "save") assert.equal(env, null);
    const output = await collect(
      binding,
      step.id === "second" ? undefined : env,
    );
    running--;
    done++;
    return output;
  };
  const out = await workflow(plan, run);
  const { DatabaseSync } = await import("node:sqlite");
  const loser = new DatabaseSync(B.config.file, { readOnly: true });
  assert.equal(loser.prepare("SELECT COUNT(*) AS n FROM results").get().n, 0);
  assert(loser.prepare("SELECT COUNT(*) AS n FROM offers").get().n >= 3);
  loser.close();
  assert.equal(peak, 2);
  assert.equal(done, 3);
  assert.equal(reviewed, 1);
  assert.equal(out[0].output, undefined);
  assert.equal(out[2].output.saved, plan.steps[0].input.query);
  console.log(
    "PASS two providers, policy, parallel reads, selective transfer, approval and signed results",
  );
  const invalid = structuredClone(plan);
  invalid.steps[0].after = ["save"];
  await assert.rejects(workflow(invalid, () => assert.fail()));
  let called = [];
  const denied = await workflow(plan, (s) => {
    called.push(s.id);
    if (s.id === "first") throw Error();
    return {};
  });
  assert.equal(denied[2].status, "rejected");
  assert(!called.includes("save"));
  const step = plan.steps[0],
    selected = await ballot(peers, step, limits, context);
  const { p, o } = selected;
  await assert.rejects(authorize(selected, step, context, no, yes));
  const grant = await authorize(selected, step, context, yes, no);
  db.reserve({ ...selected, grant, owner: "account", thread: "conversation" });
  const g = grant.body;
  const other = A.other;
  await exchange(
    other,
    seal({ ...g, from: other.home }, other.privateKey),
    404,
  );
  await exchange(p, seal({ ...g, terms: "0".repeat(64) }, p.privateKey), 403);
  await exchange(p, seal({ ...g, context }, p.privateKey), 403);
  await exchange(p, seal({ ...g, expires: 1 }, p.privateKey), 410);
  await exchange(p, { ...grant, body: { ...g, revision: 2 } }, 403);
  const env = await exchange(p, grant);
  const r = receipt(p, o, g, env);
  assert.throws(() =>
    receipt(p, o, g, { ...env, body: { ...r, output: { text: "modified" } } }),
  );
  await exchange(p, seal({ ...g, id: randomUUID() }, p.privateKey), 409);
  await exchange(p, seal({ ...g, revision: 2 }, p.privateKey), 409);
  assert.deepEqual(await exchange(p, grant), env);
  const fetchRef = { op: "fetch", from: p.home, to: p.name, grant: g.id };
  await exchange(
    other,
    seal({ ...fetchRef, from: other.home }, other.privateKey),
    404,
  );
  const ack = {
    op: "ack",
    from: p.home,
    to: p.name,
    grant: g.id,
    receipt: r.id,
    digest: hash(r),
  };
  await exchange(
    p,
    seal({ ...ack, digest: "0".repeat(64) }, p.privateKey),
    409,
  );
  assert.equal(db.store("account", "conversation", env), 1);
  db.close();
  db = inbox(join(dir, "inbox"));
  const stopped = once(A.proc, "exit");
  A.proc.kill();
  await stopped;
  await start(A);
  assert.equal(db.store("account", "conversation", env), 0);
  assert.throws(() => db.store("account", "wrong", env));
  assert.throws(() => db.restore(p, g.id, "account", "other"));
  assert.deepEqual(await exchange(p, seal(fetchRef, p.privateKey)), env);
  const restored = db.restore(p, g.id, "account", "conversation");
  const result = await collect({ ...restored, validOutput: yes });
  assert.equal(result.text, step.input.query);
  await exchange(p, seal(ack, p.privateKey), 204);
  assert.deepEqual(await collect({ ...restored, validOutput: yes }), result);
  await exchange(p, seal(fetchRef, p.privateKey), 410);
  await exchange(p, grant, 410);
  console.log(
    "PASS restart, lost acknowledgment, duplicate grant, wrong thread, tampering, expiry and account isolation",
  );
} finally {
  for (const child of children) child.kill();
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
