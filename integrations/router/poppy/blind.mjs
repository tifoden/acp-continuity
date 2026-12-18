import { RSABSSA } from "@cloudflare/blindrsa-ts";
import { hash } from "./session.mjs";

const suite = RSABSSA.SHA384.PSS.Deterministic();
// Use a distinct key for this protocol. The caller authenticates and rate
// limits devices before allowing one opaque request to reach the signer.
export async function blindRoot(publicKey, authorizeAndSign) {
  if (
    publicKey.type !== "public" ||
    publicKey.algorithm.name !== "RSA-PSS" ||
    publicKey.algorithm.hash.name !== "SHA-384" ||
    publicKey.algorithm.modulusLength < 2048
  )
    throw Error("Invalid blind key");
  const { e, kty, n } = await crypto.subtle.exportKey("jwk", publicKey);
  const kid = hash(JSON.stringify({ e, kty, n }));
  return {
    kid,
    jwk: { e, kty, n, kid, alg: "PS384", use: "sig" },
    async signBlind(input) {
      const msg = new TextEncoder().encode(input);
      const { blindedMsg, inv } = await suite.blind(publicKey, msg);
      const signature = await authorizeAndSign(blindedMsg);
      const result = await suite.finalize(publicKey, msg, signature, inv);
      return input + "." + Buffer.from(result).toString("base64url");
    },
  };
}
export function blindService(privateKey, consumePermit) {
  return async (bytes) => {
    if ((await consumePermit()) !== true) throw Error("Signature denied");
    return suite.blindSign(privateKey, bytes);
  };
}
