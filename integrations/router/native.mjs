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

export async function receive(response, expected) {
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

export async function callNative(route, subject, env = {}, choose, taskHost) {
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
    const desired = proposal(skill, {
      locale: route.locale,
      maxEtaMs: route.maxEtaMs,
      maxPriceMicros: route.maxPriceMicros,
      maxRetentionSeconds: route.maxRetentionSeconds,
    });
    const options = { redirect: "manual", signal: controller.signal };
    const card = await fetch(origin + "/.well-known/agent-card.json", {
      ...options,
      method: "GET",
      headers: { Accept: "application/json", "Accept-Encoding": "identity" },
    });
    check(
      skills(await receive(card, "application/json"), origin).includes(skill),
    );

    let pendingTask, reservation;
    async function send(data) {
      const { id, body } = encode(data);
      if (taskHost && data.op === "accept") {
        reservation = {
          origin,
          principal: taskHost.principal,
          offer,
          acceptId: id,
        };
        await taskHost.runtime.reserve(reservation, taskHost.thread);
      }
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
      const envelope = await receive(response, mime);
      if (taskHost && data.op === "accept" && envelope.task) {
        exact(envelope, ["task"]);
        const job = await taskHost.runtime.attach(
          reservation,
          envelope.task,
          taskHost.thread,
          true,
        );
        pendingTask = job;
        return null;
      }
      return reply(envelope, id);
    }

    const offer = parseOffer(await send(desired), desired);
    check(typeof offer !== "string" && offer.requiredContext.length === 0);
    if (choose && !(await choose(offer))) return null;
    claim(origin, offer);
    const response = await send({
      op: "accept",
      offerId: offer.offerId,
      input: { [argument]: subject },
      context: {},
    });
    if (pendingTask) return { status: "pending", job: pendingTask };
    const output = result(response, offer);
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
    if (reservation)
      await taskHost.runtime.inline(reservation, taskHost.thread);
    return { text, source: origin };
  } catch {
    // A lost acceptance may have executed. Never retry or relay diagnostics.
    throw new Error("ACP provider unavailable");
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}

// A trusted adapter translates fresh provider terms to the existing ACP data
// contract. Neither the subject nor the destination is part of discovery.
async function callQuoted(route, subject, env, choose) {
  if (route.transport === "acp") return callNative(route, subject, env, choose);
  const origin = new URL(route.url);
  check(origin.protocol === "https:" && origin.origin === route.url);
  const desired = proposal(route.skill, { ...route, effect: "read" });
  const signal = AbortSignal.timeout(30000);
  const requestId = crypto.randomUUID();
  const data = structuredClone(
    await route.quoteAdapter({ ...desired, messageId: requestId }, signal),
  );
  check(data.inReplyTo === requestId);
  const offer = parseOffer(data, desired);
  check(typeof offer !== "string" && !offer.requiredContext.length);
  if (!(await choose(offer))) return null;
  signal.throwIfAborted();
  claim(route.url, offer);
  const messageId = crypto.randomUUID();
  const response = await route.acceptAdapter(
    {
      op: "accept",
      messageId,
      offerId: offer.offerId,
      input: { [route.argument ?? "query"]: subject },
      context: {},
    },
    signal,
  );
  check(response.inReplyTo === messageId);
  const output = result(response, offer);
  exact(output, ["text"]);
  check(
    typeof output.text === "string" &&
      output.text.trim() &&
      !/[\p{Bidi_Control}\0]/u.test(output.text) &&
      new TextEncoder().encode(output.text).length <= 6144,
  );
  return { text: output.text, source: route.url };
}

// No subject leaves this process until one valid quote wins the ballot.
export async function compete(routes, subject, env, budgetMs = 3000) {
  const native = routes.filter((r) => r.transport === "acp");
  if (
    !routes.length ||
    routes.length > 12 ||
    new Set(routes.map((r) => r.url)).size !== routes.length ||
    new Set(native.map((r) => env[r.secret])).size !== native.length ||
    routes.some(
      (r) =>
        (r.transport !== "acp" &&
          !(
            ["a2a", "poppy", "mcp"].includes(r.transport) &&
            typeof r.quoteAdapter === "function" &&
            typeof r.acceptAdapter === "function"
          )) ||
        r.effect !== "read" ||
        !r.enabled ||
        r.capability !== routes[0].capability ||
        r.skill !== routes[0].skill ||
        (r.locale ?? "en") !== (routes[0].locale ?? "en"),
    )
  )
    return { status: "unavailable" };
  const quotes = [];
  const ballot = Promise.withResolvers();
  let remaining = routes.length;
  const arrive = () => {
    if (--remaining === 0) ballot.resolve();
  };
  const jobs = routes.map(async (route) => {
    const choice = Promise.withResolvers();
    let arrived = false;
    const completion = callQuoted(route, subject, env, (offer) => {
      arrived = true;
      quotes.push({ route, offer, choice, completion });
      arrive();
      return choice.promise;
    })
      .catch(() => null)
      .finally(() => {
        if (!arrived) arrive();
      });
    return choice;
  });
  const choices = await Promise.all(jobs);
  const timer = setTimeout(ballot.resolve, budgetMs);
  await ballot.promise;
  clearTimeout(timer);
  const [winner] = quotes
    .filter((q) => fresh(q.offer))
    .sort(
      (a, b) =>
        a.offer.priceMicros - b.offer.priceMicros ||
        a.offer.retentionSeconds - b.offer.retentionSeconds ||
        a.offer.etaMs - b.offer.etaMs ||
        (b.route.priority ?? 0) - (a.route.priority ?? 0) ||
        a.route.provider.localeCompare(b.route.provider),
    );
  for (const choice of choices) choice.resolve(choice === winner?.choice);
  if (!winner) return { status: "unavailable" };
  const output = await winner.completion;
  const { priceMicros, retentionSeconds, etaMs } = winner.offer;
  return {
    status: output ? "completed" : "uncertain",
    provider: winner.route.provider,
    termsSource: winner.route.transport === "acp" ? "native" : "adapter",
    negotiated: { priceMicros, retentionSeconds, etaMs },
    ...(output && { answer: output.text, source: output.source }),
  };
}
