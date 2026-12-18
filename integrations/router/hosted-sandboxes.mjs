// Explicit opt-in fixtures for external sandbox deployments. No real data.
import { same } from "./operations.mjs";
const booking = "https://restful-booker.herokuapp.com/booking";
const price = { type: "integer", minimum: 1, maximum: 1000000 };
const day = { type: "string", format: "date" };
function amount(n) {
  return Number.isSafeInteger(n) && n >= price.minimum && n <= price.maximum;
}
function date(x) {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const t = Date.parse(x + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().startsWith(x);
}
function orderFor(t) {
  return {
    firstname: "ACP",
    lastname: "Example",
    totalprice: t.total_minor,
    depositpaid: false,
    bookingdates: {
      checkin: t.start.slice(0, 10),
      checkout: t.end.slice(0, 10),
    },
  };
}
const request = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(9000),
  });
  if (response.status >= 300 && response.status < 400)
    throw Error("Unexpected redirect");
  return response;
};
const post = (url, data, headers) =>
  request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Accept: "application/json",
      ...headers,
    },
    body: JSON.stringify(data),
  });
function matches(b, order) {
  return (
    b &&
    Object.keys(order).every((k) => Object.hasOwn(b, k) && same(b[k], order[k]))
  );
}
export const booker = {
  binding: {
    account: "simulated",
    connector: "rooms",
    action: "reserve_test_stay",
    version: "dates2",
    effect: "reservation",
  },
  input: {
    type: "object",
    additionalProperties: false,
    properties: {
      checkin: day,
      checkout: day,
      total_minor: {
        ...price,
        description: "Unitless test price, no currency conversion",
      },
    },
    required: ["checkin", "checkout", "total_minor"],
  },
  quote({ checkin, checkout, total_minor }) {
    if (!date(checkin) || !date(checkout) || !amount(total_minor)) return;
    const nights = (Date.parse(checkout) - Date.parse(checkin)) / 86400000;
    if (nights < 1 || nights > 365) return;
    return {
      service: "ACP Example, test stay (no currency)",
      location: "Restful Booker sandbox",
      start: checkin + "T00:00:00Z",
      end: checkout + "T00:00:00Z",
      quantity: nights,
      total_minor,
      currency: "XXX",
      cancellation: "Synthetic record only, no deposit or charge",
    };
  },
  async submit({ expires, terms }) {
    const order = orderFor(terms);
    if (Date.now() >= expires) return false;
    const res = await post(booking, order);
    const value = await res.json();
    if (
      res.ok &&
      matches(value.booking, order) &&
      Number.isSafeInteger(value.bookingid) &&
      value.bookingid > 0
    )
      return String(value.bookingid);
  },
  async lookup({ terms }, ref) {
    const order = orderFor(terms);
    if (!/^[0-9]+$/.test(ref)) return;
    const res = await request(booking + "/" + ref, {
      headers: { accept: "application/json" },
    });
    if (res.ok && matches(await res.json(), order))
      return (
        "Restful Booker sandbox reservation " +
        ref +
        " confirmed " +
        order.bookingdates.checkin +
        " to " +
        order.bookingdates.checkout +
        ", test price " +
        order.totalprice +
        ", no charge"
      );
  },
};
const origin = "https://secure.snd.payu.com",
  pos = "300746";
async function auth(env) {
  const r = await request(origin + "/pl/standard/user/oauth/authorize", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: pos,
      client_secret: env.PAYU_TEST_POS_SECRET,
    }),
  });
  const token = (await r.json()).access_token;
  if (!r.ok || !token) throw Error("Sandbox OAuth unavailable");
  return { Authorization: "Bearer " + token };
}
export const payu = {
  binding: {
    connector: "payments",
    effect: "payment",
    account: "simulated",
    action: "pay_test_item",
    version: "amount2",
  },
  input: {
    type: "object",
    additionalProperties: false,
    properties: {
      total_minor: {
        ...price,
        description:
          "PLN in grosz (multiply by 100), one ACP test item via PayU sandbox BLIK",
      },
    },
    required: ["total_minor"],
  },
  quote({ total_minor }) {
    if (!amount(total_minor)) return;
    return {
      merchant: "PayU Sandbox POS 300746",
      item: "ACP test item x1",
      currency: "PLN",
      total_minor,
      payment_method: "BLIK sandbox simulation",
      recurring: false,
      fulfillment: "No shipment or service",
      cancellation: "Sandbox only, no funds transferred",
    };
  },
  async submit({ env, revision, expires, terms }) {
    const headers = await auth(env).catch(() => null);
    if (!headers || Date.now() >= expires) return false;
    const totalAmount = String(terms.total_minor);
    const r = await post(
      origin + "/api/v2_1/orders",
      {
        buyer: {
          email: "acp-sandbox@example.com",
          firstName: "Sandbox",
          lastName: "Example",
          language: "en",
        },
        currencyCode: terms.currency,
        totalAmount,
        description: terms.item,
        extOrderId: "ACP-" + revision,
        customerIp: "127.0.0.1",
        merchantPosId: pos,
        products: [{ name: terms.item, unitPrice: totalAmount, quantity: "1" }],
        payMethods: {
          payMethod: { type: "BLIK_AUTHORIZATION_CODE", value: "777654" },
        },
      },
      headers,
    );
    const data = await r.json();
    if (
      r.status === 400 &&
      !data.orderId &&
      data.status?.statusCode === "ERROR_VALUE_MISSING"
    )
      return false;
    if (
      r.ok &&
      typeof data.orderId === "string" &&
      /^[a-zA-Z0-9_-]{5,80}$/.test(data.orderId)
    )
      return data.orderId;
  },
  async lookup({ env, revision, terms }, ref) {
    if (!/^[a-zA-Z0-9_-]{5,80}$/.test(ref)) return;
    const r = await request(origin + "/api/v2_1/orders/" + ref, {
      headers: await auth(env),
    });
    if (!r.ok) return null;
    const o = (await r.json()).orders?.[0];
    if (
      !o ||
      o.orderId !== ref ||
      o.extOrderId !== "ACP-" + revision ||
      o.currencyCode !== terms.currency ||
      String(o.totalAmount) !== String(terms.total_minor) ||
      String(o.merchantPosId) !== pos
    )
      return;
    if (o.status === "COMPLETED")
      return (
        "PayU sandbox " +
        ref +
        " COMPLETED " +
        (terms.total_minor / 100).toFixed(2) +
        " PLN simulated, no charge"
      );
    if (o.status === "CANCELED") return false;
    return null;
  },
};
