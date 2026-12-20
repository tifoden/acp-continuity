// Trusted Node home only. Never expose this API as an unrestricted MCP tool.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { newProposal } from "./operations.mjs";

const check = (ok) => {
  if (!ok) throw Error("Invalid workflow or grant");
};
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const name = (s) =>
  typeof s === "string" &&
  /^[a-z][a-z0-9_]{0,63}$/.test(s) &&
  !["constructor", "prototype"].includes(s);
const waiting = new Set(["pending", "approval_required", "queued", "claimed"]);
const validTool = (tool, effect) =>
  typeof tool === "string" &&
  tool.length <= 256 &&
  (effect === "read"
    ? /^acp_[a-z0-9_-]+$/.test(tool) &&
      ![
        "acp_actions",
        "acp_prepare",
        "acp_status",
        "acp_result",
        "acp_parallel_reads",
      ].includes(tool)
    : actions.has(effect) && /^[^/]+\/[^/]+\/[^/]+$/.test(tool));
const actions = new Set(["payment", "reservation", "message"]);
const scalar = (v) =>
  typeof v === "boolean" ||
  Number.isSafeInteger(v) ||
  (typeof v === "string" && v.length <= 4096 && v.trim().length > 0);

export function workflows(path, width = 8) {
  check(Number.isInteger(width) && width > 0 && width <= 32);
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS plans(k TEXT PRIMARY KEY, fingerprint TEXT);
    CREATE TABLE IF NOT EXISTS branches(k TEXT, id TEXT, version INTEGER, lease INTEGER, body TEXT, PRIMARY KEY(k,id));
    CREATE TABLE IF NOT EXISTS replies(k TEXT PRIMARY KEY, thread TEXT, body TEXT);`);
  const sql = (s) => db.prepare(s);
  async function advance({
    owner,
    thread,
    id,
    steps,
    allow,
    call,
    resolve,
    verify,
    partial = false,
  }) {
    check(
      [owner, thread, id].every(
        (x) => typeof x === "string" && x.trim() && x.length <= 256,
      ),
    );
    check(Array.isArray(steps) && steps.length && steps.length <= 128);
    steps = JSON.parse(JSON.stringify(steps));
    const k = hash([owner, id]),
      fingerprint = hash(
        partial === true ? [thread, steps, true] : [thread, steps],
      );
    const known = new Set();
    // Validate the entire topologically ordered graph before any disclosure.
    for (const s of steps) {
      check(name(s.id) && !known.has(s.id));
      check(
        s.signed === undefined ||
          (s.signed === true && typeof verify === "function"),
      );
      if (s.capability !== undefined) {
        check(
          s.tool === undefined &&
            s.effect === "read" &&
            typeof resolve === "function" &&
            typeof s.capability === "string" &&
            /^[a-z][a-z0-9_.-]{0,127}$/.test(s.capability),
        );
      } else check(validTool(s.tool, s.effect));
      check(s.input && typeof s.input === "object" && !Array.isArray(s.input));
      check(
        Array.isArray(s.after ?? []) &&
          (s.after ?? []).every((x) => known.has(x)),
      );
      check(!s.take || (typeof s.take === "object" && !Array.isArray(s.take)));
      for (const [dest, ref] of Object.entries(s.take ?? {})) {
        check(
          name(dest) &&
            (s.effect !== "read" || dest === "subject") &&
            !Object.hasOwn(s.input, dest) &&
            known.has(ref?.from) &&
            name(ref.field),
        );
      }
      known.add(s.id);
    }
    sql("INSERT OR IGNORE INTO plans VALUES(?,?)").run(k, fingerprint);
    check(
      sql("SELECT fingerprint FROM plans WHERE k=?").get(k).fingerprint ===
        fingerprint,
    );
    const get = (s) =>
      sql("SELECT version,lease,body FROM branches WHERE k=? AND id=?").get(
        k,
        s.id,
      );
    const state = (s) => JSON.parse(get(s)?.body ?? '{"status":"waiting"}');
    async function run(s) {
      const old = get(s);
      const prev = old && JSON.parse(old.body);
      if (old && (old.lease > Date.now() || !waiting.has(prev.status))) return;
      const parents = [
        ...(s.after ?? []),
        ...Object.values(s.take ?? {}).map((x) => x.from),
      ];
      if (parents.some((id) => state({ id }).status !== "completed")) return;
      const action = actions.has(s.effect);
      const ref = old
        ? prev.ref
        : action
          ? { tool: s.tool, ...newProposal() }
          : {};
      const input = structuredClone(s.input);
      for (const [dest, { from, field }] of Object.entries(s.take ?? {})) {
        const output = state({ id: from }).output;
        if (!output || !Object.hasOwn(output, field) || !scalar(output[field]))
          return;
        input[dest] = output[field];
      }
      if (s.capability) {
        // Resolve locally. A retry may only collect the originally selected job.
        const tool = old
          ? ref.tool
          : await resolve(s.capability, structuredClone(input));
        check(validTool(tool, "read"));
        ref.tool = tool;
        s = { ...s, tool };
      }
      let binding;
      if (action && !old) {
        const listing = await call("acp_actions", {});
        const matches = listing.tools.filter((t) => t.tool === s.tool);
        if (matches.length !== 1 || matches[0].effect !== s.effect) return;
        binding = matches[0];
      }
      if (
        (await allow(
          structuredClone({
            ...s,
            input,
            owner,
            thread,
            workflow: id,
            binding,
          }),
        )) !== true
      )
        return;
      const lease = Date.now() + 120000;
      if (old) {
        if (
          !sql(
            "UPDATE branches SET lease=?,version=version+1 WHERE k=? AND id=? AND version=?",
          ).run(lease, k, s.id, old.version).changes
        )
          return;
      } else {
        const reserved = JSON.stringify({
          status: action ? "pending" : "uncertain",
          ref,
        });
        if (
          !sql("INSERT OR IGNORE INTO branches VALUES(?,?,1,?,?)").run(
            k,
            s.id,
            lease,
            reserved,
          ).changes
        )
          return;
      }
      let next;
      try {
        let r;
        if (action) {
          const { tool, operation_id } = ref;
          r = old
            ? await call("acp_status", { tool, operation_id })
            : await call("acp_prepare", { ...ref, terms: input, wait_ms: 0 });
          check(r.operation_id === operation_id);
        } else {
          r = old
            ? await call("acp_result", { job: ref.job })
            : await call(s.tool, input);
          if (old && r.job !== undefined) check(r.job === ref.job);
          if (waiting.has(r.status)) {
            check(
              typeof r.job === "string" && r.job && (!old || r.job === ref.job),
            );
            ref.job = r.job;
          }
        }
        if (r.status === "completed") {
          if (
            s.signed &&
            (await verify(
              structuredClone({
                owner,
                thread,
                workflow: id,
                step: s,
                input,
                ref,
                result: r,
              }),
            )) !== true
          ) {
            throw Error("Unverified result");
          }
          const output = action ? { receipt: r.receipt } : { answer: r.answer };
          check(
            typeof (action ? r.receipt : r.answer) === "string" &&
              JSON.stringify(output).length <= 32768,
          );
          next = { status: r.status, ref, output };
        } else if (
          waiting.has(r.status) ||
          [
            "denied",
            "expired",
            "failed",
            "cancelled",
            "revoked",
            "unavailable",
            "uncertain",
          ].includes(r.status)
        )
          next = { status: r.status, ref };
        else throw Error();
        if (action && typeof r.revision === "string")
          next.revision = r.revision;
      } catch {
        // A lost prepare may have committed. Only query its original ID.
        if (old && (!action || Date.parse(ref.expires_at) > Date.now()))
          next = prev;
        else next = { status: action && !old ? "pending" : "uncertain", ref };
      }
      sql(
        "UPDATE branches SET version=version+1,lease=0,body=? WHERE k=? AND id=? AND version=?",
      ).run(JSON.stringify(next), k, s.id, (old?.version ?? 0) + 1);
    }
    // Visit each runnable node at most once per tick, including newly ready children.
    const visited = new Set();
    for (;;) {
      const ready = steps
        .filter(
          (s) =>
            !visited.has(s.id) &&
            [
              ...(s.after ?? []),
              ...Object.values(s.take ?? {}).map((x) => x.from),
            ].every((id) => state({ id }).status === "completed"),
        )
        .slice(0, width);
      if (!ready.length) break;
      ready.forEach((s) => visited.add(s.id));
      const results = await Promise.allSettled(ready.map(run));
      if (results.some((r) => r.status === "rejected"))
        throw Error("Workflow host unavailable");
    }
    const outcomes = steps.map((s) => ({ id: s.id, ...state(s) }));
    if (partial === true) {
      const failed = new Set();
      for (const [i, s] of steps.entries()) {
        const x = outcomes[i];
        const dependencies = [
          ...(s.after ?? []),
          ...Object.values(s.take ?? {}).map((t) => t.from),
        ];
        if (
          x.status === "waiting" &&
          dependencies.some((key) => failed.has(key))
        )
          x.status = "blocked";
        if (
          !waiting.has(x.status) &&
          !["waiting", "completed", "uncertain"].includes(x.status)
        )
          failed.add(s.id);
      }
      if (outcomes.every((x) => failed.has(x.id) || x.status === "completed")) {
        const visible = outcomes
          .filter((_, i) => steps[i].publish === true)
          .map(({ id, status, output }) => ({ id, status, output }));
        sql("INSERT OR IGNORE INTO replies VALUES(?,?,?)").run(
          k,
          thread,
          JSON.stringify(visible),
        );
      }
    } else if (outcomes.every((x) => x.status === "completed")) {
      const body = JSON.stringify(
        outcomes
          .filter((_, i) => steps[i].publish === true)
          .map(({ id, output }) => ({ id, output })),
      );
      sql("INSERT OR IGNORE INTO replies VALUES(?,?,?)").run(k, thread, body);
    }
    return outcomes;
  }
  return {
    advance,
    close: () => db.close(),
    reply(owner, thread, id) {
      const row = sql("SELECT body FROM replies WHERE k=? AND thread=?").get(
        hash([owner, id]),
        thread,
      );
      return row && JSON.parse(row.body);
    },
  };
}
