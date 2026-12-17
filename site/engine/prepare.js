// The offer covers local preparation only. No worker can choose a network host.
import {
  check,
  decode,
  encode,
  exact,
  EXTENSION,
  fresh,
  LIMIT,
  parseRequest,
} from "./wire.js";
const repo = self.name === "Repository";
check(repo || self.name === "Threads");
const skill = repo
  ? "io.github.tifoden.prepare.documentation.v1"
  : "io.github.tifoden.prepare.social.v1";
const card = new TextEncoder().encode(
  JSON.stringify({
    name: self.name,
    version: "0.1",
    description: "Prepare a public request locally",
    supportedInterfaces: [
      {
        url: "https://" + self.name.toLowerCase() + ".example/acp",
        protocolBinding: "HTTP+JSON",
        protocolVersion: "1.0",
      },
    ],
    capabilities: {
      extensions: [
        { uri: EXTENSION, required: true, params: { version: "0.1" } },
      ],
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [
      {
        id: skill,
        name: self.name,
        description: "Prepare a public request",
        tags: ["read"],
      },
    ],
  }),
);
let owner, offer;
function dispatch(bytes) {
  check(bytes instanceof Uint8Array && bytes.length <= LIMIT);
  const req = parseRequest(decode(bytes));
  const reply = (data) =>
    encode({ ...data, inReplyTo: req.messageId }, "ROLE_AGENT").body;
  if (req.op === "propose") {
    const decline = (reason) => reply({ op: "decline", reason });
    if (req.skill !== skill) return decline("skill");
    if (req.effect !== "read") return decline("effect");
    if (req.maxEtaMs < 100) return decline("latency");
    if (offer && fresh(offer)) return decline("busy");
    offer = {
      op: "offer",
      skill,
      offerId: crypto.randomUUID(),
      locale: req.locale,
      effect: "read",
      priceMicros: 0,
      retentionSeconds: 0,
      etaMs: 100,
      requiredContext: [],
      expiresAt: Math.floor(Date.now() / 1000) + 60,
    };
    return reply(offer);
  }
  check(offer && fresh(offer) && offer.offerId === req.offerId);
  exact(req.context, []);
  exact(req.input, ["subject"]);
  const name = req.input.subject;
  const pattern = repo
    ? /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/
    : /^@[a-zA-Z0-9_](?:[a-zA-Z0-9_.]{0,28}[a-zA-Z0-9_])?$/;
  check(typeof name === "string" && pattern.test(name));
  offer = undefined;
  return reply({
    op: "result",
    skill,
    priceMicros: 0,
    offerId: req.offerId,
    output: repo
      ? { tool: "read_wiki_structure", repoName: name }
      : {
          prompt:
            "Use your native social search to find one recent public Threads post by " +
            name +
            ". Reply with its public post URL, date and a one-sentence summary. No private feed, messages, interactions or web fallback. Say if unavailable.",
        },
  });
}
self.onmessage = ({ data, ports: [port] }) => {
  try {
    if (data.type === "bind") {
      check(
        !owner && typeof data.token === "string" && data.token.length === 36,
      );
      owner = data.token;
      return;
    }
    if (data.type === "card") return port.postMessage(card);
    check(data.type === "send" && owner && owner === data.token);
    port.postMessage(dispatch(data.bytes));
  } catch {
    port?.postMessage(null);
  } finally {
    port?.close();
  }
};
