import { operations } from "./operations.mjs";
import { observe } from "./observation.mjs";
import { personal, expireObserved } from "./personal.mjs";
// The transaction boundary belongs to the store, never to a client's HTTP session.
const lifetime = 600_000;
const limit = 12;
const uuid = () => crypto.randomUUID();

function validAnswer(kind, subject, answer) {
  if (
    typeof answer !== "string" ||
    !answer.trim() ||
    answer.length > 600 ||
    /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(answer)
  )
    return false;
  if (answer === "unavailable") return true;
  if (kind !== "threads") return kind === "plain";
  const match =
    /^https:\/\/(?:www\.)?threads\.com\/(@[a-z0-9_.]+)\/post\/[a-z0-9_-]{5,32}(?: (?!.*(?:https?:|www\.)).{1,440})?$/i.exec(
      answer,
    );
  return match && match[1].toLowerCase() === subject.toLowerCase();
}

export function transition(
  state,
  op,
  data = {},
  now = Date.now(),
  limits = {},
) {
  state.jobs = state.jobs.filter((item) => item.expires > now);
  expireObserved(state, now);
  if (op.startsWith("ops:"))
    return operations(state, op.slice(4), data, now, limits);
  if (op === "collect" && state.operations)
    operations(state, "inspect", {}, now);
  const jobs = state.jobs;
  if (op.startsWith("observe:")) return observe(state, op.slice(8), data, now);
  if (op.startsWith("personal:"))
    return personal(state, op.slice(9), data, now);
  if (op === "advertise") {
    state.catalog = data.names;
    return { count: state.catalog.length };
  }
  if (op === "catalog") return state.catalog ?? [];
  if (op === "collect") return {};
  const next = jobs.find((item) => item.status === "queued");
  if (op === "watch") return { event: next?.event ?? null };
  if (op === "enqueue") {
    if (data.action && !state.catalog?.includes(data.action))
      return { status: "unavailable" };
    const prior = jobs.find(
      (item) =>
        !item.privateKey &&
        item.subject === data.subject &&
        item.action === data.action &&
        (!item.completed || item.completed + 30_000 > now),
    );
    if (prior) return { job: prior.job };
    if (jobs.length >= (limits.jobs ?? limit)) return { status: "busy" };
    const job = uuid();
    jobs.push({
      job,
      subject: data.subject,
      ...(data.action && { action: data.action }),
      status: "queued",
      queuedAt: now,
      event: uuid(),
      expires: now + lifetime,
    });
    return { job, ...(data.notify && { notify: true }) };
  }
  if (op === "claim") {
    if (!next || (data.event !== undefined && next.event !== data.event))
      return { status: "empty" };
    next.status = "claimed";
    return {
      ...(next.privateKey && {
        personal: state.items.find((x) => x.key === next.privateKey),
      }),
      ...(next.action && { action: next.action }),
      job: next.job,
      subject: next.subject,
      expires: next.expires,
    };
  }
  const item = jobs.find((j) => j.job === data.job);
  if (!item) return { status: "expired" };
  if (op === "complete") {
    if (item.status !== "claimed") return { status: "conflict" };
    const scope =
      item.privateKey &&
      state.items?.find((x) => x.visible && x.key === item.privateKey);
    if (
      item.privateKey &&
      (!scope ||
        (scope.output === "count" &&
          data.answer !== "unavailable" &&
          !/^(0|[1-9][0-9]{0,8})$/.test(data.answer)))
    )
      return { status: "invalid" };
    if (
      !validAnswer(scope ? "plain" : data.validate, item.subject, data.answer)
    )
      return { status: "invalid" };
    item.completed = now;
    item.status = data.answer === "unavailable" ? "unavailable" : "completed";
    if (item.status === "completed") item.answer = data.answer;
    return { status: item.status };
  }
  if (op === "result") {
    const { job, status, answer } = item;
    if (status === "completed") {
      if (item.privateKey) state.jobs = jobs.filter((j) => j !== item);
      return { job, status, answer };
    }
    if (status === "approval_required") return { job, status };
    if (status === "unavailable") return { job, status };
    if (status === "queued" && now - item.queuedAt >= 90000)
      return {
        job,
        status: "pending",
        delivery: "delayed",
        expires: item.expires,
        instruction:
          "Report the delay. Keep polling this job only. Do not resend or switch providers.",
      };
    return { job, status: "pending" };
  }
  throw new Error("Unsupported operation");
}
