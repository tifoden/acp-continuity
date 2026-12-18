import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  constants,
} from "node:crypto";
export const nonce = () => randomBytes(32).toString("base64url");
export const hash = (value) =>
  createHash("sha256").update(value).digest("base64url");
const now = () => Math.floor(Date.now() / 1000);
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
function thumb({ crv, kty, x, y }) {
  if (
    crv !== "P-256" ||
    kty !== "EC" ||
    ![x, y].every((s) => typeof s === "string" && /^[\w-]{43}$/.test(s))
  )
    throw Error("Invalid public key");
  return hash(JSON.stringify({ crv, kty, x, y }));
}
function jwt(key, header, payload) {
  const input =
    encode({ alg: key.signBlind ? "PS384" : "ES256", ...header }) +
    "." +
    encode(payload);
  if (key.signBlind) return key.signBlind(input);
  return (
    input +
    "." +
    sign("sha256", Buffer.from(input), {
      key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url")
  );
}
function target(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.username || u.password)
    throw Error("HTTPS required");
  return u.origin + u.pathname;
}
export function signer(key, iss, aud, sub = nonce()) {
  target(iss);
  target(aud);
  const kid = key.signBlind
    ? key.kid
    : thumb(createPublicKey(key).export({ format: "jwk" }));
  let sid = nonce(),
    delegated,
    delegation,
    until = 0;
  return {
    get sessionId() {
      return sid;
    },
    reset() {
      sid = nonce();
      until = 0;
    },
    assertion() {
      const iat = now();
      return jwt(
        key,
        { typ: "JWT", kid },
        { iss, sub: iss, aud, iat, exp: iat + 120, jti: nonce() },
      );
    },
    proof(htm, url, token) {
      const iat = now();
      if (iat >= until - 60) {
        delegated = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
        until = iat + 3600;
        delegation = jwt(
          key,
          { typ: "poppy-delegation+jwt", kid },
          {
            iss,
            cnf: { jwk: delegated.publicKey.export({ format: "jwk" }) },
            iat,
            exp: until,
            jti: nonce(),
          },
        );
      }
      const signingKey = delegated;
      const issue = (proof) =>
        jwt(
          signingKey.privateKey,
          {
            typ: "poppy-session+jwt",
            kid: thumb(signingKey.publicKey.export({ format: "jwk" })),
            poppy_dlg: proof,
          },
          {
            iss,
            aud,
            sub,
            sid,
            htm,
            htu: target(url),
            iat,
            jti: nonce(),
            ...(token && { ath: hash(token) }),
          },
        );
      return key.signBlind ? delegation.then(issue) : issue(delegation);
    },
  };
}
function requireValid(value) {
  if (!value) throw Error("invalid_session");
}
function unpack(value) {
  requireValid(
    typeof value === "string" &&
      value.length <= 16384 &&
      /^[\w-]+\.[\w-]+\.[\w-]+$/.test(value),
  );
  const [a, b, c] = value.split(".");
  const parse = (s) => JSON.parse(Buffer.from(s, "base64url"));
  const header = parse(a);
  requireValid(!header.crit && header.b64 === undefined);
  return {
    header,
    claims: parse(b),
    check(jwk, root = false) {
      const rsa = root && header.alg === "PS384" && jwk.kty === "RSA";
      requireValid(rsa || (header.alg === "ES256" && thumb(jwk)));
      const key = createPublicKey({ key: jwk, format: "jwk" });
      requireValid(
        verify(
          rsa ? "sha384" : "sha256",
          Buffer.from(a + "." + b),
          rsa
            ? { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 }
            : { key, dsaEncoding: "ieee-p1363" },
          Buffer.from(c, "base64url"),
        ),
      );
    },
  };
}
// The caller pins the client's JWKS and validates bearer tokens separately.
export function verifier({ clientId, issuer, keys }) {
  const seen = new Map(),
    ended = new Set();
  return {
    end(sid) {
      ended.add(sid);
    },
    verify(value, { method, url, token, tokenClient }) {
      let c;
      try {
        const s = unpack(value),
          d = unpack(s.header.poppy_dlg),
          t = now();
        const root = keys.find((k) => k.kid === d.header.kid);
        requireValid(
          root &&
            root.kid &&
            (!root.alg || root.alg === d.header.alg) &&
            (!root.use || root.use === "sig"),
        );
        d.check(root, true);
        const p = d.claims,
          jwk = p.cnf.jwk;
        requireValid(
          d.header.typ === "poppy-delegation+jwt" &&
            p.iss === clientId &&
            p.jti &&
            Number.isSafeInteger(p.iat) &&
            Number.isSafeInteger(p.exp) &&
            p.iat <= t &&
            p.exp > t &&
            p.exp - p.iat <= 86400 &&
            !("d" in jwk),
        );
        requireValid(
          s.header.typ === "poppy-session+jwt" && s.header.kid === thumb(jwk),
        );
        s.check(jwk);
        c = s.claims;
        requireValid(
          c.iss === clientId &&
            c.aud === issuer &&
            c.htm === method &&
            c.htu === target(url) &&
            Number.isSafeInteger(c.iat) &&
            Math.abs(c.iat - t) <= 60,
        );
        requireValid(
          [c.sid, c.sub, c.jti].every(
            (v) => typeof v === "string" && v.length > 0 && v.length <= 256,
          ) && /^[\w-]+$/.test(c.sid),
        );
        requireValid(
          token
            ? tokenClient === clientId && c.ath === hash(token)
            : !("ath" in c),
        );
        for (const [id, expiry] of seen) if (expiry < t) seen.delete(id);
        requireValid(!seen.has(c.jti));
        seen.set(c.jti, c.iat + 60);
      } catch {
        throw Error("invalid_session");
      }
      if (ended.has(c.sid)) throw Error("session_ended");
      return c;
    },
  };
}
