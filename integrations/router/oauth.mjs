const bytes = (s) => new TextEncoder().encode(s);
const b64 = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const cookie = (name, v, age) =>
  "__Host-acp-" +
  name +
  "=" +
  v +
  "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
  age;
const security = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};
const redirect = (location, ...cookies) => {
  const headers = new Headers({ ...security, Location: location });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
};
export async function oauth(req, env) {
  const url = new URL(req.url);
  const {
    OAUTH_ORIGIN: origin,
    OAUTH_CLIENT: id,
    OAUTH_SECRET: secret,
    OAUTH_OWNER: owner,
    OAUTH_SESSION: key,
  } = env;
  if (
    !id ||
    !secret ||
    !/^\d+$/.test(owner ?? "") ||
    !key ||
    key.length < 32 ||
    origin !== url.origin ||
    url.protocol !== "https:"
  )
    throw Error();
  const signing = await crypto.subtle.importKey(
    "raw",
    bytes(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  const sign = async (value) =>
    b64(await crypto.subtle.sign("HMAC", signing, bytes(value)));
  const seal = async (name, value, age) => {
    const payload = [name, owner, id, Date.now() + age * 1000, value].join(".");
    return cookie(name, payload + "." + (await sign(payload)), age);
  };
  async function read(name) {
    const raw = (req.headers.get("Cookie") || "")
      .split(/;\s*/)
      .find((x) => x.startsWith("__Host-acp-" + name + "="))
      ?.split("=")[1];
    if (!raw) return null;
    const parts = raw.split("."),
      mac = parts.pop();
    if (
      parts.length !== 5 ||
      parts[0] !== name ||
      parts[1] !== owner ||
      parts[2] !== id ||
      !(Number(parts[3]) > Date.now()) ||
      !/^[A-Za-z0-9_-]{43}$/.test(mac)
    )
      return null;
    const sig = Uint8Array.from(
      atob(mac.replaceAll("-", "+").replaceAll("_", "/") + "="),
      (c) => c.charCodeAt(0),
    );
    return (await crypto.subtle.verify(
      "HMAC",
      signing,
      sig,
      bytes(parts.join(".")),
    ))
      ? parts[4]
      : null;
  }
  const callback = origin + "/oauth/callback";
  const fail = () =>
    new Response(
      "Sign-in failed. Return to /review and sign in with the paired account.",
      { status: 403, headers: security },
    );
  const same =
    req.headers.get("Origin") === origin &&
    req.headers.get("X-ACP-Review") === "1";
  if (req.method === "POST" && url.pathname === "/oauth/logout" && same)
    return redirect("/review", cookie("session", "", 0));
  if (req.method === "GET" && url.pathname === "/oauth/start") {
    const verifier = random();
    const challenge = b64(
      await crypto.subtle.digest("SHA-256", bytes(verifier)),
    );
    const params = new URLSearchParams({
      client_id: id,
      redirect_uri: callback,
      state: await sign("state:" + verifier),
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    return redirect(
      "https://github.com/login/oauth/authorize?" + params,
      await seal("flow", verifier, 600),
    );
  }
  if (req.method === "GET" && url.pathname === "/oauth/callback") {
    const verifier = await read("flow"),
      code = url.searchParams.get("code");
    if (
      !verifier ||
      !code ||
      url.searchParams.get("state") !== (await sign("state:" + verifier))
    )
      return fail();
    const call = async (uri, init) => {
      const res = await fetch(uri, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw Error();
      return res.json();
    };
    const { access_token } = await call(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          redirect_uri: callback,
          code,
          code_verifier: verifier,
        }),
      },
    );
    if (!access_token) return fail();
    const user = await call("https://api.github.com/user", {
      headers: {
        Authorization: "Bearer " + access_token,
        "User-Agent": "ACP-Access",
        Accept: "application/vnd.github+json",
      },
    });
    if (String(user.id) !== owner) return fail();
    return redirect(
      "/review",
      cookie("flow", "", 0),
      await seal("session", random(), 1800),
    );
  }
  if (url.pathname === "/owner" && !same) return fail();
  return (await read("session")) !== null;
}
