// Isolated signed reads. No untrusted MCP process shares the signing environment.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { SignedRouter, packData, unpackData } from "./signed.js";
import { privateFile } from "./history.mjs";
import { policy, disclose, keyFor } from "./policy.mjs";
import { SignedStore } from "./journal.js";
import { check, object, keyList, exact } from "./wire.js";

const name = "acp_signed_read";
function credential(key) {
  check(
    typeof key === "string" &&
      /^[A-Z_][A-Z0-9_]*$/.test(key) &&
      Object.hasOwn(process.env, key) &&
      process.env[key],
  );
  return process.env[key];
}
export function verified(file) {
  const raw = readFileSync(file, "utf8");
  const current = () => readFileSync(file, "utf8") === raw;
  const c = JSON.parse(raw);
  const disk = c.persist === true;
  if (Object.hasOwn(c, "persist")) check(typeof c.persist === "boolean");
  delete c.persist;
  const restrictions = c.policy === undefined ? {} : policy(c.policy);
  check(
    Object.keys(restrictions).every((k) =>
      [
        "disclosure",
        "blockIdentifiers",
        "blockContactInfo",
        "denyTerms",
        "approvedQueries",
      ].includes(k),
    ),
  );
  delete c.policy;
  exact(c, [
    "origin",
    "issuer",
    "home",
    "publicKey",
    "tokenEnv",
    "keyEnv",
    "skill",
    "context",
    "limits",
    "inputs",
    "outputs",
    "format",
    "attachments",
    "loopback",
  ]);
  const {
    origin,
    issuer,
    home,
    publicKey,
    skill,
    inputs,
    outputs,
    context,
    limits,
    format,
    attachments,
  } = c;
  check(
    typeof c.loopback === "boolean" &&
      typeof publicKey === "string" &&
      /^[\w-]{43}$/.test(publicKey),
  );
  check(
    object(inputs) &&
      object(context) &&
      Array.isArray(attachments) &&
      ["flat", "packed"].includes(format),
  );
  const fields = Object.keys(inputs);
  keyList(fields);
  keyList(outputs);
  keyList(Object.keys(context));
  check(
    fields.length &&
      outputs.length &&
      !fields.includes("acpData") &&
      !outputs.includes("acpData"),
  );
  exact(limits, ["maxPrice", "maxRetention", "minRecovery", "maxEta"]);
  check(
    Object.values(limits).every((n) => Number.isSafeInteger(n) && n >= 0) &&
      limits.minRecovery <= limits.maxRetention,
  );
  check(Object.values(context).every((v) => typeof v === "string"));
  for (const values of Object.values(inputs)) {
    check(Array.isArray(values) && values.length > 0 && values.length <= 128);
    for (const v of values) check(format === "packed" || typeof v === "string");
  }
  if (format === "packed") packData({}, attachments);
  else check(!attachments.length);
  const token = credential(c.tokenEnv),
    privateKey = credential(c.keyEnv);
  check(token !== privateKey);
  const router = new SignedRouter(
    [
      {
        origin,
        issuer,
        home,
        publicKey,
        token,
        privateKey,
        skills: [skill],
        allowed: Object.keys(context),
      },
    ],
    { allowLoopback: c.loopback },
  );
  const schema = {
    type: "object",
    required: fields,
    additionalProperties: false,
    properties: Object.fromEntries(fields.map((k) => [k, { enum: inputs[k] }])),
  };
  const unpack = (x) => {
    if (format === "flat") return x;
    const payload = unpackData(x);
    check(!payload.attachments.length);
    return payload.data;
  };
  const path = disk ? file + ".receipts.sqlite" : ":memory:";
  if (disk) {
    check(limits.minRecovery > 0);
    privateFile(path);
  }
  const scope = (store) => store.scope(home, keyFor(raw));
  function validate(out) {
    const data = unpack(out);
    exact(data, outputs);
    const text = JSON.stringify(data);
    return current() && !text.includes(token) && !text.includes(privateKey);
  }
  function permitted(args) {
    exact(args, fields);
    for (const key of fields)
      check(inputs[key].some((v) => isDeepStrictEqual(v, args[key])));
    if (restrictions.approvedQueries)
      check(
        fields.length === 1 &&
          restrictions.approvedQueries[skill]?.includes(args.query),
      );
    disclose(
      restrictions,
      { provider: issuer, tool: name, skill },
      "signed",
      args,
    );
  }
  function result(r) {
    const data = unpack(r.output);
    return {
      result: {
        content: [{ type: "text", text: JSON.stringify(data) }],
        structuredContent: data,
        _meta: {
          "acp-continuity/verified": {
            issuer: r.provider,
            receipt: r.receipt.body.id,
            grant: r.receipt.body.grant,
            acknowledged: r.acknowledged,
            price: r.price,
            retention: r.retention,
          },
        },
      },
    };
  }
  return {
    async recover(id) {
      check(disk && current());
      const store = new SignedStore(path);
      try {
        const session = scope(store);
        if (!id)
          return { pending: session.pending(), receipts: session.deliveries() };
        const { record, receipt } = session.load(id);
        check(record.key === publicKey && record.origin === origin);
        const g = record.grant.body;
        check(
          g.effect === undefined &&
            g.from === home &&
            g.to === issuer &&
            record.offer.body.effect === "read" &&
            record.offer.body.skill === skill,
        );
        const args = format === "flat" ? g.input : unpackData(g.input).data;
        permitted(args);
        if (format === "packed")
          check(isDeepStrictEqual(packData(args, attachments), g.input));
        for (const [k, v] of Object.entries(g.context))
          check(Object.hasOwn(context, k) && context[k] === v);
        const r = await router.resume(
          record,
          { journal: session.journal, validate },
          receipt,
        );
        return result(r);
      } finally {
        store.close();
      }
    },
    tools: [
      {
        name,
        description: "Signed read for " + skill,
        inputSchema: schema,
        annotations: { readOnlyHint: true },
      },
    ],
    async close() {},
    async call(tool, args) {
      check(current() && tool === name && object(args));
      permitted(args);
      const input = format === "packed" ? packData(args, attachments) : args;
      const store = new SignedStore(path);
      try {
        return result(
          await router.delegate(skill, input, {
            effect: "read",
            policy: limits,
            context,
            allow: () => current(),
            journal: scope(store).journal,
            validate,
          }),
        );
      } finally {
        store.close();
      }
    },
  };
}
