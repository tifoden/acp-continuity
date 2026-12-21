import { createHash, randomUUID } from "node:crypto";
import { callNative } from "./native.mjs";
import { fresh, validSkill } from "./wire.js";

const fields = ["priceMicros", "retentionSeconds", "etaMs"];
const names = ["quality", "cost", "latency", "reliability", "retention"];
const num = (x) => Number.isSafeInteger(x) && x >= 0;
function assert(x) {
  if (!x) throw new Error("Check router policy and approved bindings.");
}
function keys(o, k) {
  assert(
    o &&
      typeof o === "object" &&
      !Array.isArray(o) &&
      Object.keys(o).every((s) => k.includes(s)),
  );
}
export function policy(p = {}) {
  keys(p, [
    "maxPriceMicros",
    "maxRetentionSeconds",
    "maxEtaMs",
    "cacheMs",
    "quoteMs",
    "weights",
    "requireOffer",
    "pins",
    "blockIdentifiers",
    "denyTerms",
    "approvedQueries",
    "profiles",
    "transfers",
    "blockContactInfo",
    "history",
  ]);
  for (const k of [
    "maxPriceMicros",
    "maxRetentionSeconds",
    "maxEtaMs",
    "cacheMs",
    "quoteMs",
  ])
    if (k in p) assert(num(p[k]));
  for (const k of ["requireOffer", "blockContactInfo", "history"])
    if (k in p) assert(typeof p[k] === "boolean");
  assert(
    (p.cacheMs ?? 0) <= 30000 &&
      (p.quoteMs ?? 3000) >= 1 &&
      (p.quoteMs ?? 3000) <= 15000,
  );
  if ("weights" in p) {
    keys(p.weights, names);
    assert(
      Object.values(p.weights).every(
        (x) => Number.isFinite(x) && x >= 0 && x <= 1,
      ) && Object.values(p.weights).some((x) => x > 0),
    );
  }
  if ("pins" in p) {
    keys(p.pins, Object.keys(p.pins));
    for (const [k, v] of Object.entries(p.pins))
      assert(validSkill(k) && typeof v === "string" && v.length);
  }
  if ("blockIdentifiers" in p) assert(typeof p.blockIdentifiers === "boolean");
  const strings = (x) =>
    Array.isArray(x) &&
    x.length > 0 &&
    x.length <= 256 &&
    x.every((v) => typeof v === "string" && v.trim() && v.length <= 256);
  if ("approvedQueries" in p) {
    const q = p.approvedQueries;
    keys(q, Object.keys(q));
    for (const [key, values] of Object.entries(q))
      assert(validSkill(key) && strings(values));
  }
  if ("denyTerms" in p) assert(strings(p.denyTerms));
  if ("profiles" in p) {
    keys(p.profiles, Object.keys(p.profiles));
    for (const [skill, x] of Object.entries(p.profiles)) {
      assert(validSkill(skill));
      keys(x, ["minSamples", "priceMicros", "etaMs", "retentionSeconds"]);
      assert(
        Object.values(x).every((n) => num(n) && n > 0) &&
          (x.minSamples ?? 1) <= 50,
      );
    }
  }
  if ("transfers" in p) {
    assert(Array.isArray(p.transfers));
    const ids = new Set();
    for (const t of p.transfers) {
      keys(t, ["id", "source", "tool", "fields", "destination", "skill"]);
      assert(
        strings([t.id, t.source, t.tool, t.destination]) &&
          validSkill(t.skill) &&
          !ids.has(t.id),
      );
      ids.add(t.id);
      keys(t.fields, Object.keys(t.fields));
      assert(
        strings(Object.keys(t.fields)) &&
          Object.values(t.fields).every(strings),
      );
    }
  }
  return p;
}
export function validateGrant(g) {
  keys(g, ["source", "tool", "signature", "map", "terms"]);
  if ("terms" in g) {
    keys(g.terms, fields);
    assert(Object.values(g.terms).every(num));
  }
  if ("map" in g) {
    keys(g.map, ["skill", "argument", "field", "fixed"]);
    assert(
      validSkill(g.map.skill) &&
        typeof g.map.argument === "string" &&
        g.map.argument.length,
    );
    if ("fixed" in g.map) {
      const f = g.map.fixed;
      keys(f, Object.keys(f));
      assert(
        !Object.hasOwn(f, g.map.argument) &&
          Object.keys(f).every(
            (k) =>
              /^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) &&
              typeof f[k] === "string" &&
              f[k].length <= 4096,
          ),
      );
    }
    if ("field" in g.map)
      assert(typeof g.map.field === "string" && g.map.field.length);
  }
}
export function validateNative(routes) {
  assert(Array.isArray(routes) && routes.length <= 12);
  const names = new Set(),
    tokens = new Set();
  for (const r of routes) {
    keys(r, ["provider", "url", "secret", "argument", "skill"]);
    assert(
      typeof r.provider === "string" &&
        /^[a-zA-Z0-9_.-]{1,64}$/.test(r.provider) &&
        validSkill(r.skill) &&
        typeof r.secret === "string" &&
        typeof r.url === "string",
    );
    assert(
      !names.has(r.provider) && !tokens.has(process.env[r.secret] ?? r.secret),
    );
    names.add(r.provider);
    tokens.add(process.env[r.secret] ?? r.secret);
  }
}
export const keyFor = (...parts) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export function checkInput(input, p) {
  if (!p.blockContactInfo && !p.blockIdentifiers && !p.denyTerms) return;
  const clean = (v) =>
    String(v)
      .normalize("NFKC")
      .replace(/\p{Cf}/gu, "")
      .toLowerCase();
  const deny = p.denyTerms?.map(clean);
  const visit = (x) => {
    if (x && typeof x === "object") {
      for (const [k, v] of Object.entries(x)) {
        visit(k);
        visit(v);
      }
      return;
    }
    const value = clean(x);
    if (p.blockContactInfo)
      assert(
        !/(?:[^\s@]+@[^\s@]+\.[^\s@]+|\+?\d(?:[ .()-]*\d){8,})/u.test(value),
      );
    if (p.blockIdentifiers)
      assert(!/[\p{L}\d_.-]\s*(?:[/\\⁄∕]|%2f|%5c)\s*[\p{L}\d_.-]/u.test(value));
    assert(!deny?.some((term) => value.includes(term)));
  };
  visit(input);
}
function reject(t, p) {
  if (p.requireOffer) return "live offer required";
  for (const k of fields) {
    const cap = p["max" + k[0].toUpperCase() + k.slice(1)];
    if (cap !== undefined) {
      if (!num(t[k])) return "unknown " + k;
      if (t[k] > cap) return "exceeds " + k;
    }
  }
}
function score(r, p, history) {
  if (!p.weights) return 0;
  const h = history?.stats(r.key) ?? {};
  const profile = p.profiles?.[r.skill] ?? {},
    min = profile.minSamples ?? 1;
  const latency = (h.samples >= min ? h.ms : null) ?? r.terms.etaMs,
    price = r.terms.priceMicros;
  const benefits = {
    quality: h.ratings >= min ? h.quality : 0.5,
    reliability: h.samples >= min ? h.reliability : 0.5,
    latency: latency == null ? 0 : 1 / (1 + latency / (profile.etaMs ?? 1000)),
    cost: price == null ? 0 : 1 / (1 + price / (profile.priceMicros ?? 10000)),
    retention:
      r.terms.retentionSeconds == null
        ? 0
        : 1 / (1 + r.terms.retentionSeconds / (profile.retentionSeconds ?? 60)),
  };
  Object.assign(r.row, {
    benefits,
    samples: h.samples ?? 0,
    ratings: h.ratings ?? 0,
  });
  return names.reduce((s, k) => s + (p.weights[k] ?? 0) * benefits[k], 0);
}

// A native grant only releases its acceptance after this local ballot resolves.
// A failed proposal never makes an unquoted MCP route eligible by accident.
export async function choose(candidates, input, p, history, preview = false) {
  const ready = [],
    votes = [],
    clocks = [],
    rows = [];
  let sealed = false,
    selected;
  const budget = p.quoteMs ?? 3000;
  const deadline = performance.now() + budget;
  const timeout = new Promise((resolve) =>
    clocks.push(setTimeout(() => resolve(false), p.quoteMs ?? 3000)),
  );
  const rank = (r) => {
    r.score = score(r, p, history);
    Object.assign(r.row, {
      score: r.score,
      reason: "lower rank",
      terms: Object.fromEntries(fields.map((k) => [k, r.terms[k] ?? null])),
    });
    ready.push(r);
  };
  try {
    const tasks = candidates.map(async (route) => {
      const row = {
        provider: route.provider,
        kind: route.native ? "live" : "static",
        reason: "no valid offer",
      };
      rows.push(row);
      const r = { ...route, row };
      if (r.excluded) {
        row.reason = r.excluded;
        return;
      }
      if (r.native) {
        const vote = Promise.withResolvers(),
          arrival = Promise.withResolvers();
        votes.push(vote);
        const completion = callNative(
          {
            ...r.native,
            maxPriceMicros: p.maxPriceMicros,
            maxRetentionSeconds: p.maxRetentionSeconds,
            maxEtaMs: p.maxEtaMs,
          },
          input.query,
          process.env,
          (offer) => {
            if (sealed) return false;
            rank({ ...r, terms: offer, vote, completion });
            arrival.resolve();
            return vote.promise;
          },
        )
          .catch(() => null)
          .finally(() => arrival.resolve());
        await arrival.promise;
      } else {
        const reason = reject(r.terms, p);
        if (reason) {
          row.reason = reason;
          return;
        }
        row.reason = "input incompatible";
        rank({ ...r, ...r.bind(input) });
      }
    });
    const mixed =
      candidates.some((r) => r.native && !r.excluded) &&
      candidates.some((r) => !r.native && !r.excluded) &&
      !p.requireOffer;
    const proposalLimit = mixed
      ? new Promise((resolve) =>
          clocks.push(setTimeout(resolve, Math.ceil(budget * 0.8))),
        )
      : timeout;
    await Promise.race([Promise.allSettled(tasks), proposalLimit]);
    sealed = true;
    const live = candidates.some((r) => r.native && !r.excluded);
    const pool = ready
      .filter((r) => {
        if (!r.native || fresh(r.terms)) return true;
        r.row.reason = "expired";
        return false;
      })
      .sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score;
        if (a.native && b.native)
          for (const k of fields)
            if (a.terms[k] !== b.terms[k]) return a.terms[k] - b.terms[k];
        return a.priority - b.priority;
      });
    let winner;
    for (const r of pool) {
      if (live && !pool.some((x) => x.native && fresh(x.terms))) {
        r.row.reason = "no fresh native offer";
        continue;
      }
      if (!r.native) {
        if (performance.now() >= deadline) {
          r.row.reason = "deadline";
          continue;
        }
        try {
          const next = pool.indexOf(r) + 1;
          const limit =
            next === pool.length
              ? timeout
              : new Promise((resolve) =>
                  clocks.push(
                    setTimeout(
                      () => resolve(false),
                      Math.max(
                        1,
                        Math.ceil((deadline - performance.now()) * 0.75),
                      ),
                    ),
                  ),
                );
          if (!(await Promise.race([r.prepare().then(() => true), limit]))) {
            r.row.reason = "deadline";
            continue;
          }
        } catch {
          r.row.reason = "unavailable or changed";
          continue;
        }
        if (live && !pool.some((x) => x.native && fresh(x.terms))) {
          r.row.reason = "offer expired";
          continue;
        }
      } else if (!fresh(r.terms)) {
        r.row.reason = "expired";
        continue;
      }
      winner = r;
      r.row.reason = "selected";
      for (const other of pool)
        if (
          other !== r &&
          other.row.reason === "lower rank" &&
          other.score === r.score
        )
          other.row.reason =
            r.native &&
            other.native &&
            fields.some((k) => other.terms[k] !== r.terms[k])
              ? "offer tie-break"
              : "configured priority";
      break;
    }
    if (preview)
      return { selected: winner?.provider ?? null, candidates: rows };
    selected = winner?.vote;
    return winner;
  } finally {
    sealed = true;
    clocks.forEach(clearTimeout);
    for (const v of votes) if (v !== selected) v.resolve(false);
  }
}
export async function dispatch(winner, args, history) {
  const start = performance.now(),
    event = {
      id: randomUUID(),
      provider: winner.provider,
      route: winner.key,
      kind: winner.native ? "live" : "static",
      fields: Object.keys(args).length,
      priceMicros: winner.terms.priceMicros ?? null,
    };
  let result;
  try {
    if (winner.native) {
      winner.vote.resolve(true);
      const response = await winner.completion;
      assert(response?.text);
      result = { content: [{ type: "text", text: response.text }] };
    } else result = await winner.send();
    event.ok = true;
    return {
      provider: winner.provider,
      result,
      ...(history ? { eventId: event.id } : {}),
    };
  } finally {
    event.ms = Math.round(performance.now() - start);
    event.ok ??= false;
    history?.record(event);
  }
}
