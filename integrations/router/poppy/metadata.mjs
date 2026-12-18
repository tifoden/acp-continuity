export function metadata(request, env) {
  const { pathname, origin } = new URL(request.url);
  if (pathname === "/poppy/callback")
    return new Response("Return to the requesting agent.", {
      headers: {
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'",
      },
    });
  if (!["/poppy/agent.json", "/poppy/jwks.json"].includes(pathname)) return;
  if (request.method !== "GET" || !env.POPPY_PUBLIC_JWK)
    return new Response(null, { status: 404 });
  const { x, y, kid } = JSON.parse(env.POPPY_PUBLIC_JWK);
  if (![x, y, kid].every((v) => typeof v === "string" && /^[\w-]{43}$/.test(v)))
    return new Response(null, { status: 503 });
  return Response.json(
    pathname.endsWith("agent.json")
      ? {
          client_id: origin + pathname,
          client_name: "ACP Interoperability",
          jwks_uri: origin + "/poppy/jwks.json",
          redirect_uris: [origin + "/poppy/callback"],
          token_endpoint_auth_method: "private_key_jwt",
        }
      : {
          keys: [
            { kty: "EC", crv: "P-256", alg: "ES256", use: "sig", x, y, kid },
          ],
        },
    { headers: { "cache-control": "public, max-age=60" } },
  );
}
