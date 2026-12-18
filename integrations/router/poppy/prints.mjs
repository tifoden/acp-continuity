import { connect } from "./client.mjs";
import { poppyOffer } from "../poppy.mjs";
import { hash } from "./session.mjs";
import { same } from "../operations.mjs";
import { setTimeout as pause } from "node:timers/promises";

// Host only. Keep recipient details and checkout links off the routing bus.
export async function printSandbox({
  origin,
  key,
  clientId,
  email,
  address,
  color,
}) {
  if (
    !["red", "yellow", "orange"].includes(color) ||
    !(
      origin === "https://sandbox.printwithpoppy.com" ||
      (new URL(origin).hostname === "127.0.0.1" &&
        new URL(origin).origin === origin &&
        origin.startsWith("https://"))
    )
  )
    throw Error("Invalid simulator");
  const config = await (
    await fetch(origin + "/api/config", {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    })
  ).json();
  if (
    config.environment !== "agent-sandbox" ||
    config.origin !== origin ||
    config.mode !== "demo" ||
    config.liveOrdersEnabled ||
    config.httpOrderingEnabled
  )
    throw Error("Simulation required");
  if (
    origin !== "https://sandbox.printwithpoppy.com" &&
    (config.sandboxEmailDelivery || !email.endsWith("@example.com"))
  )
    throw Error("Use synthetic data");
  const url = origin + "/api/orders",
    sample = origin + "/api/photos/samples";
  const company = {
    origin,
    description: origin + "/openapi.json",
    pinnedVersion: "0.4",
  };
  const client = await connect({
    ...company,
    key,
    clientId,
    apis: [url],
    proposals: [url],
    staging: [sample],
    extensions: ["operations"],
    sandboxOrder: true,
  });
  const image = await (await client.stage(sample, { color })).json();
  const photoId = image.photoId ?? image.id;
  if (!photoId) throw Error("Missing sample");
  const body = JSON.stringify({
    items: [{ photoId, quantity: 1 }],
    email,
    address,
  });
  const load = () => client.quote(url, body);
  const first = poppyOffer(await load());
  const t = first.terms;
  if (
    !Number.isSafeInteger(t.total) ||
    t.currency !== "USD" ||
    t.payment?.amountUnit !== "major" ||
    t.payment.amount !== (t.total / 100).toFixed(2) ||
    t.payment.currency !== "USD"
  )
    throw Error("Invalid price");
  const terms = {
    merchant: "Print with Poppy Sandbox",
    item: color + " poppy 4x6 x1",
    total_minor: t.total,
    currency: "USD",
    payment_method: "simulation",
    fulfillment: "No physical shipment",
    cancellation: "Not guaranteed after checkout",
    recurring: false,
    quote: hash(JSON.stringify(first)),
  };
  let consumed = false;
  async function quote() {
    if (
      consumed ||
      Date.parse(first.expires_at) <= Date.now() ||
      !same(first, poppyOffer(await load()))
    )
      throw Error("Fresh approval required");
    return structuredClone(terms);
  }
  async function commit({ terms: approved, approved_at, revision }) {
    if (consumed || !same(approved, terms)) throw Error("Proposal changed");
    consumed = true;
    const binding = client.operation({
      operationId: first.operation_id,
      url,
      method: "POST",
      load,
      body,
      receipt: async (r) => {
        if (![200, 201].includes(r.status)) throw Error("Order refused");
        let order = await r.json();
        const id = order.id;
        if (typeof id !== "string" || !/^[-\w]{1,100}$/.test(id))
          throw Error("Invalid receipt");
        const poll = async (predicate) => {
          for (let i = 0; i < 30; i++) {
            if (order.id !== id) throw Error("Order changed");
            if (predicate(order)) return;
            await pause(500);
            order = await (await client.sandboxOrderStatus(id)).json();
          }
          throw Error("Check order state");
        };
        await poll((o) => !!o.checkoutUrl);
        if (Date.parse(first.expires_at) <= Date.now())
          throw Error("Expired checkout");
        await client.sandboxOrderStatus(id, true);
        await poll((o) => o.status === "printing");
        return "Sandbox paid " + id + " printing";
      },
    });
    const pre = await binding.preflight({
      company_operation: first.operation_id,
    });
    if (
      pre.terms.company_revision !== first.revision ||
      pre.terms.company_expiry !== first.expires_at ||
      !same(first, poppyOffer(await load()))
    )
      throw Error("Quote changed");
    return binding.execute(pre.terms, { approved_at, revision });
  }
  return {
    company,
    summary: first.summary,
    terms: structuredClone(terms),
    adapters: [
      {
        path: "/api/sandbox/orders/{id}/pay",
        method: "post",
        operationId: "simulatePayment",
        connector: "photos",
        effect: "payment",
        account: "simulated",
        ready: true,
        quote,
        commit,
      },
    ],
  };
}
