// Provider-side adapter. The trigger never supplies a task or a callback URL.
// On hosts with secure HTTP access, claim before invoking any model.
const uuid = (x) =>
  typeof x === "string" &&
  x.length === 36 &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    x,
  );
const check = (ok) => {
  if (!ok) throw Error("Invalid inbox exchange");
};
function pinned(origin) {
  check(
    typeof origin === "string" &&
      /^https:\/\/[a-z0-9.-]+$/.test(origin) &&
      new URL(origin).origin === origin,
  );
}
async function eventOf(response) {
  check(response.status === 200 && !response.redirected);
  const data = await response.json();
  check(
    data &&
      Object.keys(data).length === 1 &&
      (data.event === null || uuid(data.event)),
  );
  return data.event;
}

// For isolated action runners without access to the credential vault.
// reserve must perform atomic insert-if-absent in durable storage.
export function wakeAction({ origin, watch, reserve, spawn, request = fetch }) {
  pinned(origin);
  check(typeof watch === "string" && /^[a-f0-9]{32}$/.test(watch));
  return async () => {
    const event = await eventOf(
      await request(origin + "/watch/" + watch, {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }),
    );
    if (!event) return "idle";
    if ((await reserve(event)) !== true) return "duplicate";
    await spawn(event);
    return "dispatched";
  };
}

export function eventReceiver({
  origin,
  key,
  handlers,
  secret,
  request = fetch,
}) {
  pinned(origin);
  check(typeof key === "string" && /^[a-f0-9]{64}$/.test(key));
  const allowed = new Map(Object.entries(handlers));
  async function call(path, data) {
    const r = await request(origin + path, {
      method: data ? "POST" : "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      ...(data && { body: JSON.stringify(data) }),
    });
    check(r.ok && !r.redirected);
    return r;
  }
  async function consume(event) {
    check(uuid(event));
    const item = await (await call("/claim", { event })).json();
    if (item.status === "empty") return "empty";
    check(
      uuid(item.job) &&
        Number.isSafeInteger(item.expires) &&
        item.expires > Date.now(),
    );
    const handler = allowed.get(item.capability);
    let answer = "unavailable";
    if (!item.personal && typeof item.subject === "string" && handler) {
      try {
        if (handler.accept(item.subject) === true) {
          const output = await handler.run(item.subject, {
            id: item.job,
            expires: item.expires,
          });
          if (
            typeof output === "string" &&
            output.trim() &&
            output.length <= 600 &&
            !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(output)
          )
            answer = output;
        }
      } catch {
        /* Do not put local errors on the wire. */
      }
    }
    check(Date.now() < item.expires);
    const result = await (
      await call("/complete", { job: item.job, answer })
    ).json();
    check(["completed", "unavailable"].includes(result.status));
    return result.status;
  }
  async function checkInbox() {
    const event = await eventOf(await call("/pending"));
    return event ? consume(event) : "idle";
  }
  async function webhook(req, enqueue) {
    if (
      req.method !== "POST" ||
      typeof secret !== "string" ||
      !/^[!-~]{16,512}$/.test(secret) ||
      secret === key ||
      req.headers.get("X-Webhook-Secret") !== secret
    )
      return new Response(null, { status: 403 });
    // Supply a provider-owned durable queue. Never trust a webhook body.
    await enqueue("pending");
    return new Response(null, { status: 202 });
  }
  return { checkInbox, consume, webhook };
}
