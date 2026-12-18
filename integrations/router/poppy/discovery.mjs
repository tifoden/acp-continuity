import { discover } from "./client.mjs";
import { hash } from "./session.mjs";

// A company document can describe an operation, but cannot grant permission.
// Intersect current metadata with the receiver's exact, host-owned policy.
export async function inventory({
  origin,
  origins = [origin],
  description,
  grants,
  pinnedVersion,
}) {
  const { doc } = await discover(origin, origins, pinnedVersion);
  const u = new URL(description);
  if (
    !doc.apis?.some(
      (api) => api.type === "openapi" && api.url === description,
    ) ||
    !origins.includes(u.origin) ||
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.hash
  )
    throw Error("Untrusted description");
  const r = await fetch(description, {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error("Unavailable description");
  const schema = await r.json();
  if (!schema.openapi?.startsWith("3.")) throw Error("OpenAPI 3 required");
  const revision = hash(JSON.stringify({ schema, doc })).slice(0, 20);
  const entries = [];
  for (const [path, item] of Object.entries(schema.paths ?? {})) {
    if (
      !/^\/[\w.{}-]+(?:\/[\w.{}-]+)*$/.test(path) ||
      path.split("/").some((x) => ["..", "."].includes(x))
    )
      continue;
    for (const method of ["get", "post", "put", "patch", "delete"]) {
      const op = item[method];
      if (!op || op.deprecated) continue;
      const policy = grants.filter(
        (g) =>
          g.path === path &&
          g.method === method &&
          (!g.operationId || g.operationId === op.operationId),
      );
      if (policy.length !== 1) continue;
      const g = policy[0];
      if (g.effect === "read" && method !== "get") continue;
      const name = (op.operationId ?? op.summary ?? "")
        .replace(/([a-z])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/_$/, "");
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) continue;
      entries.push({
        path,
        method,
        binding: {
          account: g.account,
          connector: g.connector,
          effect: g.effect,
          action: name,
          version: "v" + revision,
        },
      });
    }
  }
  return entries.filter(
    (e) =>
      entries.filter((f) => f.binding.action === e.binding.action).length === 1,
  );
}
