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

// The wire locale is chosen explicitly, independently of the user interface.
const questions = {
  ko: [
    "호텔 근처에 조용한 카페를 찾아줘.",
    "최근 변경으로 기존 기능에 문제가 생겼는지 검토해 줘.",
    "간격 효과를 다룬 연구를 찾아줘.",
    "장기 기억 인출",
  ],
  ja: [
    "ホテルの近くで静かなカフェを探して。",
    "直近の変更で不具合が再発していないか確認して。",
    "分散学習効果を扱った研究を探して。",
    "長期記憶の想起",
  ],
  "zh-CN": [
    "帮我找一家酒店附近的安静咖啡馆。",
    "检查最近的改动是否引入了回归问题。",
    "找一项关于间隔效应的研究。",
    "长期记忆提取",
  ],
};
export const tasks = snapshot({
  en: scenarios,
  ...Object.fromEntries(
    Object.entries(questions).map(
      ([lang, [places, code, research, subject]]) => [
        lang,
        {
          places: { ...scenarios.places, question: places },
          code: { ...scenarios.code, question: code },
          research: {
            ...scenarios.research,
            question: research,
            value: subject,
          },
        },
      ],
    ),
  ),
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
  locale = "en",
} = {}) {
  check(
    Object.hasOwn(tasks, locale) &&
      Object.hasOwn(scenarios, scenario) &&
      typeof share === "boolean" &&
      typeof fast === "boolean",
  );
  const { question, key, value, privateKey } = tasks[locale][scenario];
  const skill = identifiers[scenario];
  const policy = {
    locale,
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
            "declined-locale",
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
