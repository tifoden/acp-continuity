import { Router, DelegationError } from "./router.js";
import { connect, providers } from "./ports.js";
import { check, exact, proposal as propose, snapshot } from "./wire.js";

export const scenarios = snapshot({
  places: {
    label: "Local search",
    question: "Find a quiet café near my hotel.",
    key: "district",
    value: "Le Marais, Paris",
    privateKey: "email",
  },
  code: {
    label: "Code review",
    question: "Review the latest change for a regression.",
    key: "repository",
    value: "orbit/web",
    privateKey: "apiKey",
  },
  research: {
    label: "Research",
    question: "Find a study on the spacing effect.",
    key: "subject",
    value: "Long-term recall",
    privateKey: "readingHistory",
  },
});

const identifiers = {
  places: "org.example.places.search.v1",
  code: "org.example.code.review.v1",
  research: "org.example.research.find.v1",
};

export async function runExchange({
  scenario = "places",
  share = true,
  fast = false,
} = {}) {
  check(
    Object.hasOwn(scenarios, scenario) &&
      typeof share === "boolean" &&
      typeof fast === "boolean",
  );
  const { question, key, value, privateKey } = scenarios[scenario];
  const skill = identifiers[scenario];
  const policy = {
    allowedContext: share ? [key] : [],
    maxPriceMicros: fast ? 2000 : 0,
    maxEtaMs: fast ? 150 : 30000,
  };
  const memory = { [key]: value, [privateKey]: "Private sample held at home" };
  const proposal = propose(skill, policy);
  const peers = [];
  try {
    for (const name of providers) peers.push(connect(name));
    const router = new Router(peers, { timeoutMs: 8000 });
    let decisions,
      output = null;
    try {
      const result = await router.delegate(
        skill,
        { query: question },
        { memory, policy },
      );
      exact(result.output, ["text"]);
      check(
        typeof result.output.text === "string" && result.output.text.length,
      );
      output = result.output;
      decisions = result.decisions;
    } catch (error) {
      if (!(error instanceof DelegationError && error.code === "no-route"))
        throw error;
      decisions = error.decisions;
    }
    const candidates = peers.map(({ name, origin, trace }, i) => {
      const { provider, reason } = decisions[i];
      check(
        provider === origin &&
          [
            "selected",
            "eligible",
            "context-denied",
            "declined-price",
            "declined-latency",
          ].includes(reason),
      );
      check(trace.length === (reason === "selected" ? 4 : 2));
      const response = trace[1].body.message.parts[0].data;
      const offer = response.op === "offer" ? response : null;
      const accepted = trace[2]?.body.message.parts[0].data;
      const sent = accepted
        ? { input: accepted.input, context: accepted.context }
        : null;
      return { name, reason, offer, sent, trace };
    });
    const selected =
      candidates.find((c) => c.reason === "selected")?.name ?? null;
    return { proposal, candidates, selected, output };
  } finally {
    for (const peer of peers) peer.close();
  }
}
