import { generateKeyPairSync, sign } from "node:crypto";
import { nonce, hash } from "./session.mjs";
const encoded = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
export function dpopKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const { crv, kty, x, y } = publicKey.export({ format: "jwk" });
  const jwk = { crv, kty, x, y };
  const nonces = new Map();
  const partition = (url, resource) =>
    (resource ? "rs:" : "as:") + new URL(url).origin;
  return {
    thumbprint: hash(JSON.stringify(jwk)),
    learn(url, resource, value) {
      if (value && value.length <= 1024)
        nonces.set(partition(url, resource), value);
    },
    proof(method, url, token) {
      const u = new URL(url);
      if (u.protocol !== "https:" || u.username || u.password)
        throw Error("Invalid proof target");
      const challenge = nonces.get(partition(url, !!token));
      const input =
        encoded({ alg: "ES256", typ: "dpop+jwt", jwk }) +
        "." +
        encoded({
          htm: method,
          htu: u.origin + u.pathname,
          jti: nonce(),
          iat: Math.floor(Date.now() / 1000),
          ...(challenge && { nonce: challenge }),
          ...(token && { ath: hash(token) }),
        });
      return (
        input +
        "." +
        sign("sha256", Buffer.from(input), {
          key: privateKey,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url")
      );
    },
  };
}
