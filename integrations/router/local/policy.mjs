import { createHash, randomUUID } from "node:crypto";
import { callNative } from "./native.mjs";
import { fresh, validSkill } from "./wire.js";

const fields = ["priceMicros", "retentionSeconds", "etaMs"];
const names = ["quality", "cost", "latency", "reliability"];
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
  return p;
}
export function validateGrant(g) {
  keys(g, ["source", "tool", "signature", "map", "terms"]);
  if ("terms" in g) {
    keys(g.terms, fields);
    assert(Object.values(g.terms).every(num));
  }
  if ("map" in g) {
    keys(g.map, ["skill", "argument", "field"]);
    assert(
      validSkill(g.map.skill) &&
        typeof g.map.argument === "string" &&
        g.map.argument.length,
    );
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
  if (!p.blockContactInfo) return;
  const visit = (x) => {
    if (x && typeof x === "object")
      for (const [k, v] of Object.entries(x)) {
        visit(k);
        visit(v);
      }
    else
      assert(
        !/(?:[^\s@]+@[^\s@]+\.[^\s@]+|\+?\d(?:[ .()-]*\d){8,})/u.test(
          String(x).normalize("NFKC"),
        ),
      );
  };
  visit(input);
}
function allowed(t, p) {
  return fields.every((k) => {
    const cap = p["max" + k[0].toUpperCase() + k.slice(1)];
    return cap === undefined || (num(t[k]) && t[k] <= cap);
  });
}
function score(r, p, history) {
  if (!p.weights) return 0;
  const h = history?.stats(r.key) ?? {};
  const latency = h.ms ?? r.terms.etaMs,
    price = r.terms.priceMicros;
  const benefits = {
    quality: h.quality ?? 0.5,
    reliability: h.reliability ?? 0.5,
    latency: latency == null ? 0 : 1000 / (1000 + latency),
    cost: price == null ? 0 : 10000 / (10000 + price),
  };
  return names.reduce((s, k) => s + (p.weights[k] ?? 0) * benefits[k], 0);
}

// A native grant only releases its acceptance after this local ballot resolves.
// A failed proposal never makes an unquoted MCP route eligible by accident.
export async function choose(candidates, input, p, history) {
  const ready = [],
    votes = [],
    clocks = [];
  let sealed = false,
    selected;
  try {
    const tasks = candidates.map(async (r) => {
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
            ready.push({ ...r, terms: offer, vote, completion });
            arrival.resolve();
            return vote.promise;
          },
        )
          .catch(() => null)
          .finally(() => arrival.resolve());
        await arrival.promise;
      } else if (!p.requireOffer && allowed(r.terms, p)) {
        const bound = { ...r, ...r.bind(input) };
        await bound.prepare();
        if (!sealed) ready.push(bound);
      }
    });
    const timeout = new Promise((resolve) =>
      clocks.push(setTimeout(resolve, p.quoteMs ?? 3000)),
    );
    await Promise.race([Promise.allSettled(tasks), timeout]);
    sealed = true;
    const pool = ready.filter((r) => !r.native || fresh(r.terms));
    // Avoid silently downgrading a native-only failure.
    if (candidates.some((r) => r.native) && !pool.some((r) => r.native))
      return null;
    for (const r of pool) r.score = score(r, p, history);
    const compare = (a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.native && b.native)
        for (const k of fields)
          if (a.terms[k] !== b.terms[k]) return a.terms[k] - b.terms[k];
      return a.priority - b.priority;
    };
    const [winner] = pool.sort(compare);
    if (!winner) return null;
    selected = winner.vote;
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
