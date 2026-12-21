// Isolated signed reads. No untrusted MCP process shares the signing environment.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { SignedRouter, packData, unpackData } from "./signed.js";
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
  return {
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
      exact(args, fields);
      for (const key of fields)
        check(inputs[key].some((v) => isDeepStrictEqual(v, args[key])));
      const input = format === "packed" ? packData(args, attachments) : args;
      const store = new SignedStore(":memory:");
      try {
        const r = await router.delegate(skill, input, {
          effect: "read",
          policy: limits,
          context,
          allow: () => current(),
          journal: store.scope(home, skill).journal,
          validate: (out) => {
            const data = unpack(out);
            exact(data, outputs);
            const text = JSON.stringify(data);
            return (
              current() && !text.includes(token) && !text.includes(privateKey)
            );
          },
        });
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
      } finally {
        store.close();
      }
    },
  };
}
