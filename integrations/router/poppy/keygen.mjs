import { generateKeyPairSync, createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync(".private", { recursive: true, mode: 0o700 });
const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
});
const { crv, kty, x, y } = publicKey.export({ format: "jwk" });
const kid = createHash("sha256")
  .update(JSON.stringify({ crv, kty, x, y }))
  .digest("base64url");
writeFileSync(
  ".private/poppy.pem",
  privateKey.export({ format: "pem", type: "pkcs8" }),
  { mode: 0o600, flag: "wx" },
);
writeFileSync(".private/public.json", JSON.stringify({ crv, kty, x, y, kid }), {
  flag: "wx",
});
