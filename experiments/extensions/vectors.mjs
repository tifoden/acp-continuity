import { createPrivateKey, createPublicKey } from "node:crypto";
import { seal, hash } from "./home.mjs";
import { writeFileSync } from "node:fs";
const id = (n) => "00000000-0000-4000-8000-00000000000" + n;
const keys = Object.fromEntries(
  ["home", "peer"].map((k, i) => [
    k,
    createPrivateKey({
      key: Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        Buffer.alloc(32, i + 1),
      ]),
      format: "der",
      type: "pkcs8",
    }),
  ]),
);
const send = { from: "home", to: "peer" },
  reply = { from: "peer", to: "home" };
const skill = "org.example.lookup.v1",
  effect = "read",
  clock = 1800000000;
const q = {
  ...send,
  op: "quote",
  id: id(1),
  skill,
  effect,
  maxPrice: 20,
  maxRetention: 60,
  maxEta: 100,
};
const o = {
  ...reply,
  op: "offer",
  quote: q.id,
  id: id(2),
  skill,
  effect,
  price: 10,
  retention: 60,
  eta: 50,
  keys: ["region"],
  expires: clock + 90,
};
const g = {
  ...send,
  op: "grant",
  id: id(3),
  step: id(4),
  offer: o.id,
  terms: hash(o),
  input: { query: '서울 "East" 🌐' },
  context: { region: "EU" },
  expires: o.expires,
  revision: 1,
  approved: false,
};
const r = {
  ...reply,
  op: "receipt",
  id: id(5),
  grant: g.id,
  request: hash(g),
  step: g.step,
  revision: 1,
  price: o.price,
  output: { text: g.input.query },
  completed: clock,
};
const f = { ...send, op: "fetch", grant: g.id },
  a = { ...send, op: "ack", receipt: r.id, grant: g.id, digest: hash(r) };
const plan = {
  version: 1,
  steps: [
    {
      id: "first",
      skill,
      effect,
      input: g.input,
      after: [],
      take: [],
      publish: false,
    },
    {
      id: "second",
      skill,
      effect,
      input: { query: "West" },
      after: [],
      take: [],
      publish: true,
    },
    {
      id: "save",
      skill: "org.example.note.v1",
      effect: "write",
      input: {},
      after: ["second"],
      take: [{ source: "first", field: "text", target: "text" }],
      publish: true,
    },
  ],
};
const publicKeys = Object.fromEntries(
  Object.entries(keys).map(([k, v]) => [
    k,
    createPublicKey(v)
      .export({ type: "spki", format: "der" })
      .subarray(-32)
      .toString("hex"),
  ]),
);
writeFileSync(
  "../../spec/extensions/vectors.json",
  JSON.stringify(
    {
      clock,
      publicKeys,
      plan,
      messages: [q, o, g, r, f, a].map((x) => seal(x, keys[x.from])),
    },
    null,
    2,
  ) + "\n",
);
