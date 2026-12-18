import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { oauth } from "./oauth.mjs";
import {
  scope,
  proposal,
  roleFor,
  grantedRole,
  publicRoutes,
} from "./gateway-policy.mjs";
import { router, serve } from "./server.mjs";

const path = "/connect/mcp";
const headers = {
  "Cache-Control": "no-store",
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'sha256-q/pTF9QoHg7tGrnyb23ov/5oTu/BzqJGe4t608tFEOM='; frame-ancestors 'none'; form-action 'self' https: http://127.0.0.1:*; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const escape = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const page = (content, status = 200) =>
  new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{max-width:34rem;margin:10vh auto;padding:0 24px;font:17px/1.6 system-ui;color:#171717}h1{font-size:17px}h2{letter-spacing:-.04em}code{overflow-wrap:anywhere}button{font:inherit;border:1px solid #222;padding:8px 18px;border-radius:6px;cursor:pointer;background:white}button:first-child{background:#171717;color:white}</style><title>ACP access</title><main><h1>ACP / Connect</h1>' +
      content +
      "</main></html>",
    { status, headers },
  );

async function consent(request, env) {
  const url = new URL(request.url);
  if (
    url.pathname !== "/authorize" ||
    !["GET", "POST"].includes(request.method)
  )
    return page("Unknown endpoint.", 404);
  const helper = env.OAUTH_PROVIDER;
  const parsed = await helper.parseAuthRequest(new Request(url));
  const role = roleFor(parsed, env);
  if (!role) return page("Scope unavailable for this client.", 403);
  const redirect = new URL(parsed.redirectUri);
  const local =
    redirect.protocol === "http:" &&
    ["127.0.0.1", "[::1]"].includes(redirect.hostname) &&
    Number(redirect.port) >= 1024;
  if (
    (redirect.protocol !== "https:" && !local) ||
    redirect.username ||
    redirect.password ||
    parsed.codeChallengeMethod !== "S256" ||
    !parsed.codeChallenge ||
    parsed.resource !== url.origin + path ||
    !parsed.state
  )
    return page("A secure callback, state and S256 are required.", 400);
  if ((await oauth(request, env)) !== true)
    return page(
      '<p>Sign in with the paired owner account. Then come back here to review access.</p><a href="/oauth/start" target="_blank" rel="noopener">Sign in with GitHub</a> · <a href="' +
        escape(url.pathname + url.search) +
        '">Continue</a>',
    );
  if (request.method === "GET" && role === "proposer")
    return page(
      "<h2>Allow action proposals?</h2><p>Callback <code>" +
        escape(parsed.redirectUri) +
        '</code></p><p>This client may see enabled actions and account aliases, submit exact terms and retrieve receipts. Every action still requires your separate approval.</p><form method="post"><button name="decision" value="allow">Allow proposals</button> <button name="decision" value="deny">Deny</button></form>',
    );
  if (request.method === "GET")
    return page(
      "<h2>Allow public lookups?</h2><p>Callback <code>" +
        escape(parsed.redirectUri) +
        '</code></p><p>This client can read public repository documentation. It cannot read your private connectors, approve requests, send messages or make purchases.</p><form method="post"><button name="decision" value="allow">Allow public lookups</button> <button name="decision" value="deny">Deny</button></form>',
    );
  if (
    request.headers.get("Origin") !== env.OAUTH_ORIGIN ||
    !request.headers
      .get("Content-Type")
      ?.startsWith("application/x-www-form-urlencoded")
  )
    return page("Denied", 403);
  if ((await request.text()) !== "decision=allow")
    return page("Connection declined.");
  const result = await helper.completeAuthorization({
    request: parsed,
    userId: env.OAUTH_OWNER,
    scope: role === "proposer" ? [scope, proposal] : [scope],
    metadata: { resource: path },
    props: { owner: env.OAUTH_OWNER, role },
  });
  return new Response(null, {
    status: 303,
    headers: { ...headers, Location: result.redirectTo },
  });
}

export function gateway(req, env, ctx, grants) {
  const url = new URL(req.url);
  if (
    !env.OAUTH_KV ||
    !env.OAUTH_ORIGIN ||
    url.origin !== env.OAUTH_ORIGIN ||
    !(
      url.pathname === path ||
      [
        "/authorize",
        "/oauth/register",
        "/oauth/token",
        "/oauth/revoke",
      ].includes(url.pathname) ||
      url.pathname.startsWith("/.well-known/")
    )
  )
    return;
  const provider = new OAuthProvider({
    apiRoute: path,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    accessTokenTTL: 900,
    refreshTokenTTL: 604800,
    scopesSupported: env.OAUTH_PROPOSER_CLIENT ? [scope, proposal] : [scope],
    requiredScopes: [scope],
    resourceMetadata: {
      resource: url.origin + path,
      authorization_servers: [url.origin],
    },
    defaultHandler: { fetch: consent },
    apiHandler: {
      async fetch(request, e, context) {
        if (request.method !== "POST")
          return new Response(null, {
            status: 405,
            headers: { Allow: "POST" },
          });
        const role = grantedRole(context, e);
        if (!role) return page("Denied", 403);
        if (role === "proposer")
          return serve(
            request,
            e,
            grants,
            (channel, op, data) =>
              e.INBOX.getByName(channel).exchange(op, data),
            0,
            true,
          );
        const routes = publicRoutes(grants);
        return router(
          request,
          {},
          routes,
          () => {
            throw Error();
          },
          0,
          null,
        );
      },
    },
  });
  return provider
    .fetch(req, env, ctx)
    .catch(() => page("Unable to validate the connection.", 400));
}
