import { negotiate } from "./ucp.mjs";
import { browserOperation } from "./extensions.mjs";
import { dpopKey } from "./dpop.mjs";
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
const challengeDetails = new WeakMap();
async function checked(
  url,
  options = {},
  proof,
  token,
  retryChallenge = true,
  renew,
) {
  if (proof)
    options.headers = {
      ...options.headers,
      DPoP: proof.proof(options.method || "GET", url, token),
    };

  const r = await fetch(url, {
    signal: AbortSignal.timeout(45000),
    ...options,
    redirect: "error",
  });
  const challenge = r.headers.get("DPoP-Nonce");
  proof?.learn(url, !!token, challenge);
  if (!r.ok) {
    const detail = await r.json().catch(() => null);
    const code = detail?.error;
    if (
      proof &&
      challenge &&
      retryChallenge &&
      [400, 401].includes(r.status) &&
      (code === "use_dpop_nonce" ||
        /error="use_dpop_nonce"/.test(r.headers.get("www-authenticate")))
    ) {
      if (renew) await renew(options);
      return checked(url, options, proof, token, false);
    }
    const error = /^[a-z_]{1,48}$/.test(code ?? "") ? code : "request_failed";
    const failure = Object.assign(Error(error + " (" + r.status + ")"), {
      code: error,
      status: r.status,
      retryAfter: r.headers.get("retry-after"),
    });
    if (code === "code_required" || code === "approval_required")
      challengeDetails.set(failure, detail);
    throw failure;
  }
  return r;
}
export async function discover(
  origin,
  origins = [origin],
  pinnedVersion = "1.0",
) {
  https(origin, origins);
  if (new URL(origin).origin !== origin) throw Error("Expected company origin");
  let doc = await (await checked(origin + "/.well-known/poppy.json")).json();
  if (!["1.0", "0.4"].includes(pinnedVersion)) throw Error("Invalid version");
  const compatible = (v) =>
    pinnedVersion === "0.4" ? v === "0.4" : /^1\.(0|[1-9][0-9]*)$/.test(v);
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
  let authority = doc.auth?.issuer;
  if (doc.auth && !authority) {
    const resource = await (
      await checked(origin + "/.well-known/oauth-protected-resource")
    ).json();
    if (
      resource.resource !== origin ||
      resource.authorization_servers?.length !== 1
    )
      throw Error("Ambiguous issuer");
    authority = resource.authorization_servers[0];
  }
  const issuer = authority ?? origin;
  https(issuer, origins);
  let oauth;
  if (authority) {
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
  platform,
  sandboxOrder = false,
  sandboxWrites = [],
  proposals = [],
  staging = [],
  extensions = [],
  dpop = false,
  pinnedVersion = "1.0",
}) {
  origins = [...origins];
  const { doc, issuer, oauth } = await discover(origin, origins, pinnedVersion);
  if (dpop && !oauth?.dpop_signing_alg_values_supported?.includes("ES256"))
    throw Error("DPoP unavailable");
  const proof = dpop ? dpopKey() : null;
  const session = signer(key, clientId, issuer, userId);
  const allowed = new Set(apis.map((url) => https(url, origins)));
  const writeURLs = new Map(
    sandboxWrites.map(({ url, scope }) => {
      if (!scope || /\s/.test(scope) || new URL(url).origin !== origin)
        throw Error("Invalid sandbox grant");
      return [https(url, origins), scope];
    }),
  );
  const canWrite = (url, scope) =>
    writeURLs.has(url) &&
    writeURLs.get(url) === scope &&
    !!auth?.scope?.split(" ").includes(scope);
  const stageURLs = new Set(staging.map((url) => https(url, origins)));
  const proposalURLs = new Set(proposals.map((url) => https(url, origins)));
  const endpoint = doc.agent?.protocols?.find(
    (p) => p.type === "poppy",
  )?.endpoint;
  const browser = doc.web?.browser_session_endpoint;
  if (browser) https(browser, [origin]);
  if (endpoint) https(endpoint, origins);
  const versions = {
    "browser-control": "1",
    operations: "3",
    ...(platform && { ucp: "1" }),
    links: "1",
    disclosures: "1",
  };
  const enabled = Object.keys(versions).filter(
    (name) =>
      extensions.includes(name) &&
      doc.extensions?.[name]?.some((e) => e.version === versions[name]),
  );
  const profile = enabled.includes("ucp")
    ? await negotiate(origin, platform, origins)
    : undefined;
  const operationEndpoint =
    enabled.includes("operations") &&
    doc.extensions.operations.find((e) => e.version === "3")?.endpoint;
  if (operationEndpoint) https(operationEndpoint, origins);
  let auth,
    epoch = 0;
  async function request(
    url,
    {
      body,
      headers = {},
      signal,
      anonymous = false,
      resourceToken,
      method = body ? "POST" : "GET",
    } = {},
    retry = true,
  ) {
    url = https(url, origins);
    const token = anonymous ? undefined : (resourceToken ?? auth?.access_token);
    const h = {
      "Poppy-Version": pinnedVersion,
      "Poppy-Session": await session.proof(method, url, token),
      ...headers,
    };
    if (token) h.Authorization = (proof ? "DPoP " : "Bearer ") + token;
    if (enabled.length)
      h["Poppy-Extensions"] = enabled
        .map((name) => '"' + name + '";v="' + versions[name] + '"')
        .join(", ");
    if (body) h["Content-Type"] = "application/json";
    try {
      return await checked(
        url,
        {
          method,
          headers: h,
          ...(signal && { signal }),
          body:
            typeof body === "string"
              ? body
              : body
                ? JSON.stringify(body)
                : undefined,
        },
        token ? proof : null,
        token,
        true,
        async (options) => {
          options.headers["Poppy-Session"] = await session.proof(
            method,
            url,
            token,
          );
        },
      );
    } catch (e) {
      if (!retry || e.code !== "session_ended" || e.status !== 400) throw e;
      session.reset();
      epoch++;
      return request(
        url,
        { body, headers, signal, anonymous, method, resourceToken },
        false,
      );
    }
  }
  async function postForm(endpoint, fields) {
    const url = https(endpoint, origins);
    return checked(
      url,
      {
        method: "POST",
        body: new URLSearchParams({
          ...fields,
          client_id: clientId,
          client_assertion_type:
            "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: await session.assertion(),
        }),
      },
      [
        oauth.token_endpoint,
        oauth.pushed_authorization_request_endpoint,
      ].includes(url)
        ? proof
        : null,
      undefined,
      true,
      async (options) =>
        options.body.set("client_assertion", await session.assertion()),
    );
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
    if (
      result.token_type?.toLowerCase() !== (proof ? "dpop" : "bearer") ||
      !result.access_token
    )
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
        profile: structuredClone(profile),
        conversation: !!endpoint,
        browser: !!browser,
        extensions: [...enabled],
        apis: structuredClone(doc.apis ?? []),
      };
    },
    signIn(
      redirect,
      scope,
      { fullWebsiteAccess = false, pushed = false } = {},
    ) {
      if (
        scope.split(" ").includes("poppy:browser-sign-in") &&
        (!browser || (doc.web.unscoped && !fullWebsiteAccess))
      )
        throw Error("Website approval required");
      if (
        !oauth ||
        (oauth.require_pushed_authorization_requests && !pushed) ||
        auth
      )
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
        ...(proof && { dpop_jkt: proof.thumbprint }),
      });
      let used = false;
      const flow = {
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
      if (!pushed) return flow;
      return postForm(
        oauth.pushed_authorization_request_endpoint,
        Object.fromEntries(url.searchParams),
      ).then(async (response) => {
        const data = await response.json();
        if (!data.request_uri || !(data.expires_in > 0))
          throw Error("Invalid pushed authorization");
        url.search = new URLSearchParams({
          client_id: clientId,
          request_uri: data.request_uri,
        });
        return { ...flow, url: url.href };
      });
    },
    async mediated(scope, credentials) {
      const grant_type =
        "https://personalagentprotocol.org/grant/mediated-sign-in";
      const scheme = doc.extensions?.["mediated-sign-in"]?.find(
        (x) => x.version === "1",
      );
      if (
        auth ||
        !scheme ||
        !oauth?.grant_types_supported?.includes(grant_type) ||
        !scope ||
        !scope.split(" ").every((s) => scheme.scopes.includes(s)) ||
        (scope.includes("poppy:browser-sign-in") && doc.web?.unscoped)
      )
        throw Error("Mediated grant unavailable");
      const names = scheme.fields.map((x) => x.name);
      if (
        names.length !== Object.keys(credentials).length ||
        !names.every(
          (k) =>
            /^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) &&
            ![
              "grant_type",
              "scope",
              "client_id",
              "client_assertion",
              "client_assertion_type",
              "resource",
              "sign_in_id",
              "one_time_code",
            ].includes(k) &&
            Object.hasOwn(credentials, k) &&
            typeof credentials[k] === "string" &&
            credentials[k],
        )
      )
        throw Error("Invalid credential fields");
      async function step(fields) {
        try {
          return {
            scope: await grant({ grant_type, ...fields }, false, scope),
          };
        } catch (e) {
          const detail = challengeDetails.get(e);
          if (
            e.code !== "code_required" ||
            !detail?.sign_in_id ||
            !Number.isSafeInteger(detail.expires_in) ||
            detail.expires_in <= 0
          )
            throw e;
          const expires = Date.now() + 1000 * detail.expires_in;
          let used = false;
          return {
            expires,
            sentTo: detail.sent_to,
            finish(code) {
              if (
                auth ||
                used ||
                Date.now() >= expires ||
                typeof code !== "string" ||
                !code
              )
                throw Error("Invalid challenge");
              used = true;
              return step({
                sign_in_id: detail.sign_in_id,
                one_time_code: code,
              });
            },
          };
        }
      }
      return step({ ...credentials, scope });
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
    canWrite,
    // Only the trusted sandbox adapter gets this closure. Never accept a URL
    // or operation path from a model or from checkout content.
    ...(sandboxOrder && {
      async sandboxOrderStatus(id, pay = false) {
        if (
          !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
          !(
            origin === "https://sandbox.printwithpoppy.com" ||
            new URL(origin).hostname === "127.0.0.1"
          )
        )
          throw Error("Invalid simulator");
        const config = await (await checked(origin + "/api/config")).json();
        if (
          config.origin !== origin ||
          config.environment !== "agent-sandbox" ||
          config.mode !== "demo" ||
          config.liveOrdersEnabled
        )
          throw Error("Simulation required");
        return request(
          origin +
            (pay ? "/api/sandbox/orders/" + id + "/pay" : "/api/orders/" + id),
          { method: pay ? "POST" : "GET" },
          false,
        );
      },
    }),
    async writeOnce(url, scope, body) {
      if (!canWrite(url, scope)) throw Error("Sandbox grant missing");
      return request(url, { method: "POST", body }, false);
    },
    async mcp(url, { tools = [], signedIn = false } = {}) {
      if (
        !doc.apis?.some((a) => a.type === "mcp" && a.url === url) ||
        !allowed.has(https(url, origins))
      )
        throw Error("Unpinned MCP service");
      const u = new URL(url),
        version = epoch,
        names = new Set(tools);
      let resourceToken;
      if (signedIn) {
        if (!auth?.refresh_token) throw Error("Sign-in required");
        const resource = await (
          await checked(
            u.origin +
              "/.well-known/oauth-protected-resource" +
              (u.pathname === "/" ? "" : u.pathname),
          )
        ).json();
        if (
          resource.resource !== url ||
          !resource.authorization_servers?.includes(issuer)
        )
          throw Error("MCP resource mismatch");
        const result = await (
          await postForm(oauth.token_endpoint, {
            grant_type: "refresh_token",
            refresh_token: auth.refresh_token,
            resource: url,
          })
        ).json();
        if (version !== epoch || !auth) throw Error("Account changed");
        if (result.refresh_token) auth.refresh_token = result.refresh_token;
        if (
          !result.access_token ||
          result.token_type?.toLowerCase() !== (proof ? "dpop" : "bearer")
        )
          throw Error("Wrong MCP token type");
        resourceToken = result.access_token;
      }
      let sessionId;
      return async (body) => {
        if (
          version !== epoch ||
          body?.jsonrpc !== "2.0" ||
          !(
            [
              "initialize",
              "notifications/initialized",
              "tools/list",
              "ping",
            ].includes(body.method) ||
            (body.method === "tools/call" && names.has(body.params?.name))
          )
        )
          throw Error("Unapproved MCP request");
        const headers = {
          Accept: "application/json, text/event-stream",
          ...(sessionId && { "Mcp-Session-Id": sessionId }),
        };
        const result = await request(
          url,
          { headers, body, resourceToken, anonymous: !signedIn },
          false,
        );
        if (body.method === "initialize")
          sessionId = result.headers.get("Mcp-Session-Id");
        return result;
      };
    },
    async stage(url, body) {
      if (!stageURLs.has(https(url, origins)))
        throw Error("Unpinned staging URL");
      return request(url, { method: "POST", body }, false);
    },
    async quote(url, body) {
      if (
        !proposalURLs.has(https(url, origins)) ||
        !enabled.includes("operations") ||
        typeof body !== "string"
      )
        throw Error("Unpinned proposal");
      try {
        await request(url, { method: "POST", body }, false);
      } catch (e) {
        if (e.status === 403 && e.code === "approval_required")
          return challengeDetails.get(e);
        throw e;
      }
      throw Error("Expected approval challenge");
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
        operationEndpoint
          ? {
              sid: session.sessionId,
              lookup: (ref) =>
                browserOperation(
                  ref,
                  operationEndpoint,
                  async (url, opts) => {
                    try {
                      return await request(
                        url,
                        { ...opts, anonymous: !signedIn },
                        false,
                      );
                    } catch (e) {
                      if (e.status === 403 && e.code === "approval_required")
                        return Response.json(challengeDetails.get(e), {
                          status: 403,
                        });
                      throw e;
                    }
                  },
                  () => version === epoch,
                ),
            }
          : undefined,
      );
    },
  };
}
