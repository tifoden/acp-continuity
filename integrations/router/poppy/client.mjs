import { hash, nonce, signer } from "./session.mjs";
import { poppyBinding } from "../poppy.mjs";
import { thread } from "./conversation.mjs";
import { join } from "./browser.mjs";

function https(value, origins) {
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.hash ||
    !origins.includes(u.origin)
  )
    throw Error("Untrusted destination");
  return u.href;
}
async function checked(url, options = {}) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(45000),
    ...options,
    redirect: "error",
  });
  if (!r.ok) {
    const code = (await r.json().catch(() => null))?.error;
    const error = /^[a-z_]{1,48}$/.test(code ?? "") ? code : "request_failed";
    throw Object.assign(Error(error + " (" + r.status + ")"), {
      code: error,
      status: r.status,
      retryAfter: r.headers.get("retry-after"),
    });
  }
  return r;
}
export async function discover(origin, origins = [origin]) {
  https(origin, origins);
  if (new URL(origin).origin !== origin) throw Error("Expected company origin");
  let doc = await (await checked(origin + "/.well-known/poppy.json")).json();
  const compatible = (v) => /^1\.(0|[1-9][0-9]*)$/.test(v);
  const candidates = Object.keys(doc.supported_versions ?? {}).filter(
    compatible,
  );
  if (compatible(doc.protocol_version)) candidates.push(doc.protocol_version);
  const version = candidates.sort(
    (a, b) => Number(b.slice(2)) - Number(a.slice(2)),
  )[0];
  if (version && version !== doc.protocol_version) {
    const alternate = await (
      await checked(https(doc.supported_versions[version], [origin]))
    ).json();
    if (
      alternate.protocol_version !== version ||
      doc.organization?.domain !== alternate.organization?.domain ||
      doc.auth?.issuer !== alternate.auth?.issuer
    )
      throw Error("Invalid alternate");
    doc = alternate;
  }
  if (
    !compatible(doc.protocol_version) ||
    doc.organization?.domain !== new URL(origin).hostname
  )
    throw Error("Unsupported company");
  const issuer = doc.auth?.issuer ?? origin;
  https(issuer, origins);
  let oauth;
  if (doc.auth?.issuer) {
    const u = new URL(issuer);
    oauth = await (
      await checked(
        u.origin +
          "/.well-known/oauth-authorization-server" +
          (u.pathname === "/" ? "" : u.pathname),
      )
    ).json();
    if (oauth.issuer !== issuer) throw Error("Issuer mismatch");
  }
  return { doc, issuer, oauth };
}
// Only trusted host code supplies origins, account IDs, and exact API URLs.
export async function connect({
  origin,
  origins = [origin],
  clientId,
  key,
  userId,
  apis = [],
  extensions = [],
}) {
  origins = [...origins];
  const { doc, issuer, oauth } = await discover(origin, origins);
  const session = signer(key, clientId, issuer, userId);
  const allowed = new Set(apis.map((url) => https(url, origins)));
  const endpoint = doc.agent?.protocols?.find(
    (p) => p.type === "poppy",
  )?.endpoint;
  const browser = doc.web?.browser_session_endpoint;
  if (browser) https(browser, [origin]);
  if (endpoint) https(endpoint, origins);
  const versions = { "browser-control": "1", operations: "3" };
  const enabled = Object.keys(versions).filter(
    (name) =>
      extensions.includes(name) &&
      doc.extensions?.[name]?.some((e) => e.version === versions[name]),
  );
  let auth,
    epoch = 0;
  async function request(
    url,
    {
      body,
      headers = {},
      signal,
      anonymous = false,
      method = body ? "POST" : "GET",
    } = {},
    retry = true,
  ) {
    url = https(url, origins);
    const token = anonymous ? undefined : auth?.access_token;
    const h = {
      "Poppy-Version": "1.0",
      "Poppy-Session": session.proof(method, url, token),
      ...headers,
    };
    if (token) h.Authorization = "Bearer " + token;
    if (enabled.length)
      h["Poppy-Extensions"] = enabled
        .map((name) => '"' + name + '";v="' + versions[name] + '"')
        .join(", ");
    if (body) h["Content-Type"] = "application/json";
    try {
      return await checked(url, {
        method,
        headers: h,
        ...(signal && { signal }),
        body:
          typeof body === "string"
            ? body
            : body
              ? JSON.stringify(body)
              : undefined,
      });
    } catch (e) {
      if (!retry || e.code !== "session_ended" || e.status !== 400) throw e;
      session.reset();
      epoch++;
      return request(url, { body, headers, signal, anonymous, method }, false);
    }
  }
  async function postForm(endpoint, fields) {
    const url = https(endpoint, origins);
    return checked(url, {
      method: "POST",
      body: new URLSearchParams({
        ...fields,
        client_id: clientId,
        client_assertion_type:
          "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: session.assertion(),
      }),
    });
  }
  async function grant(fields, revoke = false, fallbackScope) {
    const res = await postForm(
      revoke ? oauth.revocation_endpoint : oauth.token_endpoint,
      fields,
    );
    if (revoke) {
      auth = undefined;
      epoch++;
      return;
    }
    const result = await res.json();
    if (result.token_type?.toLowerCase() !== "bearer" || !result.access_token)
      throw Error("Unsupported token");
    if (!fields.refresh_token) epoch++;
    auth = {
      ...result,
      refresh_token: result.refresh_token ?? fields.refresh_token,
      scope: result.scope ?? fallbackScope ?? auth?.scope,
    };
    return auth.scope;
  }
  return {
    get capabilities() {
      return {
        conversation: !!endpoint,
        browser: !!browser,
        extensions: [...enabled],
        apis: structuredClone(doc.apis ?? []),
      };
    },
    signIn(redirect, scope, { fullWebsiteAccess = false } = {}) {
      if (
        scope.split(" ").includes("poppy:browser-sign-in") &&
        (!browser || (doc.web.unscoped && !fullWebsiteAccess))
      )
        throw Error("Website approval required");
      if (!oauth || oauth.require_pushed_authorization_requests || auth)
        throw Error("Direct sign-in unavailable");
      const url = new URL(https(oauth.authorization_endpoint, origins));
      const state = nonce(),
        verifier = nonce();
      const cb = new URL(https(redirect, [new URL(clientId).origin]));
      if (cb.search) throw Error("Unexpected callback query");
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirect,
        scope,
        state,
        prompt: "consent",
        code_challenge: hash(verifier),
        code_challenge_method: "S256",
      });
      let used = false;
      return {
        url: url.href,
        finish(callback) {
          const u = new URL(callback),
            q = u.searchParams;
          if (
            auth ||
            used ||
            u.hash ||
            u.origin !== cb.origin ||
            u.pathname !== cb.pathname ||
            u.username ||
            u.password ||
            q.has("error") ||
            ["state", "iss", "code"].some((k) => q.getAll(k).length !== 1) ||
            q.get("state") !== state ||
            q.get("iss") !== issuer ||
            !q.get("code")
          )
            throw Error("Invalid callback");
          used = true;
          return grant(
            {
              grant_type: "authorization_code",
              redirect_uri: redirect,
              code: q.get("code"),
              code_verifier: verifier,
            },
            false,
            scope,
          );
        },
      };
    },
    async device(scope, { fullWebsiteAccess = false } = {}) {
      if (!oauth?.device_authorization_endpoint || auth)
        throw Error("Device sign-in unavailable");
      if (
        scope.split(" ").includes("poppy:browser-sign-in") &&
        (!browser || (doc.web.unscoped && !fullWebsiteAccess))
      )
        throw Error("Website approval required");
      const challenge = await (
        await postForm(oauth.device_authorization_endpoint, { scope })
      ).json();
      const verification = https(challenge.verification_uri, [
        origin,
        new URL(issuer).origin,
      ]);
      if (
        !challenge.user_code ||
        !challenge.device_code ||
        !Number.isSafeInteger(challenge.expires_in) ||
        challenge.expires_in <= 0
      )
        throw Error("Invalid device grant");
      const expires = Date.now() + challenge.expires_in * 1000;
      let interval =
        Number.isSafeInteger(challenge.interval) && challenge.interval > 0
          ? challenge.interval
          : 5;
      let next = Date.now() + interval * 1000,
        done = false;
      return {
        verification,
        code: challenge.user_code,
        company: doc.organization.name,
        domain: doc.organization.domain,
        get retryAt() {
          return next;
        },
        async poll() {
          if (auth || done || Date.now() >= expires)
            throw Error("Device grant ended");
          if (Date.now() < next) throw Error("Poll too soon");
          done = true;
          try {
            await grant(
              {
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                device_code: challenge.device_code,
              },
              false,
              scope,
            );
            return true;
          } catch (error) {
            if (!["slow_down", "authorization_pending"].includes(error.code))
              throw error;
            if (error.code === "slow_down") interval += 5;
            next = Date.now() + interval * 1000;
            done = false;
            return false;
          }
        },
      };
    },
    refresh() {
      if (!auth?.refresh_token) throw Error("Sign-in required");
      return grant({
        grant_type: "refresh_token",
        refresh_token: auth.refresh_token,
      });
    },
    revoke() {
      if (auth)
        return grant(
          {
            token: auth.refresh_token ?? auth.access_token,
            token_type_hint: auth.refresh_token
              ? "refresh_token"
              : "access_token",
          },
          true,
        );
    },
    api(url) {
      if (!allowed.has(https(url, origins))) throw Error("Undeclared API");
      return request(url, {});
    },
    // Capture the original immutable wire bytes and account generation in the host.
    operation({ binding, load, operationId, url, method, body, receipt }) {
      if (
        !enabled.includes("operations") ||
        !allowed.has(https(url, origins)) ||
        !["POST", "PATCH", "PUT", "DELETE"].includes(method) ||
        typeof body !== "string" ||
        !body
      )
        throw Error("Unsupported operation");
      JSON.parse(body);
      const version = epoch;
      return poppyBinding({
        binding,
        load: async (id) => {
          if (version !== epoch || id !== operationId)
            throw Error("Operation changed");
          return load(id);
        },
        dispatch: async (id, headers) => {
          if (version !== epoch || id !== operationId)
            throw Error("Operation changed");
          return receipt(await request(url, { method, body, headers }, false));
        },
      });
    },
    conversation() {
      if (!endpoint) throw Error("No conversation endpoint");
      return thread(endpoint, request);
    },
    join(engine, { signedIn = false } = {}) {
      if (
        !browser ||
        (signedIn && !auth?.scope?.split(" ").includes("poppy:browser-sign-in"))
      )
        throw Error("Browser unavailable");
      const version = epoch;
      return join(
        engine,
        browser,
        enabled.includes("browser-control"),
        (code) =>
          request(browser + "/authorize", {
            body: { code },
            anonymous: !signedIn,
          }),
        () => version === epoch,
      );
    },
  };
}
