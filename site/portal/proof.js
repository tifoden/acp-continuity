// Reports are observations supplied by the user, not signed certifications.
// Never trust the summary, print arbitrary strings from a file, or infer omitted passes.
import home from "../../spec/evidence/python.json";
import provider from "../../spec/evidence/provider.json";

const key = (r) => r.case + "/" + r.assertion;
function requireValue(ok) {
  if (!ok) throw new Error("Invalid report");
}
export function inspectReport(data) {
  const baseline = [home, provider].find((s) => s.suite === data.suite);
  requireValue(
    baseline && data.version === "0.1" && Array.isArray(data.assertions),
  );
  const expected = new Set(baseline.assertions.map(key));
  const optional = new Set();
  if (baseline === home) {
    for (const check of [
      "discovery",
      "terms",
      "message-ids",
      "public-card",
      "destination",
      "credential",
      "headers",
      "framing",
      "privacy",
    ])
      optional.add("write-no-approval/" + check);
  }
  const rows = new Map();
  for (const row of data.assertions) {
    requireValue(
      typeof row.case === "string" &&
        typeof row.assertion === "string" &&
        typeof row.passed === "boolean",
    );
    requireValue(!row.case.includes("/") && !row.assertion.includes("/"));
    const id = key(row);
    requireValue(!rows.has(id) && (expected.has(id) || optional.has(id)));
    rows.set(id, row.passed);
  }
  const failed = [...rows.values()].filter((ok) => !ok).length;
  requireValue(
    rows.size > 0 &&
      failed === data.failed &&
      rows.size - failed === data.passed,
  );
  if ([...optional].some((k) => rows.has(k)))
    for (const k of optional) expected.add(k);
  const missing = [...expected].filter((k) => !rows.has(k));
  const groups = new Map();
  for (const id of expected) {
    const [name, test] = id.split("/");
    if (!groups.has(name))
      groups.set(name, { name, passed: 0, failed: [], missing: [] });
    const group = groups.get(name);
    if (!rows.has(id)) group.missing.push(test);
    else if (!rows.get(id)) group.failed.push(test);
    else group.passed++;
  }
  return {
    role: baseline === home ? "home" : "provider",
    passed: rows.size - failed,
    failed,
    missing: missing.length,
    status: failed ? "fail" : missing.length ? "partial" : "pass",
    groups: [...groups.values()],
  };
}
