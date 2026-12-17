// Browser-only transport for the SDK router. Origins are identifiers, never request targets.
import { check, decode, LIMIT, reply, skills } from "./wire.js";

export const providers = Object.freeze(["Atlas", "Relay", "Index"]);
export const originOf = (name) => "https://" + name.toLowerCase() + ".example";

export const adapters = Object.freeze(["Repository", "Threads"]);
export function connect(name) {
  const live = adapters.includes(name);
  check(live || providers.includes(name));
  const worker = new Worker(
    new URL(live ? "./prepare.js" : "./specialist.js", import.meta.url),
    {
      name,
      type: "module",
    },
  );
  const origin = originOf(name);
  const token = crypto.randomUUID();
  const trace = [];
  let failed = false;
  worker.addEventListener("error", () => {
    failed = true;
  });
  // Each dedicated worker binds once to a fresh demo account.
  worker.postMessage({ type: "bind", token });

  function ask(packet, timeoutMs) {
    return new Promise((resolve, reject) => {
      check(!failed);
      const { port1, port2 } = new MessageChannel();
      function finish() {
        port1.close();
        worker.removeEventListener("error", refuse);
        clearTimeout(timer);
      }
      function refuse() {
        finish();
        reject(new Error("Local provider unavailable"));
      }
      const timer = setTimeout(refuse, timeoutMs);
      worker.addEventListener("error", refuse, { once: true });
      port1.onmessageerror = refuse;
      port1.onmessage = ({ data }) => {
        finish();
        try {
          check(data instanceof Uint8Array && data.length <= LIMIT);
          resolve(decode(data));
        } catch {
          refuse();
        }
      };
      worker.postMessage(packet, [port2]);
    });
  }
  return { name, origin, token, ask, trace, close: () => worker.terminate() };
}

export function pin(peers) {
  const expected = peers.length === adapters.length ? adapters : providers;
  check(peers.length === expected.length);
  check(new Set(peers.map((p) => p.token)).size === peers.length);
  return peers.map((peer, i) => {
    check(peer.origin === originOf(expected[i]) && peer.name === expected[i]);
    return Object.freeze({ ...peer });
  });
}

export async function discover(peer, timeoutMs) {
  return skills(await peer.ask({ type: "card" }, timeoutMs), peer.origin);
}

export async function send(peer, timeoutMs, message) {
  peer.trace.push({ direction: "out", body: decode(message.body) });
  const body = await peer.ask(
    { type: "send", token: peer.token, bytes: message.body },
    timeoutMs,
  );
  const payload = reply(body, message.id);
  peer.trace.push({ direction: "in", body });
  return payload;
}
