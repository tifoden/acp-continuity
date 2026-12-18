// The host supplies the caller's grants. Selection never calls a provider.
const patterns = new Map([
  ["handle", /^@[A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?$/],
  [
    "repository",
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/,
  ],
  ["filter", /^[\p{L}\p{N}_@][\p{L}\p{M}\p{N}_ .,@/#+:()-]{0,99}$/u],
  ["text", /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_ .,'()&+-]{0,99}$/u],
]);

export function validateSubject(route, subject) {
  return (
    typeof subject === "string" &&
    patterns.get(route?.pattern)?.test(subject) === true
  );
}

function normalize(name) {
  return typeof name === "string"
    ? name.trim().normalize("NFC").toLowerCase()
    : "";
}

function active(route) {
  return (
    route?.enabled === true &&
    normalize(route.provider) !== "" &&
    typeof route.capability === "string" &&
    /^[a-z][a-z0-9._-]*$/.test(route.capability) &&
    patterns.has(route.pattern) &&
    Number.isFinite(route.priority ?? 0)
  );
}

export function selectRoute(routes, { capability, provider, mode = "read" }) {
  const unavailable = { status: "unavailable" };
  const approval = { status: "approval_required" };
  let matches = routes;
  if (provider !== undefined) {
    const requested = normalize(provider);
    if (!requested) return unavailable;
    // Resolve identity before filtering grants. Revocation must not change the target.
    matches = routes.filter((r) => normalize(r?.provider) === requested);
    if (!matches.length) {
      matches = routes.filter(
        (r) =>
          Array.isArray(r?.aliases) &&
          r.aliases.some((alias) => normalize(alias) === requested),
      );
      if (new Set(matches.map((r) => normalize(r.provider))).size > 1) {
        return { status: "ambiguous" };
      }
    }
  }
  matches = matches.filter((r) => active(r) && r.capability === capability);
  if (!matches.length) return unavailable;
  if (mode === "write") return approval;
  if (mode !== "read") return unavailable;
  const reads = matches.filter((r) => r.effect === "read");
  if (!reads.length)
    return matches.some((r) => r.effect === "write") ? approval : unavailable;
  const priority = Math.max(...reads.map((r) => r.priority ?? 0));
  const best = reads.filter((r) => (r.priority ?? 0) === priority);
  return best.length === 1
    ? { status: "selected", route: best[0] }
    : { status: "ambiguous" };
}

export function publishTools(routes) {
  const reads = routes.filter((r) => active(r) && r.effect === "read");
  const groups = Map.groupBy(
    reads,
    (r) => "acp_" + r.capability.replaceAll(".", "_"),
  );
  const tools = [];
  for (const [name, group] of groups) {
    const first = group[0];
    // Different capabilities can map to the same MCP name. Never guess.
    if (group.some((r) => r.capability !== first.capability)) continue;
    const providers = [...new Set(group.map((r) => r.provider))].join(", ");
    const subjects = [
      ...new Set(group.map((r) => patterns.get(r.pattern).source)),
    ];
    tools.push({
      name,
      description: `${first.description || first.capability} Available providers: ${providers}.`,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["subject"],
        properties: {
          subject: { type: "string", pattern: subjects.join("|") },
          provider: {
            type: "string",
            minLength: 1,
            description:
              "Set only if the user names a provider. Never substitute another provider.",
          },
        },
      },
      annotations: { readOnlyHint: true },
    });
  }
  return tools;
}
