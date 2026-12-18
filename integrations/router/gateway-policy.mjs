// Scope authorization happens after token validation. No provider credentials
// or ambient owner access are forwarded to the client.
export const scope = "acp.read",
  proposal = "acp.propose";
export function roleFor({ clientId, scope: scopes }, env) {
  if (!scopes.includes(proposal)) return "public";
  if (!env.OAUTH_PROPOSER_CLIENT || clientId !== env.OAUTH_PROPOSER_CLIENT)
    return null;
  return "proposer";
}
export function grantedRole({ auth, props }, env) {
  if (
    !env.OAUTH_OWNER ||
    props?.owner !== env.OAUTH_OWNER ||
    !auth?.scope?.includes(scope)
  )
    return null;
  if (
    props.role === "proposer" &&
    auth.scope.includes(proposal) &&
    auth.clientId === env.OAUTH_PROPOSER_CLIENT &&
    env.OAUTH_PROPOSER_CLIENT
  )
    return "proposer";
  return props.role === "public" || props.role === "proposer" ? "public" : null;
}
export function publicRoutes(grants) {
  return grants.filter(
    (r) =>
      r.oauthPublic === true &&
      r.transport === "mcp" &&
      !r.secret &&
      !r.discover &&
      r.effect === "read" &&
      r.enabled,
  );
}
