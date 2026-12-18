import { checkBody, parse } from "./portal/validate.js";
import {
  LIMIT,
  EXTENSION,
  check,
  object,
  skills,
  encode,
  decode,
  proposal,
  reply,
  parseOffer,
  fresh,
  result,
  parseRequest,
} from "./engine/wire.js";

const $ = (id) => document.getElementById(id),
  t = window.acpText;
const pretty = (v) => JSON.stringify(v, null, 2);
const note = (s) => ($("note").textContent = s);
const fields = () => Array.from($("origins").children);
const show = (id, visible) => ($(id).hidden = !visible);
let peers = [],
  selected,
  pending,
  report = [],
  busy = false;
function mode(local) {
  show("bench", !local);
  show("examples", local);
  $("practice").setAttribute("aria-pressed", local);
  $("remote").setAttribute("aria-pressed", !local);
}
$("practice").onclick = () => mode(true);
$("remote").onclick = () => mode(false);
mode(new URLSearchParams(location.search).has("scenario"));
$("siteOrigin").textContent = location.origin;
if (location.origin !== "https://tifoden.github.io")
  $("startCommand").textContent = "PLAYGROUND_ORIGIN=" + location.origin + " ";
function invalidate() {
  pending = null;
  show("consent", false);
  show("output", false);
  $("preview").textContent = $("returned").textContent = "";
}
function reset(all = true) {
  invalidate();
  selected = null;
  show("work", false);
  if (all) {
    peers = [];
    show("terms", false);
    $("skill").replaceChildren();
    $("events").replaceChildren();
    report = [];
    $("save").disabled = true;
    note(t.idleLive);
  } else note(t.readLive);
}
function add() {
  reset();
  const row = document.createElement("div");
  row.innerHTML =
    '<input class="origin" placeholder="https://agent.example" autocomplete="off" spellcheck="false"><input class="token" type="password" autocomplete="new-password" maxlength="4096">';
  row.firstChild.setAttribute(
    "aria-label",
    t.providersLive + " " + (fields().length + 1),
  );
  row.lastChild.placeholder = t.tokenLive;
  row.lastChild.setAttribute(
    "aria-label",
    t.tokenLive + " " + (fields().length + 1),
  );
  row.firstChild.oninput = () => {
    row.lastChild.value = "";
    reset();
  };
  row.lastChild.oninput = () => reset(!peers.length);
  $("origins").append(row);
  $("add").disabled = fields().length >= 6;
}
$("add").onclick = add;
$("clear").onclick = () => {
  $("origins").replaceChildren();
  add();
  for (const id of ["input", "context", "locale"])
    $(id).value = $(id).defaultValue;
};
$("clear").onclick();
window.addEventListener("pagehide", () => {
  for (const row of fields()) row.lastChild.value = "";
  reset();
});
$("skill").onchange = $("locale").oninput = () => reset(false);
$("context").oninput = $("input").oninput = invalidate;
$("cancel").onclick = () => reset(false);
function configured() {
  const rows = fields().map((row) => {
    const origin = row.firstChild.value.trim(),
      url = new URL(origin);
    check(
      url.origin === origin &&
        url.port !== "0" &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["127.0.0.1", "[::1]"].includes(url.hostname))),
    );
    return { origin, token: row.lastChild.value };
  });
  for (const key of ["origin", "token"]) {
    const values = rows.map((r) => r[key]).filter(Boolean);
    check(new Set(values).size === values.length);
  }
  return rows;
}
async function read(response) {
  const reader = response.body.getReader(),
    bytes = new Uint8Array(LIMIT);
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return decode(bytes.subarray(0, size));
    if (size + value.length > LIMIT) {
      await reader.cancel();
      throw Error("1 MiB");
    }
    bytes.set(value, size);
    size += value.length;
  }
}
const mime = "application/a2a+json";
async function exchange(peer, packet, validate) {
  const start = performance.now(),
    request = packet && decode(packet.body);
  const phase = packet ? parseRequest(request).op : "card";
  const row = document.createElement("details"),
    summary = document.createElement("summary"),
    pre = document.createElement("pre");
  const title = phase + " · " + peer.origin;
  summary.textContent = title + " …";
  row.append(summary, pre);
  $("events").append(row);
  const item = { origin: peer.origin, phase, passed: false };
  report.push(item);
  let response,
    failure = "Network / CORS / redirect / timeout";
  try {
    const res = await fetch(
      peer.origin +
        (packet ? "/acp/message:send" : "/.well-known/agent-card.json"),
      {
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(35000),
        ...(packet
          ? {
              method: "POST",
              body: packet.body,
              headers: {
                Authorization: "Bearer " + peer.token,
                "Content-Type": mime,
                Accept: mime,
                "A2A-Version": "1.0",
                "A2A-Extensions": EXTENSION,
              },
            }
          : {}),
      },
    );
    item.http = res.status;
    failure = "HTTP " + res.status;
    check(res.status === 200);
    failure = "Content-Type";
    const media =
      /^([^ \t;]+)(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/i.exec(
        res.headers.get("content-type") || "",
      );
    check(media?.[1].toLowerCase() === (packet ? mime : "application/json"));
    failure = "UTF-8 / JSON / 1 MiB";
    response = await read(res);
    failure = "Schema";
    const issue = checkBody(response, packet ? "Reply" : "Card");
    if (issue) {
      failure += " " + issue;
      throw Error();
    }
    failure = packet
      ? "Reply binding / terms / expiry"
      : "Card interface / ACP extension / skills";
    const value = validate(packet ? reply(response, packet.id) : response);
    item.passed = true;
    item.outcome = packet ? response.message.parts[0].data.op : "card";
    if (typeof value === "string") item.outcome = value;
    return value;
  } catch {
    item.failure = failure.startsWith("Schema") ? "Schema" : failure;
    row.open = true;
    return null;
  } finally {
    item.ms = Math.round(performance.now() - start);
    summary.textContent =
      (item.passed ? "✓ " : "× ") +
      title +
      " · " +
      (item.passed ? item.outcome : failure) +
      " · " +
      item.ms +
      " ms";
    pre.textContent = pretty({ request, response });
  }
}
function bind(id, fn) {
  $(id).onclick = async () => {
    if (busy) return;
    busy = true;
    $("bench").inert = true;
    $("practice").disabled = true;
    note(t.waitingLive);
    try {
      await fn();
    } catch {
      note(id === "review" || id === "approve" ? t.badInput : t.invalidLive);
    } finally {
      busy = false;
      $("bench").inert = false;
      $("practice").disabled = false;
      $("save").disabled = !report.length;
    }
  };
}
bind("discover", async () => {
  reset();
  note(t.waitingLive);
  const config = configured();
  peers = await Promise.all(
    config.map(async ({ origin }) => ({
      origin,
      ids:
        (await exchange({ origin }, null, (card) => skills(card, origin))) ||
        [],
    })),
  );
  const ids = new Set(peers.flatMap((p) => p.ids));
  for (const id of ids) $("skill").add(new Option(id, id));
  show("terms", ids.size > 0);
  note(ids.size ? t.readLive : t.nothingLive);
});
bind("propose", async () => {
  reset(false);
  note(t.waitingLive);
  const config = configured(),
    desired = proposal($("skill").value, { locale: $("locale").value });
  const matching = config.filter(
    (peer, i) =>
      peer.origin === peers[i]?.origin && peers[i].ids.includes(desired.skill),
  );
  check(
    matching.length &&
      matching.every((p) => /^[a-zA-Z0-9._~+/-]{16,}={0,2}$/.test(p.token)),
  );
  const offers = await Promise.all(
    matching.map(async (peer) => ({
      peer,
      offer: await exchange(peer, encode(desired), (data) =>
        parseOffer(data, desired),
      ),
    })),
  );
  selected = offers
    .filter((o) => object(o.offer) && fresh(o.offer))
    .sort((a, b) => a.offer.etaMs - b.offer.etaMs)[0];
  if (!selected) return note(t.nothingLive);
  const { peer, offer } = selected;
  $("context").value = pretty(
    Object.fromEntries(offer.requiredContext.map((key) => [key, ""])),
  );
  show("work", true);
  note(
    t.selectedLive +
      " · " +
      peer.origin +
      " · " +
      offer.etaMs +
      " ms · " +
      offer.skill +
      " · requiredContext " +
      pretty(offer.requiredContext),
  );
});
bind("review", async () => {
  invalidate();
  const { peer, offer } = selected;
  check(fresh(offer));
  const input = parse($("input").value),
    context = parse($("context").value);
  check(
    object(input) &&
      object(context) &&
      Object.keys(context).length === offer.requiredContext.length &&
      offer.requiredContext.every((k) => Object.hasOwn(context, k)),
  );
  const packet = encode({
    op: "accept",
    offerId: offer.offerId,
    input,
    context,
  });
  check(!checkBody(decode(packet.body), "Request"));
  pending = packet;
  $("destination").textContent =
    peer.origin +
    " · " +
    offer.skill +
    " · read · $0 · " +
    new Date(offer.expiresAt * 1000).toLocaleTimeString();
  $("preview").textContent = pretty({ input, context });
  show("consent", true);
  note(t.reviewLive);
  $("consent").scrollIntoView({ block: "nearest" });
});
bind("approve", async () => {
  const packet = pending,
    { peer, offer } = selected;
  reset(false);
  check(packet && fresh(offer));
  check(
    configured().some(
      (row) => row.origin === peer.origin && row.token === peer.token,
    ),
  );
  note(t.waitingLive);
  const output = await exchange(peer, packet, (data) => result(data, offer));
  if (!output) return note(t.unknownLive);
  $("returned").textContent = pretty(output);
  show("output", true);
  note(t.doneLive);
  $("output").scrollIntoView({ block: "nearest" });
});
$("save").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(
      [
        pretty({
          profile: "ACP 0.1",
          scope: "browser read exchange",
          checks: report,
        }),
      ],
      { type: "application/json" },
    ),
  );
  a.download = "acp-checks.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
