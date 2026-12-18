import { RSABSSA } from "@cloudflare/blindrsa-ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { blindRoot } from "./blind.mjs";
mkdirSync(".private", { recursive: true, mode: 0o700 });
const { publicKey, privateKey } = await RSABSSA.SHA384.generateKey({
  modulusLength: 3072,
  publicExponent: new Uint8Array([1, 0, 1]),
});
const { jwk } = await blindRoot(publicKey);
const write = (file, data) =>
  writeFileSync(".private/" + file, JSON.stringify(data), {
    flag: "wx",
    mode: 0o600,
  });
write("blind.key", await crypto.subtle.exportKey("jwk", privateKey));
write("blind.public", jwk);
