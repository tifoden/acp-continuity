import { tasks, runExchange } from "./exchange.js";

const get = (id) => document.getElementById(id);
const el = (tag, s, cls = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = s;
  return node;
};
const t = window.acpText;
const readable = (key) => t[key === "repository" ? "repoField" : key] || key;
const format = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const taskLanguage = get("task-language");
const initialLocale = taskLanguage.querySelector("[selected]").value;
// Only fixture settings are shareable. A recipient always negotiates a fresh exchange.
const picker = get("scenario");
const query = new URLSearchParams(location.search);
let taskPinned = Object.hasOwn(tasks, query.get("task"));
if (taskPinned) taskLanguage.value = query.get("task");
if (Object.hasOwn(tasks[initialLocale], query.get("scenario")))
  picker.value = query.get("scenario");
get("share").checked = query.get("share") !== "0";
get("fast").checked = query.get("fast") === "1";
function demoOptions() {
  return new URLSearchParams({
    scenario: picker.value,
    task: taskLanguage.value,
    share: get("share").checked ? "1" : "0",
    fast: get("fast").checked ? "1" : "0",
  });
}
const copyLink = get("share-link"),
  manualLink = get("manual-link");
const caption = copyLink.querySelector("span");
let copyTimer;
copyLink.onclick = async () => {
  const url = new URL(location.pathname, location.origin);
  url.search = demoOptions();
  try {
    await navigator.clipboard.writeText(url.href);
    caption.textContent = t.linkCopied;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (caption.textContent = t.copyLink), 1800);
  } catch {
    manualLink.value = url.href;
    manualLink.hidden = false;
    manualLink.select();
  }
};

let runNumber = 0;
function code(obj) {
  const target = get("payload");
  target.replaceChildren();
  const json = JSON.stringify(obj, null, 2);
  const tokens = json.split(/("(?:[^"\\]|\\.)*":?|\b\d+\b)/g);
  tokens.forEach((part, i) => {
    if (i % 2 === 0) return target.append(part);
    const color = part.endsWith(":")
      ? "key"
      : part.startsWith('"')
        ? "string"
        : "number";
    target.append(el("span", part, "json-" + color));
  });
  target.parentElement.scrollTo(0, 0);
}
function pressed(group, active) {
  Array.from(group.children).forEach((child) =>
    child.setAttribute("aria-pressed", String(child === active)),
  );
}
function inspect(candidate, tab) {
  pressed(get("peers"), tab);
  get("trace").replaceChildren();
  for (const [i, entry] of candidate.trace.entries()) {
    const op = entry.body.message.parts[0].data.op;
    const direction =
      entry.direction === "out"
        ? t.home + " → " + candidate.name
        : candidate.name + " → " + t.home;
    const button = el("button", "");
    button.append(
      el("b", String(i + 1).padStart(2, "0") + "   " + op),
      el("span", direction),
    );
    button.onclick = () => {
      pressed(get("trace"), button);
      get("packet").textContent = op + ".json";
      code(entry.body);
    };
    get("trace").append(button);
  }
  get("trace").children[candidate.sent ? 2 : 1].click();
}
function render(result, locale) {
  const { selected, output, candidates } = result;
  const chosen = candidates.find((c) => c.name === selected);
  get("status").textContent = chosen ? t.one : t.none;
  get("candidates").replaceChildren();
  get("peers").replaceChildren();
  for (const [i, c] of candidates.entries()) {
    const row = el("button", "", "candidate" + (c.sent ? " winner" : ""));
    const terms = c.offer;
    row.type = "button";
    row.title = t.inspectAgent.replace("{name}", c.name);
    const title = el("span", "");
    title.append(el("span", "0" + (i + 1), "num"), el("b", c.name));
    const details = el("span", "", "details");
    details.append(
      el(
        "span",
        terms
          ? (terms.priceMicros
              ? "$" + (terms.priceMicros / 1e6).toFixed(3)
              : t.free) +
              " · " +
              terms.etaMs +
              " ms"
          : t.noOffer,
      ),
    );
    const reason = terms
      ? format(t.requires, {
          fields: terms.requiredContext.map(readable).join(" + "),
        })
      : c.reason === "declined-latency"
        ? t.slow
        : c.reason === "declined-locale"
          ? t.englishOnly
          : t.expensive;
    details.append(el("small", reason));
    row.append(title, details, el("span", t[c.reason], "decision"));
    const tab = el("button", c.name);
    tab.append(el("small", " " + c.trace.length));
    tab.onclick = () => inspect(c, tab);
    row.onclick = () => {
      tab.click();
      tab.focus({ preventScroll: true });
      document.querySelector(".inspector").scrollIntoView({ block: "start" });
    };
    get("candidates").append(row);
    get("peers").append(tab);
  }
  get("sender").textContent = selected
    ? format(t.answer, { name: selected })
    : t.withheld;
  get("answer").lang = selected ? locale : document.documentElement.lang;
  get("answer").textContent = output?.text || t.withheldDetail;
  get("shared").textContent = chosen
    ? format(t.sent, {
        name: selected,
        fields: Object.keys(chosen.sent.context).map(readable).join(", "),
      })
    : t.termsOnly;
  if (chosen && get("scenario").value === "research") {
    const source = el("a", t.study);
    source.lang = document.documentElement.lang;
    source.href = "https://pubmed.ncbi.nlm.nih.gov/16719566/";
    source.rel = "noreferrer";
    get("answer").append(" ", source);
  }
  get("peers").children[Math.max(candidates.indexOf(chosen), 0)].click();
}
async function run() {
  const id = ++runNumber;
  manualLink.hidden = true;
  caption.textContent = t.copyLink;
  for (const link of document.querySelectorAll(".languages a")) {
    const options = demoOptions();
    if (!taskPinned) options.delete("task");
    link.search = options;
  }
  const params = {
    scenario: get("scenario").value,
    locale: taskLanguage.value,
    share: get("share").checked,
    fast: get("fast").checked,
  };
  const info = tasks[params.locale][params.scenario];
  get("question").lang = params.locale;
  get("question").textContent = info.question;
  get("share-label").textContent = format(t.share, {
    fields: readable(info.key),
  });
  get("shared-value").textContent =
    info.value + " · " + (params.share ? t.allowed : t.private);
  get("limits").textContent = params.fast ? t.fastLimit : t.freeLimit;
  get("run").disabled = true;
  get("status").textContent = t.negotiating;
  try {
    const result = await runExchange(params);
    if (id === runNumber) render(result, params.locale);
  } catch {
    if (id !== runNumber) return;
    for (const key of [
      "candidates",
      "peers",
      "trace",
      "sender",
      "shared",
      "payload",
      "packet",
    ])
      get(key).replaceChildren();
    get("status").textContent = t.unavailable;
    get("answer").textContent = t.retry;
  } finally {
    if (id === runNumber) get("run").disabled = false;
  }
}
for (const control of ["scenario", "share", "fast"])
  get(control).onchange = run;
taskLanguage.onchange = () => {
  taskPinned = true;
  run();
};
get("run").onclick = run;
get("reset").onclick = () => {
  get("scenario").value = "places";
  taskPinned = false;
  taskLanguage.value = initialLocale;
  get("share").checked = true;
  get("fast").checked = false;
  run();
};
get("practice").addEventListener("click", run);
get("remote").addEventListener("click", () => {
  for (const link of document.querySelectorAll(".languages a"))
    link.search = "";
});
if (query.has("scenario")) run();
