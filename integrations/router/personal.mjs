// Single-owner installations only. Inventory is not authority.
const label = /^[a-z][a-z0-9_]{0,39}$/;
export function inventory(tools) {
  if (!Array.isArray(tools) || tools.length > 32) return null;
  const items = [];
  for (const t of tools) {
    if (
      !t ||
      typeof t !== "object" ||
      Object.keys(t).length !== 5 ||
      t.effect !== "read" ||
      !["count", "summary"].includes(t.output) ||
      ![t.account, t.connector, t.action].every(
        (v) => typeof v === "string" && label.test(v),
      )
    )
      return null;
    const { account, connector, action, output } = t;
    const id = [account, connector, action, output].join(".");
    if (items.some((x) => x.id === id)) return null;
    items.push({ id, account, connector, action, output });
  }
  return items;
}

// Only the owner can promote a fresh observation. Keep these separate from
// receiver-pushed inventory, which has its own identifiers and lifecycle.
export function expireObserved(state, now) {
  if (now - (state.observations?.updated ?? 0) < 86400000) return;
  const stale = new Set(
    state.items?.filter((t) => t.source === "observed").map((t) => t.key),
  );
  if (!stale.size) return;
  state.items = state.items.filter((t) => !stale.has(t.key));
  state.jobs = state.jobs.filter((j) => !stale.has(j.privateKey));
}

export function personal(state, op, data, now) {
  const items = (state.items ??= []);
  const jobs = state.jobs;
  if (op === "listObserved") {
    const o = state.observations;
    const t = o?.tools.find(
      (x) => x.connector === data.connector && x.action === data.action,
    );
    if (
      !t ||
      o.revision !== data.revision ||
      now - o.updated >= 86400000 ||
      t.state !== "connected" ||
      t.effect !== "read" ||
      items.some((x) => x.connector === t.connector && x.action === t.action)
    )
      return { status: "unavailable" };
    const id = "observed:" + t.connector + "/" + t.action;
    items.push({
      id,
      account: "current",
      connector: t.connector,
      action: t.action,
      source: "observed",
      output: "summary",
      key: crypto.randomUUID(),
      visible: true,
    });
    return { status: "listed" };
  }
  if (op === "inventory") {
    state.items = data.items.map(
      (item) =>
        items.find((x) => x.id === item.id) ?? {
          ...item,
          key: crypto.randomUUID(),
          visible: false,
        },
    );
    state.items.push(
      ...items.filter(
        (x) =>
          x.source === "observed" &&
          !data.items.some(
            (t) => t.connector === x.connector && t.action === x.action,
          ),
      ),
    );
    state.jobs = jobs.filter(
      (j) => !j.privateKey || state.items.some((x) => x.key === j.privateKey),
    );
    return { count: state.items.length };
  }
  if (op === "inspect")
    return {
      items,
      requests: jobs
        .filter((j) => j.privateKey)
        .map(({ job, subject, privateKey, status, expires }) => ({
          job,
          subject,
          key: privateKey,
          status,
          expires,
        })),
    };
  if (op === "published") return items.filter((t) => t.visible);
  const item = items.find((x) => x.key === data.key);
  if (!item) return { status: "unavailable" };
  if (op === "publish" || op === "withdraw") {
    item.visible = op === "publish";
    if (!item.visible) {
      state.jobs = jobs.filter((j) => j.privateKey !== item.key);
      if (item.source === "observed")
        state.items = items.filter((t) => t !== item);
      else item.key = crypto.randomUUID();
    }
    return { status: op };
  }
  if (!item.visible) return { status: "unavailable" };
  if (op === "request") {
    if (jobs.length >= 12) return { status: "busy" };
    const job = crypto.randomUUID();
    jobs.push({
      job,
      privateKey: item.key,
      subject: data.subject,
      event: crypto.randomUUID(),
      status: "approval_required",
      expires: now + 600000,
    });
    return { job, status: "approval_required" };
  }
  const j = jobs.find((j) => j.job === data.job && j.privateKey === item.key);
  if (!j || j.status !== "approval_required") return { status: "conflict" };
  if (op === "deny") {
    state.jobs = jobs.filter((x) => x !== j);
    return { status: "denied" };
  }
  if (op !== "approve") throw Error();
  j.status = "queued";
  j.queuedAt = now;
  return { job: j.job, status: "queued", notify: true };
}
