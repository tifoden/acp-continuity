// Read-only fixture for an operator-controlled extension provider.
import { createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  authorize,
  ballot,
  check,
  collect,
  exchange,
  inbox,
  receipt,
  seal,
} from "./home.mjs";
const { origin, name, home, token, privatePem, publicPem } = JSON.parse(
  readFileSync(0),
);
const privateKey = createPrivateKey(privatePem),
  publicKey = createPublicKey(publicPem);
check(
  privateKey.asymmetricKeyType === "ed25519" &&
    publicKey.asymmetricKeyType === "ed25519",
);
const p = {
  origin,
  name,
  home,
  token,
  privateKey,
  publicKey,
  allowed: ["region"],
};
const step = {
  skill: "org.example.lookup.v1",
  effect: "read",
  input: { query: "public example" },
};
const context = { region: "EU" };
const selected = await ballot(
  [p],
  step,
  { maxPrice: 0, maxEta: 5000, maxRetention: 60 },
  context,
);
check(selected.o.retention > 0 && selected.o.keys.join() === "region");
const grant = await authorize(
  selected,
  step,
  context,
  () => true,
  () => false,
);
const env = await exchange(p, grant);
const original = receipt(p, selected.o, grant.body, env);
const db = inbox(":memory:");
try {
  check(original.output.text === step.input.query);

  const result = await collect({
    p,
    o: selected.o,
    grant,
    owner: home,
    thread: "probe",
    db,
    validOutput: (skill, out) => out.text === step.input.query,
  });
  check(result.text === step.input.query);
  await exchange(
    p,
    seal(
      { op: "fetch", from: home, to: name, grant: grant.body.id },
      privateKey,
    ),
    410,
  );
  console.log(
    "PASS fresh read offer, signed grant, verified receipt, recovery and acknowledgment",
  );
} finally {
  db.close();
}
