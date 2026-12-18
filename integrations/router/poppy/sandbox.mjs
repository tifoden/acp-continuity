// Single-dispatch sandbox runner. A missing receipt is never retried.
// The operator supplies exact terms, policy and adapters outside model context.
import { same, valid } from "../operations.mjs";
import { inventory } from "./discovery.mjs";

export async function sandboxRegistry(policies) {
  const registry = [];
  for (const { company, adapters } of policies) {
    const grants = adapters.filter((a) => a.ready === true);
    if (!grants.length) continue;
    const entries = await inventory({ ...company, grants });
    for (const entry of entries) {
      const adapter = grants.find(
        (x) => x.path === entry.path && x.method === entry.method,
      );
      if (
        !adapter ||
        !["reservation", "payment"].includes(entry.binding.effect)
      )
        continue;
      registry.push({
        binding: entry.binding,
        quote: adapter.quote,
        commit: adapter.commit,
      });
    }
  }
  return registry;
}
export async function dispatchSandbox(exchange, registry, clock = Date.now) {
  const job = await exchange({ op: "claim" });
  if (job.status !== "claimed") return job;
  const {
    lease,
    operation_id,
    revision,
    approved_at,
    expires_at,
    binding,
    terms,
  } = job;
  const ref = { lease, operation_id, revision };
  const finish = (status, receipt) =>
    exchange({ op: "finish", ...ref, status, receipt });
  let dispatched = false;
  try {
    if (
      !lease ||
      !revision ||
      !operation_id ||
      !Number.isFinite(approved_at) ||
      approved_at <= 0 ||
      approved_at > clock() ||
      !valid(terms, binding.effect) ||
      !["reservation", "payment"].includes(binding.effect) ||
      !(Date.parse(expires_at) > clock())
    )
      return await finish("failed");
    const matches = (await registry()).filter((a) => same(a.binding, binding));
    if (matches.length !== 1) return await finish("failed");
    const current = await matches[0].quote();
    if (!valid(current, binding.effect)) return await finish("failed");
    if (!same(terms, current))
      return await exchange({
        op: "reprice",
        ...ref,
        terms: current,
        expires_at,
      });
    if (!(Date.parse(expires_at) > clock())) return await finish("failed");
    dispatched = true;
    const receipt = await matches[0].commit({
      operation_id,
      revision,
      approved_at,
      terms: structuredClone(terms),
    });
    if (typeof receipt !== "string" || !receipt.trim())
      return await finish("uncertain");
    const result = await finish("completed", receipt);
    return result.status === "invalid" ? await finish("uncertain") : result;
  } catch {
    return finish(dispatched ? "uncertain" : "failed");
  }
}
export function staysSandbox(client, { room, checkIn, nights }) {
  const origin = "https://stays.poppysandbox.dev";
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(checkIn) ||
    !Number.isSafeInteger(nights) ||
    nights < 1 ||
    typeof room !== "string"
  )
    throw Error("Invalid stay");
  const company = {
    origin,
    description: origin + "/openapi.json",
    origins: [origin, "https://auth.stays.poppysandbox.dev"],
  };
  const path = "/stays";
  let consumed = false;
  async function quote() {
    const data = await (await client.api(origin + "/rooms")).json();
    const found = data.rooms.filter(
      (item) => item.available && item.id === room,
    );
    if (found.length !== 1 || found[0].currency !== "USD")
      throw Error("Room unavailable");
    return {
      service: found[0].name,
      location: "Stays Sandbox",
      start: checkIn + "T00:00:00Z",
      quantity: nights,
      total_minor: Math.round(found[0].pricePerNight * 100) * nights,
      currency: "USD",
      cancellation: "Sandbox only",
      room,
    };
  }
  return {
    company,
    adapters: [
      {
        path,
        method: "post",
        effect: "reservation",
        account: "simulated",
        connector: "rooms",
        ready: client.canWrite(origin + path, "stays:write"),
        quote,
        async commit({ terms }) {
          if (!same(await quote(), terms) || consumed)
            throw Error("Invalid reservation");
          consumed = true;
          const response = await client.writeOnce(
            origin + path,
            "stays:write",
            { room, checkIn, nights },
          );
          const { booked } = await response.json();
          if (
            response.status !== 201 ||
            booked?.room !== room ||
            booked.checkIn !== checkIn ||
            booked.nights !== nights ||
            Math.round(booked.total * 100) !== terms.total_minor ||
            booked.currency !== terms.currency ||
            !/^[-\w]{1,60}$/.test(booked.id)
          )
            throw Error("Unconfirmed booking");
          return "Sandbox reservation " + booked.id + " confirmed";
        },
      },
    ],
  };
}

// Only publish explicitly selected, non-sensitive summaries. Route recipients
// and checkout details stay in the receiver's vault.
export async function publishSandbox(exchange, registry, allow, until) {
  const entries = await registry();
  const tools = [],
    publicOffers = [];
  for (const { binding, quote } of entries) {
    const terms = await quote();
    if (
      !valid(terms, binding.effect) ||
      (await allow(structuredClone(binding), structuredClone(terms))) !== true
    )
      continue;
    tools.push(binding);
    publicOffers.push({ binding, terms, until });
  }
  return exchange({ op: "sync", tools, publicOffers });
}
