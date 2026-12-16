import { runExchange } from "./exchange.js";

const root = document.getElementById("walkthrough");
const text = window.acpText;
const pick = (selector) => root.querySelector(selector);
const district = pick("#give-district");
const fast = pick("#prefer-fast");
const panels = pick("#show-messages");
const tabs = pick(".packet-tabs");
const code = pick("pre code");
const link = pick("#full-example");
const locale = root.dataset.language;
let run = 0;

function inspect(provider) {
  tabs.replaceChildren();
  panels.hidden = false;
  for (const { body } of provider.trace) {
    const op = body.message.parts[0].data.op;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.dataset.step = op;
    tab.textContent = op;
    tab.onclick = () => {
      for (const other of tabs.children) {
        other.setAttribute("aria-pressed", String(other === tab));
      }
      code.textContent = JSON.stringify(body, null, 2);
      code.parentElement.scrollTop = code.parentElement.scrollLeft = 0;
    };
    tabs.append(tab);
  }
  tabs.firstElementChild.click();
}

async function negotiate() {
  const id = ++run;
  const share = district.checked;
  const preferSpeed = fast.checked;
  const params = new URLSearchParams({
    scenario: "places",
    task: locale,
    share: share ? "1" : "0",
    fast: preferSpeed ? "1" : "0",
  });
  link.search = params.toString();
  root.setAttribute("aria-busy", "true");
  root.removeAttribute("data-selected");
  pick(".wire-view").inert = true;
  try {
    const { candidates, selected } = await runExchange({
      locale,
      share,
      fast: preferSpeed,
    });
    if (run !== id) return;
    for (const peer of candidates) {
      const row = pick(`[data-recipient="${peer.name}"]`);
      if (peer.sent) {
        row.setAttribute("aria-current", "true");
        const activePath = pick(`[data-to="${peer.name}"]`);
        activePath.parentNode.append(activePath);
      } else row.removeAttribute("aria-current");
      row.querySelector(".received").textContent = peer.sent
        ? text.sentFields
        : text.onlyTerms;
    }
    const recipient = candidates.find((peer) => peer.sent);
    // With no acceptance show the first candidate that returned an offer.
    const provider =
      recipient ?? candidates.find((peer) => peer.offer) ?? candidates[0];
    inspect(provider);
    panels.querySelector("summary").firstChild.nodeValue =
      text.inspectAgent.replace("{name}", provider.name) + " ";
    pick("#handoff").textContent = recipient
      ? preferSpeed
        ? text.fastCaption
        : text.localCaption
      : text.keptLocal;
    root.dataset.selected = selected ?? "none";
    pick(".preferences").disabled = false;
  } catch {
    if (run !== id) return;
    panels.hidden = true;
    code.textContent = "";
    pick(".switchboard").hidden = true;
    pick(".local-note").hidden = true;
    pick(".preferences").hidden = true;
    pick("#handoff").textContent = text.retry;
  } finally {
    if (run === id) {
      pick(".wire-view").inert = false;
      root.removeAttribute("aria-busy");
    }
  }
}

district.onchange = fast.onchange = negotiate;
negotiate();
