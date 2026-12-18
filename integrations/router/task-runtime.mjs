// Optional host profile. SSE and push are wake-ups, never trusted results.
import { bindTask } from "./task.mjs";
import { receive } from "./native.mjs";
import { check, EXTENSION, LIMIT, decode } from "../../site/engine/wire.js";
import { timingSafeEqual, createHash } from "node:crypto";
const mime = "application/a2a+json";
const digest = (s) => createHash("sha256").update(s).digest();
const active = (state) =>
  ["TASK_STATE_WORKING", "TASK_STATE_SUBMITTED"].includes(state);
function safeId(value) {
  check(
    typeof value === "string" &&
      /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,255}$/.test(value),
  );
}
function endpoint(binding, id, local) {
  const url = new URL(binding.origin);
  safeId(id);
  check(
    url.origin === binding.origin &&
      (url.protocol === "https:" ||
        (local && url.protocol === "http:" && url.hostname === "127.0.0.1")),
  );
  return binding.origin + "/tasks/" + encodeURIComponent(id);
}
async function notification(response, id, contextId) {
  check(
    response.ok &&
      response.headers.get("content-type")?.split(";")[0] ===
        "text/event-stream",
  );
  const reader = response.body.getReader();
  let buffer = "",
    size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      check((size += value.length) <= LIMIT);
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const split = /\r?\n\r?\n/.exec(buffer);
        if (!split) break;
        const block = buffer.slice(0, split.index);
        buffer = buffer.slice(split.index + split[0].length);
        const data = block
          .split(/\r?\n/)
          .filter((s) => s.startsWith("data:"))
          .map((s) => s.slice(5))
          .join("\n");
        if (!data) continue;
        const event = decode(new TextEncoder().encode(data));
        const item = event.task ?? event.statusUpdate ?? event.artifactUpdate;
        check(
          item &&
            (item.taskId ?? item.id) === id &&
            item.contextId === contextId,
        );
        if (!event.task || !active(item.status?.state)) return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export function taskRuntime(queue, { resolve, deliver, loopback = false }) {
  // resolve must re-authorize the exact origin AND principal for every request.
  function reservation({ origin, principal, acceptId, offer }, thread) {
    safeId(acceptId);
    check(
      typeof principal === "string" &&
        principal.length > 0 &&
        typeof thread === "string" &&
        thread.length > 0 &&
        thread.length <= 512,
    );
    return {
      status: "uncertain",
      origin,
      principal,
      acceptId,
      offerId: offer.offerId,
      skill: offer.skill,
      priceMicros: offer.priceMicros,
      thread,
    };
  }
  function reserve(binding, thread) {
    queue.enqueue(binding.acceptId, reservation(binding, thread), false);
  }
  function inline(binding, thread) {
    queue.activate(
      binding.acceptId,
      reservation(binding, thread),
      { status: "inline" },
      false,
    );
  }
  function attach(binding, task, thread, reserved = false) {
    endpoint(binding, task.id, loopback);
    safeId(binding.acceptId);
    check(
      typeof thread === "string" && thread.length > 0 && thread.length <= 512,
    );
    const { initial } = bindTask(binding, task);
    const {
      origin,
      principal,
      acceptId,
      offer: { offerId, skill, priceMicros, effect },
    } = binding;
    const snapshot = {
      id: task.id,
      contextId: task.contextId,
      metadata: { [EXTENSION]: { offerId, acceptId } },
      status: { state: initial.state },
    };
    const body = {
      binding: {
        origin,
        principal,
        acceptId,
        offer: { offerId, skill, priceMicros, effect },
      },
      snapshot,
      thread,
      status: active(initial.state) ? "running" : "delivery",
      ...(!active(initial.state) && { outcome: initial }),
    };
    if (reserved) queue.activate(acceptId, reservation(binding, thread), body);
    else queue.enqueue(acceptId, body);
    return acceptId;
  }
  async function credentials(binding) {
    const auth = await resolve(
      binding.origin,
      binding.principal,
      binding.acceptId,
    );
    check(
      auth?.origin === binding.origin &&
        auth.principal === binding.principal &&
        typeof auth.token === "string" &&
        /^[A-Za-z0-9._~+/=-]{16,4096}$/.test(auth.token),
    );
    return auth;
  }
  async function request(body, action) {
    const { snapshot, binding } = body;
    const { token } = await credentials(binding);
    const stream = action === "subscribe";
    const res = await fetch(
      endpoint(binding, snapshot.id, loopback) +
        (action === "get" ? "" : ":" + action),
      {
        method: action === "get" ? "GET" : "POST",
        redirect: "error",
        signal: AbortSignal.timeout(stream ? 15000 : 8000),
        headers: {
          Authorization: "Bearer " + token,
          "A2A-Version": "1.0",
          "A2A-Extensions": EXTENSION,
          "Accept-Encoding": "identity",
          Accept: stream ? "text/event-stream" : mime,
          ...(action !== "get" && { "Content-Type": mime }),
        },
        ...(action !== "get" && { body: "{}" }),
      },
    );
    if (stream) return notification(res, snapshot.id, snapshot.contextId);
    return receive(res, mime);
  }
  async function step(id, mode = "get") {
    check(["get", "cancel", "subscribe"].includes(mode));
    if (id !== undefined) queue.wake(id);
    const job = queue.take(id);
    if (!job) return "idle";
    const b = job.body;
    try {
      if (b.status === "delivery") {
        await credentials(b.binding);
        const ok = await deliver({
          thread: b.thread,
          idempotencyKey: job.id,
          ...b.outcome,
        });
        check(ok === true);
        queue.commit(job, { status: "delivered" });
        return "delivered";
      }
      const task = bindTask(b.binding, b.snapshot);
      if (mode === "subscribe") await request(b, mode).catch(() => {});
      let snapshot;
      if (mode === "cancel") {
        // Cancellation can race completion. A lost cancellation is never replayed.
        snapshot = await request(b, "cancel").catch(() => null);
      }
      snapshot ??= await request(b, "get");
      const outcome = task.observe(b.binding, snapshot);
      if (active(outcome.state)) {
        b.snapshot.status.state = outcome.state;
        queue.commit(job, { ...b, attempt: 0 }, 2000);
        return "running";
      }
      queue.commit(job, { ...b, status: "delivery", outcome, attempt: 0 }, 0);
      return "delivery";
    } catch {
      const attempt = (b.attempt ?? 0) + 1;
      queue.commit(
        job,
        { ...b, attempt },
        Math.min(60000, 1000 * 2 ** Math.min(6, attempt)),
      );
      return "deferred";
    }
  }
  async function push(id, authorization) {
    const b = queue.read(id);
    if (b?.status !== "running") return false;
    const { pushToken } = await credentials(b.binding);
    if (
      typeof pushToken !== "string" ||
      pushToken.length < 32 ||
      typeof authorization !== "string" ||
      !timingSafeEqual(digest("Bearer " + pushToken), digest(authorization))
    )
      return false;
    queue.wake(id);
    return true;
  }
  async function run(signal) {
    while (!signal.aborted) {
      const result = await step();
      if (result === "idle") await new Promise((r) => setTimeout(r, 500));
    }
  }
  async function webhook(id, request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    // Ignore all event bodies. Fetch authenticated state through the binding.
    await request.body?.cancel().catch(() => {});
    const ok = await push(id, request.headers.get("authorization")).catch(
      () => false,
    );
    return new Response(null, { status: ok ? 202 : 403 });
  }
  return { reserve, inline, attach, step, push, webhook, run };
}
