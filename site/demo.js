import { scenarios, runExchange } from "./exchange.js";

const get = (id) => document.getElementById(id);
const el = (tag, s, cls = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = s;
  return node;
};
const readable = (key) =>
  key
    .replace(/[A-Z]/g, (x) => " " + x.toLowerCase())
    .replace("api key", "API key");
const pretty = {
  selected: "Selected",
  "context-denied": "Access denied",
  "declined-price": "Over budget",
  "declined-latency": "Too slow",
  eligible: "Eligible",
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
        ? "Home → " + candidate.name
        : candidate.name + " → Home";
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
function render(result, current) {
  const { selected, output, candidates } = result;
  const chosen = candidates.find((c) => c.name === selected);
  get("status").textContent = chosen
    ? "1 of 3 selected"
    : "No eligible provider";
  get("candidates").replaceChildren();
  get("peers").replaceChildren();
  for (const [i, c] of candidates.entries()) {
    const row = el("div", "", "candidate" + (c.sent ? " winner" : ""));
    const terms = c.offer;
    const title = el("div", "");
    title.append(el("span", "0" + (i + 1), "num"), el("b", c.name));
    const details = el("div", "", "details");
    details.append(
      el(
        "span",
        terms
          ? (terms.priceMicros
              ? "$" + (terms.priceMicros / 1e6).toFixed(3)
              : "Free") +
              " · " +
              terms.etaMs +
              " ms"
          : "No offer",
      ),
    );
    const reason = terms
      ? "Requires " + terms.requiredContext.map(readable).join(" + ")
      : c.reason === "declined-latency"
        ? "Above 150 ms limit"
        : "Above $0 budget";
    details.append(el("small", reason));
    row.append(title, details, el("span", pretty[c.reason], "decision"));
    const tab = el("button", c.name);
    tab.append(el("small", " " + c.trace.length));
    tab.onclick = () => inspect(c, tab);
    get("candidates").append(row);
    get("peers").append(tab);
  }
  get("sender").textContent = selected
    ? "Answer from " + selected
    : "Task withheld";
  get("answer").textContent =
    output?.text ||
    "No provider can run this task under the current sharing policy. The question stayed with your home agent.";
  get("shared").textContent = chosen
    ? "Sent only to " +
      selected +
      " · question + " +
      Object.keys(chosen.sent.context).map(readable).join(", ")
    : "Sent to providers · negotiation terms only";
  if (chosen && get("scenario").value === "research") {
    const source = el("a", "View study ↗");
    source.href = "https://pubmed.ncbi.nlm.nih.gov/16719566/";
    source.rel = "noreferrer";
    get("answer").append(" ", source);
  }
  get("peers").children[Math.max(candidates.indexOf(chosen), 0)].click();
}
async function run() {
  const id = ++runNumber;
  const params = {
    scenario: get("scenario").value,
    share: get("share").checked,
    fast: get("fast").checked,
  };
  const info = scenarios[params.scenario];
  get("question").textContent = info.question;
  get("share-label").textContent = "Share " + readable(info.key);
  get("shared-value").textContent =
    info.value + " · " + (params.share ? "Allowed" : "Private");
  get("limits").textContent = params.fast
    ? "Up to $0.002 · 150 ms target"
    : "Free only · 30 s target";
  get("run").disabled = true;
  get("status").textContent = "Negotiating…";
  try {
    const result = await runExchange(params);
    if (id === runNumber) render(result, info);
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
    get("status").textContent = "Exchange unavailable";
    get("answer").textContent =
      "Enable JavaScript and Web Workers in a current browser and try again.";
  } finally {
    if (id === runNumber) get("run").disabled = false;
  }
}
for (const control of ["scenario", "share", "fast"])
  get(control).onchange = run;
get("run").onclick = run;
get("reset").onclick = () => {
  get("scenario").value = "places";
  get("share").checked = true;
  get("fast").checked = false;
  run();
};
run();
