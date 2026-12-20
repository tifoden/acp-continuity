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

// Resolve pinned identities against the entire grant set before policy filters.
// Unknown remote terms never satisfy a negotiated-only policy.
const quoted = (r) =>
  r.transport === "acp" ||
  (["mcp", "a2a", "poppy"].includes(r.transport) &&
    typeof r.quoteAdapter === "function" &&
    typeof r.acceptAdapter === "function");

export function planRead(
  routes,
  { capability, provider, subject },
  strict = false,
) {
  const grants = routes.filter(
    (r) => active(r) && r.capability === capability && r.effect === "read",
  );
  const requireSigned = routes.some(
    (r) =>
      r.capability === capability &&
      (r.signed !== undefined || r.requireSigned === true),
  );
  const signed = (r) => r.transport === "acp" && !!r.signed;
  const needsTerms =
    strict ||
    routes.some((r) => r.capability === capability && r.requireOffer === true);
  if (provider !== undefined) {
    const chosen = selectRoute(routes, { capability, provider });
    if (chosen.status !== "selected") return chosen;
    if (requireSigned)
      return signed(chosen.route) && validateSubject(chosen.route, subject)
        ? { status: "signed", routes: [chosen.route] }
        : { status: "unavailable" };
    if (needsTerms && chosen.route.transport !== "acp")
      return { status: "unavailable" };
    if (
      quoted(chosen.route) &&
      chosen.route.transport !== "acp" &&
      validateSubject(chosen.route, subject)
    )
      return { status: "negotiate", routes: [chosen.route] };
    return validateSubject(chosen.route, subject)
      ? chosen
      : { status: "invalid" };
  }
  if (!grants.length) return { status: "unavailable" };
  const compatible = grants.filter((r) => validateSubject(r, subject));
  if (!compatible.length) return { status: "invalid" };
  if (requireSigned) {
    const candidates = compatible.filter(signed);
    return candidates.length
      ? { status: "signed", routes: candidates }
      : { status: "unavailable" };
  }
  const eligible = compatible.filter(
    (r) => !needsTerms || r.transport === "acp",
  );
  if (!eligible.length) return { status: "unavailable" };
  const comparable = eligible.filter(quoted);
  // A higher explicit priority may opt into a direct grant. At equal
  // priority prefer comparable offers. Never fail over after disclosure.
  if (
    comparable.length &&
    Math.max(...comparable.map((r) => r.priority ?? 0)) >=
      Math.max(...eligible.map((r) => r.priority ?? 0))
  ) {
    return { status: "negotiate", routes: comparable };
  }
  return selectRoute(eligible, { capability });
}

export const parallelTool = {
  name: "acp_parallel_reads",
  description:
    "Run 2–16 independent approved reads. Each subject must be supplied separately. Never reuse private information as public input. Returns ordered independent outcomes. Never retry a batch.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 2,
        maxItems: 16,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["tool", "subject"],
          properties: {
            tool: { type: "string" },
            subject: { type: "string" },
            provider: { type: "string" },
          },
        },
      },
    },
  },
  annotations: { readOnlyHint: true },
};
