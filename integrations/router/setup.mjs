// Operator-only helper. Nothing is sent over the network or printed to stdout.
import { randomBytes, createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const root = new URL(".private/", import.meta.url);
mkdirSync(root, { mode: 0o700 }); // Refuse to replace an existing pairing.
const random = (bytes) => randomBytes(bytes).toString("hex");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const write = (name, value) =>
  writeFileSync(new URL(name, root), value, { flag: "wx", mode: 0o600 });
const home = random(32);
const receiver = random(32);
const watch = random(16);
write("home.txt", "Bearer " + home);
write("receiver.txt", receiver);
write("watch.txt", "/watch/" + watch);
write(
  "bindings.json",
  JSON.stringify({
    HOME_HASH: digest(home),
    MUSE_HASH: digest(receiver),
    MUSE_WATCH: watch,
  }),
);
console.log(
  "Pairing created in .private/. Store the two credentials separately. Keep these files out of source control.",
);
