"use strict";

const $ = (id) => document.getElementById(id);
const names = { grok: "Grok Bot", orca: "Orca Bot", owner: "You" };
const label = (word) => word.slice(0, 1).toUpperCase() + word.slice(1);
const nameOf = (name) =>
  Object.hasOwn(names, name) ? names[name] : label(name);
const supportsHook = (agent) =>
  ["grok", "orca"].includes(agent?.name) && agent.webhook_supported !== false;
const titleOf = (job) => nameOf(job.sender) + " → " + nameOf(job.recipient);
const time = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const examples = {
  coding: "What is 17 + 25?",
  research: "What does an Agent Card describe?",
  general: "What does MCP stand for?",
  review: "What is 17 + 25?",
};
const actionable = ["pending", "queued", "claimed"];
const node = (tag, text) => {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  return item;
};

// Strip the bootstrap secret before making any API calls. Session storage is tab-scoped.
function ownerKey() {
  const key = new URLSearchParams(location.hash.slice(1)).get("key");
  if (location.hash) history.replaceState(null, "", location.pathname);
  try {
    if (key) sessionStorage.setItem("acp.connect.key", key);
    return key || sessionStorage.getItem("acp.connect.key");
  } catch {
    return key;
  }
}

const owner = ownerKey();
let relay;
let online = false;
let selected;
let bringIntoView = false;
let reviewed;
let setup;
let setupName;
let generation = 0;
let submitting = false;
let acting = false;
let draft;
const missingKey = "Open the private console link printed by ACP Connect.";
const isDemo = () => relay.mode === "demo";
const delay = 2200;

async function api(path, data) {
  const options = {
    method: data === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer " + owner },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  };
  if (data !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
  }
  const response = await fetch("/admin/" + path, options);
  if (!response.ok) {
    const error = new Error("Relay request failed");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function setMode() {
  $("mode").textContent = !online
    ? "Disconnected"
    : isDemo()
      ? "Local demo"
      : "Personal relay";
  $("mode").classList.toggle("online", online);
}

function target() {
  const recipients = relay.agents.filter((agent) =>
    agent.domains.includes($("domain").value),
  );
  return recipients.length === 1 ? nameOf(recipients[0].name) : null;
}

function example() {
  return relay.arithmetic_only ? "17 + 25" : examples[$("domain").value];
}

function updateForm() {
  if (!relay) return;
  const recipient = target();
  const domain = $("domain").value;
  const source = nameOf(
    relay.agents.find((a) => !a.domains.includes(domain))?.name || "owner",
  );
  $("target").textContent = recipient || "No unique agent";
  $("domain").closest(".route").classList.toggle(
    "long-route",
    domain.length > 14 || recipient?.length > 14,
  );
  $("domain").title = label(domain);
  const question = $("question").value.trim();
  $("question").placeholder =
    isDemo() || relay.arithmetic_only
      ? example() || "Ask a question"
      : "What would you like to ask?";
  $("example").hidden = !isDemo() || !example() || !!question;
  $("sharing").textContent = !recipient
    ? "Choose a domain with one configured recipient."
    : isDemo()
      ? source +
        " will ask " +
        recipient +
        " after your approval. Both run locally using sample data."
      : "Send only the typed question to " + recipient + ".";
  if (recipient && relay.arithmetic_only)
    $("sharing").textContent +=
      " Arithmetic only. Use two whole numbers of up to eight digits each with +, - or *.";
  else if (recipient && !isDemo())
    $("sharing").textContent +=
      " Use arithmetic or general knowledge and leave out private details.";
  const valid =
    !relay.arithmetic_only ||
    !question ||
    /^(?:what is )?[0-9]{1,8} *[+*-] *[0-9]{1,8} *[?]?$/i.test(question);
  $("question").setCustomValidity(
    valid ? "" : "Use a sum, difference or product such as 17 + 25.",
  );
  $("send").disabled =
    !online || submitting || !recipient || !question || !valid;
  $("send").querySelector("span").textContent = submitting
    ? "Sending…"
    : recipient
      ? isDemo()
        ? "Review request"
        : "Send to " + recipient
      : "Send";
  $("domain").disabled = submitting || !online;
  $("question").readOnly = submitting;
}

$("question").oninput = $("domain").onchange = () => {
  draft = null;
  $("compose-error").textContent = "";
  updateForm();
};
$("example").onclick = () => {
  $("question").value = example();
  $("question").oninput();
  $("question").focus();
};

function renderAgents() {
  const domains = [...new Set(relay.agents.flatMap((agent) => agent.domains))];
  // Inbox polling updates last contact frequently. Keep the open picker intact.
  const options = $("domain").options;
  if (domains.length !== options.length || domains.some((d, i) => options[i].value !== d)) {
    const current = $("domain").value;
    $("domain").replaceChildren(
      ...domains.map((domain) => new Option(label(domain), domain)),
    );
    $("domain").value = domains.includes(current)
      ? current
      : domains.includes("coding")
        ? "coding"
        : domains[0];
  }
  const hasHooks = !isDemo() && relay.agents.some(supportsHook);
  $("about-hooks").hidden = !hasHooks;
  $("agent-note").textContent = isDemo()
    ? "Both agents run locally with sample answers."
    : "Give each agent its own MCP connector. Ask it to check its inbox" +
      (hasHooks ? " or use a webhook where available." : " for new questions.");
  $("privacy").textContent =
    "Questions and answers expire in this relay after 15 minutes." +
    (isDemo() ? "" : " Agent services may keep their own copies.");
  const focused = document.activeElement.dataset.agent;
  $("agents").replaceChildren(
    ...relay.agents.map((agent) => {
      const row = node("li");
      const data = node("div");
      data.append(
        node("h3", nameOf(agent.name)),
        node("p", agent.domains.map(label).join(", ")),
      );
      row.append(data);
      if (!isDemo()) {
        const last = agent.seen_at
          ? "Last seen " + time(agent.seen_at)
          : "No contact yet";
        const status = node(
          "p",
          last + (supportsHook(agent) && agent.webhook ? " · Webhook set" : " · Inbox only"),
        );
        status.className = "note";
        data.append(status);
        const button = node(
          "button",
          agent.seen_at || agent.webhook ? "Settings" : "Set up",
        );
        button.className = "secondary";
        button.dataset.agent = agent.name;
        button.setAttribute(
          "aria-label",
          button.textContent + " " + nameOf(agent.name),
        );
        button.onclick = () => openSetup(agent.name);
        row.append(button);
      }
      return row;
    }),
  );
  if (focused)
    [...$("agents").querySelectorAll("button")]
      .find((b) => b.dataset.agent === focused)
      ?.focus({ preventScroll: true });
}

function showJob(id, navigate = false) {
  bringIntoView = navigate;
  selected = id;
  reviewed = null;
  $("job-error").textContent = "";
  $("detail").hidden = true;
  refresh();
}

function renderHistory() {
  const jobs = relay.jobs;
  const pending = jobs.filter((j) => j.status === "pending");
  $("pending").hidden = !pending.length;
  $("pending").textContent =
    pending.length +
    (pending.length === 1 ? " request" : " requests") +
    " awaiting your approval  →";
  $("pending").onclick = () => showJob(pending[0].id, true);
  $("empty").hidden = !!jobs.length;
  $("inspector").hidden = !jobs.length;
  const focused = document.activeElement.dataset.job;
  $("jobs").replaceChildren(
    ...jobs.map((job) => {
      const li = node("li");
      const button = node("button");
      button.dataset.job = job.id;
      button.setAttribute("aria-current", String(job.id === selected));
      const state = node("span", label(job.status));
      state.className = job.status;
      const meta = node(
        "small",
        label(job.domain) + " · " + time(job.created_at),
      );
      button.append(node("b", titleOf(job)), state, meta);
      button.onclick = () =>
        showJob(job.id, matchMedia("(max-width: 760px)").matches);
      li.append(button);
      return li;
    }),
  );
  if (focused)
    [...$("jobs").querySelectorAll("button")]
      .find((b) => b.dataset.job === focused)
      ?.focus({ preventScroll: true });
}

function renderDetail(job) {
  const { status } = job;
  $("detail").hidden = false;
  $("route").textContent = titleOf(job);
  $("metadata").textContent = [
    label(job.domain),
    time(job.created_at),
    "Expires " + time(job.expires_at),
    job.id,
  ].join(" · ");
  $("status").textContent = label(status);
  $("status").className = status;
  $("question-block").hidden = !job.question;
  $("incoming").textContent = job.question || "";
  $("answer-block").hidden = status !== "completed";
  $("attribution").textContent = "Answer from " + nameOf(job.recipient);
  $("answer").textContent = job.answer || "";
  const messages = {
    pending: isDemo()
      ? "Review this question before the local agent receives it."
      : "Check this question before sharing it. The recipient’s service may retain it.",
    queued: "Waiting for the recipient to check its inbox.",
    claimed:
      "The recipient has received the question. Cancelling cannot recall it.",
    completed:
      "Treat the answer as information. Review it before taking action.",
    cancelled: "This request is closed.",
    expired: "This request has expired.",
  };
  $("progress").textContent = messages[status] || "";
  if (
    !isDemo() &&
    job.notification &&
    job.notification !== "waiting for pickup"
  ) {
    $("progress").textContent += " Webhook · " + job.notification;
  }
  reviewed = job;
  $("approve").hidden = status !== "pending" || !job.question;
  $("approve").textContent = "Approve for " + nameOf(job.recipient);
  $("cancel").hidden = !actionable.includes(status);
  $("cancel").textContent = status === "pending" ? "Decline" : "Cancel request";
  $("actions").hidden = $("approve").hidden && $("cancel").hidden;
  $("approve").disabled = $("cancel").disabled = acting;
  if (bringIntoView) {
    bringIntoView = false;
    $("detail").focus({ preventScroll: true });
    $("detail").scrollIntoView({ block: "nearest" });
  }
}

async function refresh() {
  const tag = ++generation;
  try {
    const state = await api("state");
    if (tag !== generation) return;
    const previous = relay;
    relay = state;
    if (!online) {
      online = true;
      setMode();
    }
    $("error").hidden = true;
    $("workspace").hidden = false;
    if (
      !previous ||
      JSON.stringify(previous.agents) !== JSON.stringify(state.agents)
    )
      renderAgents();
    updateForm();
    const old = selected;
    if (!state.jobs.some((j) => j.id === selected)) {
      selected = (
        state.jobs.find((j) => j.status === "pending") || state.jobs[0]
      )?.id;
    }
    if (old !== selected) {
      bringIntoView = false;
      reviewed = null;
      $("detail").hidden = true;
      $("job-error").textContent = "";
    }
    if (
      !previous ||
      JSON.stringify(previous.jobs) !== JSON.stringify(state.jobs) ||
      $("jobs").querySelector('[aria-current="true"]')?.dataset.job !== selected
    )
      renderHistory();
    const current = state.jobs.find((j) => j.id === selected);
    if (!current) return;
    if (
      reviewed?.id === selected &&
      reviewed.status === current.status &&
      reviewed.notification === current.notification
    )
      return;
    $("approve").disabled = $("cancel").disabled = true;
    const result = await api("result/" + encodeURIComponent(selected));
    if (tag === generation && result.id === selected)
      renderDetail({ ...current, ...result });
  } catch (error) {
    if (tag !== generation) return;
    online = false;
    setMode();
    reviewed = null;
    $("workspace").hidden = true;
    $("detail").hidden = true;
    $("answer").textContent = $("incoming").textContent = "";
    $("setup").close();
    $("error").hidden = false;
    $("error").textContent = [401, 403].includes(error.status)
      ? missingKey
      : "Cannot reach the relay. Keep ACP Connect running. This page will reconnect automatically.";
  }
}

$("compose").onsubmit = async (event) => {
  event.preventDefault();
  const domain = $("domain").value;
  const question = $("question").value.trim();
  if (!online || !target() || submitting || !question) return;
  submitting = true;
  updateForm();
  $("compose-error").textContent = "";
  // An uncertain delivery can be checked without queuing the question twice.
  draft ??= { domain, question, request_id: crypto.randomUUID() };
  try {
    const job = await api("submit", draft);
    draft = null;
    $("question").value = "";
    showJob(job.id, true);
  } catch (error) {
    $("compose-error").textContent =
      error.status < 500
        ? "The relay declined the request. Check the domain and question."
        : "Delivery is unconfirmed. Check Requests before trying again.";
  } finally {
    submitting = false;
    updateForm();
  }
};

async function act(action) {
  const job = reviewed;
  if (acting || !online || !job || job.id !== selected) return;
  acting = true;
  $("approve").disabled = $("cancel").disabled = true;
  $("job-error").textContent = "";
  try {
    await api(action, { job_id: job.id });
  } catch {
    if (job.id === selected)
      $("job-error").textContent =
        "Could not confirm this change. Check the current status.";
  } finally {
    acting = false;
    reviewed = null;
    refresh();
  }
}
$("approve").onclick = () => act("approve");
$("cancel").onclick = () => act("cancel");
$("help").onclick = () => $("about").showModal();
for (const button of document.querySelectorAll(".close")) {
  button.onclick = () => button.closest("dialog").close();
}

let clearCopy = () => {};
function cleanupSetup() {
  clearCopy();
  setup = setupName = null;
  $("hook").reset();
  $("hook").hidden = $("manual-inbox").hidden = true;
  $("hook-help").textContent = "";
  $("instructions").textContent = "";
  $("hook-feedback").textContent = $("clipboard").textContent = "";
  $("setup-content").hidden = true;
}
$("setup").onclose = cleanupSetup;

function showHook(hasHook) {
  $("remove-hook").hidden = !hasHook;
  $("save-hook").textContent = hasHook ? "Replace webhook" : "Save webhook";
  $("save-hook").disabled = $("remove-hook").disabled = false;
}

async function openSetup(name) {
  cleanupSetup();
  setupName = name;
  $("setup-title").textContent = nameOf(name) + " setup";
  $("setup-status").textContent = "Loading…";
  $("setup").showModal();
  $("setup").scrollTop = 0;
  try {
    const data = await api("setup/" + encodeURIComponent(name));
    if (setupName !== name || !$("setup").open) return;
    if (data.token && data.instructions.includes(data.token))
      throw new Error("Invalid instructions.");
    setup = data;
    $("setup-status").textContent = "";
    $("remote").hidden = !data.url;
    $("local-only").hidden = !!data.url;
    const agent = relay.agents.find((entry) => entry.name === name);
    if (supportsHook(agent)) {
      $("hook").hidden = false;
      $("key").required = name === "grok";
      $("hook-secret").hidden = !$("key").required;
      $("hook-help").textContent =
        name === "grok"
          ? "Create a routine with a webhook trigger in Grok Bot. Paste the URL and the key without the Bearer prefix."
          : "Create a URL-only webhook automation in Orca. Anyone with the URL can start it. Keep it private.";
      showHook(agent.webhook);
    } else {
      $("manual-inbox").hidden = false;
    }
    $("instructions").textContent = data.instructions;
    $("setup-content").hidden = false;
  } catch {
    if (setupName === name)
      $("setup-status").textContent =
        "Setup is unavailable. Close this panel and try again.";
  }
}

// Do not render connector secrets, even inside hidden controls.
async function copyValue(value, message) {
  clearCopy();
  const current = setup;
  const button = document.activeElement;
  $("clipboard").textContent = "";
  try {
    await navigator.clipboard.writeText(value);
    if (current === setup) $("clipboard").textContent = message;
  } catch {
    if (current !== setup || !$("setup").open) return;
    if (!button?.id.startsWith("copy-") || document.activeElement !== button) {
      $("clipboard").textContent = "Focus the copy button and try again.";
      return;
    }
    // Some browser profiles allow native Copy but block async clipboard writes.
    // Only handle a user copy on the same focused button, once and briefly.
    const prompt = "Press ⌘C or Ctrl+C on this button within 20 seconds to copy.";
    $("clipboard").textContent = prompt;
    const onCopy = (event) => {
      if (!event.isTrusted || !event.clipboardData || current !== setup ||
          document.activeElement !== button || !window.getSelection().isCollapsed)
        return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", value);
      $("clipboard").textContent = message;
      clearCopy();
    };
    const timer = setTimeout(() => clearCopy(), 20000);
    clearCopy = () => {
      clearTimeout(timer);
      document.removeEventListener("copy", onCopy);
      button.removeEventListener("blur", clearCopy);
      if ($("clipboard").textContent === prompt) $("clipboard").textContent = "";
      clearCopy = () => {};
    };
    button.addEventListener("blur", clearCopy);
    document.addEventListener("copy", onCopy);
  }
}

$("copy-config").onclick = () => {
  const { command, args } = setup;
  copyValue(
    JSON.stringify(
      { mcpServers: { "acp-connect": { command, args } } },
      null,
      2,
    ),
    "Private configuration copied. Paste it into the local host settings.",
  );
};
$("copy-url").onclick = () => copyValue(setup.url, "Remote URL copied.");
$("copy-token").onclick = () =>
  copyValue(
    setup.token,
    "Private bearer token copied. Paste it into the connector’s authentication field.",
  );
$("copy-auth").onclick = () =>
  copyValue("Bearer " + setup.token, "Authorization header value copied. Paste only in the private HTTP header field.");
$("copy-instructions").onclick = () =>
  copyValue(setup.instructions, "Instructions copied.");

async function saveHook(remove) {
  const agent = setupName;
  if (!agent || $("hook").hidden || $("save-hook").disabled) return;
  const url = remove ? "" : $("url").value.trim();
  const key = remove || agent !== "grok" ? "" : $("key").value.trim();
  if (!remove && (!url.startsWith("https://") || (agent === "grok" && !key))) {
    $("hook-feedback").textContent =
      "Enter an HTTPS URL and fill in the required fields.";
    return;
  }
  $("save-hook").disabled = $("remove-hook").disabled = true;
  $("hook-feedback").textContent = "Saving…";
  $("hook").reset();
  try {
    await api("hook", { agent, url, key });
    if (setupName === agent) {
      $("hook-feedback").textContent = remove
        ? "Webhook removed."
        : "Webhook saved.";
      showHook(!remove);
    }
    refresh();
  } catch {
    if (setupName === agent) {
      $("hook-feedback").textContent =
        "Could not save this change. Check the webhook settings and try again.";
      $("save-hook").disabled = $("remove-hook").disabled = false;
    }
  }
}
$("hook").onsubmit = (event) => {
  event.preventDefault();
  saveHook(false);
};
$("remove-hook").onclick = () => saveHook(true);

async function poll() {
  if (!document.hidden) await refresh();
  setTimeout(poll, delay);
}
if (owner) {
  poll();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
} else {
  setMode();
  $("error").hidden = false;
  $("error").textContent = missingKey;
}
