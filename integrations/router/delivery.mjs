// The home adapter maps operation_id to a stored conversation. No chat or
// callback address is accepted from model input. At-least-once delivery.
export function scheduleDelivery(state, now) {
  for (const x of state.operations ?? []) {
    if (!x.destination || x.notice) continue;
    if (
      [
        "completed",
        "failed",
        "uncertain",
        "expired",
        "denied",
        "revoked",
      ].includes(x.status)
    )
      x.notice = { due: now, attempt: 0 };
  }
}
export function takeDelivery(state, now) {
  const x = state.operations?.find((x) => x.notice?.due <= now);
  if (!x) return;
  const { operation_id, revision, status, receipt, destination, hosted } = x;
  const attempt = ++x.notice.attempt;
  x.notice.due = attempt < 7 ? now + 5000 * 2 ** attempt : null;
  if (attempt >= 7) delete x.notice.due;
  return {
    destination,
    hosted,
    attempt,
    event: { operation_id, revision, status, receipt },
  };
}
export function delivered(state, { event, attempt }) {
  const x = state.operations?.find(
    (x) =>
      x.operation_id === event.operation_id && x.revision === event.revision,
  );
  if (x?.notice?.attempt === attempt) x.notice = { sent: true };
}
export async function sendDelivery(
  { destination, hosted, event },
  grants,
  env,
) {
  const route = grants.find(
    (r) =>
      r.enabled &&
      r.personal &&
      r.hosted &&
      r.receiver === hosted &&
      r.delivery?.id === destination,
  );
  if (!route) return false;
  const { url, secret } = route.delivery;
  const key = env[secret];
  if (
    !/^https:\/\/[a-z0-9.-]+\/[a-z0-9_./-]+$/i.test(url) ||
    typeof key !== "string" ||
    key.length < 32
  )
    return false;
  const bytes = new TextEncoder();
  const body = JSON.stringify(event),
    stamp = String(Date.now());
  const k = await crypto.subtle.importKey(
    "raw",
    bytes.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    k,
    bytes.encode(stamp + "." + body),
  );
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "ACP-Timestamp": stamp,
      "ACP-Signature": btoa(String.fromCharCode(...new Uint8Array(mac))),
      "Idempotency-Key": event.revision,
    },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
  });
  return response.ok;
}

// Mount on a trusted HTTPS host. resolve() reads a mapping created by the
// authenticated home integration before prepare. appendOnce() must persist
// the revision and message in one transaction, including inline responses.
export async function receiveDelivery(
  request,
  { secret, resolve, appendOnce },
  now = Date.now(),
) {
  const reject = () => new Response(null, { status: 403 });
  const stamp = request.headers.get("ACP-Timestamp");
  const sig = request.headers.get("ACP-Signature");
  if (
    request.method !== "POST" ||
    typeof secret !== "string" ||
    secret.length < 32 ||
    !/^\d{13}$/.test(stamp) ||
    Math.abs(now - Number(stamp)) > 300000 ||
    !/^[A-Za-z0-9+/]{43}=$/.test(sig)
  )
    return reject();
  const body = await request.text();
  if (body.length > 10000) return reject();
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      key,
      Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)),
      bytes.encode(stamp + "." + body),
    ))
  )
    return reject();
  const event = JSON.parse(body);
  if (
    !event?.revision ||
    request.headers.get("Idempotency-Key") !== event.revision ||
    !event.operation_id
  )
    return reject();
  const thread = await resolve(event.operation_id);
  if (!thread) return reject();
  await appendOnce(thread, event.revision, event);
  return new Response(null, { status: 204 });
}
