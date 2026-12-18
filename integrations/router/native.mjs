// Portable HTTPS binding for the SDK's ACP wire codec. Each grant identifies
// one trusted origin and one read skill, never a card-supplied destination.
import {
  check,
  decode,
  encode,
  exact,
  EXTENSION,
  fresh,
  LIMIT,
  parseOffer,
  proposal,
  reply,
  result,
  skills,
} from "../../site/engine/wire.js";

const mime = "application/a2a+json";
const spent = new Map();

// Local replay protection complements the provider's atomic one-use check.
function claim(origin, offer) {
  const now = Date.now();
  for (const [key, until] of spent) if (until <= now) spent.delete(key);
  const key = origin + "/" + offer.offerId;
  check(fresh(offer) && !spent.has(key) && spent.size < 4096);
  spent.set(key, now + 120000);
}

async function receive(response, expected) {
  const headers = response.headers;
  const type =
    /^([^ \t;]+)(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/i.exec(
      headers.get("content-type") || "",
    );
  const size = headers.get("content-length");
  check(
    response.status === 200 &&
      !response.redirected &&
      type?.[1].toLowerCase() === expected,
  );
  check((headers.get("content-encoding") ?? "identity") === "identity");
  check(size === null || (/^\d+$/.test(size) && Number(size) <= LIMIT));
  const bytes = new Uint8Array(size === null ? LIMIT : Number(size));
  let offset = 0;
  for await (const chunk of response.body) {
    check(offset + chunk.byteLength <= bytes.length);
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  check(size === null || offset === bytes.length);
  return decode(bytes.subarray(0, offset));
}

export async function callNative(route, subject, env = {}) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 30000);
  try {
    const { url: origin, skill, secret, argument = "query" } = route;
    const url = new URL(origin);
    check(
      url.origin === origin &&
        url.protocol === "https:" &&
        !url.port &&
        /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname) &&
        !/\.(localhost|local|internal|home|lan|localdomain|arpa|onion|nip\.io|sslip\.io)$/.test(
          url.hostname,
        ),
    );
    check(route.effect === undefined || route.effect === "read");
    check(
      typeof secret === "string" &&
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(secret) &&
        Object.hasOwn(env, secret),
    );
    const token = env[secret];
    check(
      typeof token === "string" &&
        token.length <= 4096 &&
        /^[a-zA-Z0-9._~+/-]{16,}={0,2}$/.test(token),
    );
    check(
      typeof subject === "string" &&
        subject.trim() &&
        subject.length <= 2048 &&
        typeof argument === "string" &&
        /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(argument),
    );
    const desired = proposal(skill, { locale: route.locale });
    const options = { redirect: "manual", signal: controller.signal };
    const card = await fetch(origin + "/.well-known/agent-card.json", {
      ...options,
      method: "GET",
      headers: { Accept: "application/json", "Accept-Encoding": "identity" },
    });
    check(
      skills(await receive(card, "application/json"), origin).includes(skill),
    );

    async function send(data) {
      const { id, body } = encode(data);
      const response = await fetch(origin + "/acp/message:send", {
        ...options,
        method: "POST",
        body,
        headers: {
          Accept: mime,
          "Content-Type": mime,
          "Accept-Encoding": "identity",
          "A2A-Version": "1.0",
          "A2A-Extensions": EXTENSION,
          Authorization: "Bearer " + token,
        },
      });
      return reply(await receive(response, mime), id);
    }

    const offer = parseOffer(await send(desired), desired);
    check(typeof offer !== "string" && offer.requiredContext.length === 0);
    claim(origin, offer);
    const output = result(
      await send({
        op: "accept",
        offerId: offer.offerId,
        input: { [argument]: subject },
        context: {},
      }),
      offer,
    );
    const key = Object.hasOwn(output, "text") ? "text" : "value";
    exact(output, [key]);
    const text = output[key];
    check(
      typeof text === "string" &&
        text.trim() &&
        !text.includes(token) &&
        !/[\p{Bidi_Control}\0]/u.test(text) &&
        new TextEncoder().encode(text).length <= 6144,
    );
    return { text, source: origin };
  } catch {
    // A lost acceptance may have executed. Never retry or relay diagnostics.
    throw new Error("ACP provider unavailable");
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}
