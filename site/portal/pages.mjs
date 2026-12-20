import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { layout, esc, repo, icon, copy } from "../layout.mjs";

const tag = "v0.2.0-draft.1";
const download = repo + "/releases/download/" + tag + "/";
const paths = ["interop", "registry", "sdks", "process", "evidence"];
const read = (file) =>
  JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
const catalog = read("../registry/catalog.json");
const changes = read("../proposals/index.json");
const matrix = read("../spec/evidence/six-clients.json");
const a = (text, url) =>
  `<a class="text-link" href="${esc(url)}">${text} ${icon("next", 14)}</a>`;
const code = (t, label, script) =>
  `<div class="codeblock"><div class="code-label"><span>${label}</span>${copy(t)}</div><pre tabindex="0"><code>${esc(script)}</code></pre></div>`;
const sdkList = [
  [
    "python",
    "Python",
    "3.11+",
    "docs/python-sdk/",
    "python3 -m pip install acp-continuity==0.4.0a1",
  ],
  [
    "typescript",
    "TypeScript",
    "Node 22+",
    "docs/typescript-sdk/",
    "npm install https://github.com/tifoden/acp-continuity/releases/download/v0.4.0-draft.1/acp-continuity-client-0.4.0-draft.1.tgz",
  ],
  [
    "go",
    "Go",
    "1.23+",
    repo + "/tree/main/sdk/go",
    "go get github.com/tifoden/acp-continuity/sdk/go@" + tag,
  ],
  [
    "rust",
    "Rust",
    "Cargo",
    repo + "/tree/main/sdk/rust",
    "cargo add acp-continuity --git " + repo + ".git --tag " + tag,
  ],
  [
    "java",
    "Java",
    "JDK 17+",
    repo + "/tree/main/sdk/java",
    "curl -fLO " + download + "acp-continuity.jar",
  ],
  [
    "swift",
    "Swift",
    "SwiftPM 5.9+",
    repo + "/tree/main/sdk/swift",
    `.package(url: "${repo}.git", exact: "${tag.slice(1)}")`,
  ],
];

export function assets(write) {
  buildSync({
    entryPoints: ["portal/checker.js", "live.js"],
    outdir: "dist/assets",
    outbase: ".",
    entryNames: "[name]",
    bundle: true,
    minify: true,
    platform: "browser",
    legalComments: "eof",
  });
  write("registry/catalog.json", readFileSync("../registry/catalog.json"));
  write(
    "registry/entry.schema.json",
    readFileSync("../registry/entry.schema.json"),
  );
  write("process/index.json", JSON.stringify(changes, null, 2));
  write("assets/filter.js", readFileSync("portal/filter.js"));
  for (const [lang] of sdkList) {
    const dir = ["python", "typescript"].includes(lang)
      ? "../spec/evidence/" + lang + ".json"
      : "../sdk/" + lang + "/evidence.json";
    write("wire/evidence/" + lang + ".json", readFileSync(dir));
  }
}

function checker(t, site) {
  return `<section class="bench">
 <div><h2>${t.shape}</h2><p>${t.shapeHelp}</p>
 <select aria-label="${t.shape}" id="direction"><option>Request</option><option>Reply</option><option>Card</option><option>Error</option></select>
 <div class="benchButtons"><button class="button primary" id="validate">${t.validate}</button><button class="button" id="load-example">${t.example}</button></div>
 <output id="body-result" aria-live="polite"></output>${a("JSON Schema", site + "wire/profile.schema.json")}</div>
 <textarea id="body-json" aria-label="JSON" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" maxlength="1048576"></textarea>
 </section>
 <section class="bench"><div><h2>${t.probe}</h2><p>${t.helpRun}</p><p>${t.probeNote}</p>
 ${a(t.packetDownload, site + "wire/acp-spec-0.1.zip")}${a(t.packetTest, "../evidence/#spec-only")}
 ${a(t.pilotGuide, repo + "/blob/" + tag + "/docs/PILOT.md")}${a(t.homeSetup, "../docs/home-tests/")}${a(t.providerSetup, "../docs/provider-tests/")}</div>
 <div>${code(t, "Git", "git clone --depth 1 " + repo + ".git\ncd acp-continuity")}
 ${code(t, t.home, "python3 spec/home/check.py --json -- python3 spec/home/python_driver.py > home.json")}
 ${code(t, t.provider, "uv run spec/conformance.py --reference --json > provider.json")}</div></section>
 <section class="bench"><div><h2>${t.inspectReport}</h2><p>${t.proofHelp}</p>
 <label class="button primary choose">${t.choose}<input type="file" id="report-file" accept=".json,application/json"></label>
 <div class="benchButtons"><button class="button" id="home-example">${t.home} · ${t.sample}</button><button class="button" id="provider-example">${t.provider} · ${t.sample}</button></div>
 ${a(t.report, repo + "/issues/new?template=interop.yml")}</div>
 <div><output id="report-summary" aria-live="polite"></output><div id="checks"></div></div></section>
 <script defer src="${site}assets/checker.js"></script>`;
}
function directory(t, site) {
  const langs = [
    ...new Set(
      catalog.entries.flatMap((e) => e.skills.flatMap((s) => s.locales)),
    ),
  ];
  const demos = {
    "org.example.places.search.v1": "places",
    "org.example.code.review.v1": "code",
    "org.example.research.find.v1": "research",
  };
  const rows = catalog.entries.flatMap((entry) =>
    entry.skills.map((skill) => {
      const sandbox = entry.kind === "sandbox";
      const checked = catalog.reviewed[entry.id]?.checked;
      const name = sandbox ? t.sandbox : t.reviewed + " · " + esc(checked);
      const demo = demos[skill.id];
      const link = sandbox
        ? a(
            t.openDemo,
            "../playground/?scenario=" +
              demo +
              "&share=1&fast=" +
              Number(entry.id === "relay"),
          )
        : a(
            t.source,
            repo + "/blob/main/registry/entries/" + entry.id + ".json",
          );
      return `<div class="listing" data-kind="${entry.kind}" data-locales="${skill.locales.join(" ")}" data-reviewed="${checked || ""}">
       <div><b>${esc(entry.name)}</b><small>${name}</small>${sandbox ? "" : `<small>${esc(entry.origin)}</small>`}</div>
       <div><code>${esc(skill.id)}</code><small>${skill.locales.join(" · ")} / ${skill.effect}</small></div>
       <div>${skill.priceMicros ? "$" + skill.priceMicros / 1e6 : t.free} · ${skill.etaMs} ms<small>${t.fields} · ${skill.context.map(esc).join(", ") || "—"}</small></div>
       ${link}</div>`;
    }),
  );
  return `<div class="benchButtons directoryLinks">${a(t.submit, repo + "/tree/main/registry")}${a("catalog.json", site + "registry/catalog.json")}${a("JSON Schema", site + "registry/entry.schema.json")}</div>
 <div class="filters"><input type="search" id="entry-query" placeholder="${t.filter}" aria-label="${t.filter}"><select id="entry-locale" aria-label="${t.taskLanguage}"><option value="">${t.allLanguages}</option>${langs.map((l) => `<option>${esc(l)}</option>`).join("")}</select><select id="entry-kind" aria-label="${t.provider}"><option value="">${t.allEntries}</option><option value="provider">${t.reviewed}</option><option value="sandbox">${t.sandbox}</option></select></div>
 <div class="listing legend"><div>${t.provider}</div><div>${t.skills}</div><div>${t.terms}</div><div id="matches-count" aria-live="polite"></div></div>
 <div id="listings">${rows.join("")}</div><p id="none-found" hidden>${t.noListings}</p><p class="lead">${t.registryNote}</p>
 <script defer src="${site}assets/filter.js"></script>`;
}
function sdkPage(t, site) {
  const lines = sdkList.map(([key, name, runtime, url, command]) => {
    const both = ["python", "typescript"].includes(key);
    const results = matrix.cases.filter(
      (c) =>
        c.home === key && c.lookup === "pass" && c.localeRefusal === "pass",
    );
    const report = read("dist/wire/evidence/" + key + ".json");
    if (results.length !== 2 || report.failed || !report.passed)
      throw new Error(key + " missing evidence");
    return `<section class="sdkLine"><div><h2>${name}</h2><small>${runtime} · ${t.home}${both ? " + " + t.provider : ""}</small>
      ${a(t.sdkGuide, both ? "../" + url : url)}${key === "python" ? a("PyPI", "https://pypi.org/project/acp-continuity/0.4.0a1/") : key === "typescript" ? a("npm · .tgz", "https://github.com/tifoden/acp-continuity/releases/download/v0.4.0-draft.1/acp-continuity-client-0.4.0-draft.1.tgz") : ""}</div>
      ${code(t, name === "Swift" ? "Package.swift" : t.install, command)}
      <div>${a(report.passed + " / " + report.passed, site + "wire/evidence/" + key + ".json")}<small>${results.map((c) => (c.provider === "typescript" ? "TypeScript" : "Python")).join(" + ")}</small></div>
     </section>`;
  });
  return `<div class="benchButtons directoryLinks">${a(t.evidence, site + "wire/evidence/six-clients.json")}${a(t.access, repo + "/tree/main/integrations/oauth")}${a(t.hosts, "../docs/consult/")}${a("SHA256SUMS", download + "SHA256SUMS")}</div>
  ${lines.join("")}<p class="lead">${t.labEvidence}</p>${a(t.interop, "../interop/")}`;
}
function processPage(t, site) {
  return `<div class="benchButtons directoryLinks">${a(t.discuss, repo + "/discussions")}${a(t.proposal, repo + "/issues/new?template=proposal.yml")}${a(t.template, repo + "/blob/main/proposals/TEMPLATE.md")}</div>
 <section class="bench"><div><h2>${t.proposalLog}</h2>${a(t.reviewRules, repo + "/tree/main/proposals")}${a(t.governance, "../docs/governance/")}${a(t.upstream, repo + "/blob/main/docs/A2A-PROPOSAL.md")}${a("index.json", site + "process/index.json")}</div>
 <div>${changes.proposals.map((p) => `<div class="proposal" lang="en"><div class="kicker">${esc(p.status)} / ${esc(p.kind)} · ${p.history.at(-1).date}</div><h3>${esc(p.title)}</h3><p>${esc(p.history.at(-1).reason)}</p>${a("ACP " + p.id, repo + "/blob/main/proposals/" + p.id + ".md")}</div>`).join("")}</div>
 </section>`;
}
function recordPage(t, site) {
  const proof =
    repo + "/tree/cb9f6effc6094d1c2b945c7578dc7511198791cb/integrations/";
  return `<div class="benchButtons directoryLinks">${a(t.recordGuide, repo + "/blob/main/docs/TRUST.md")}${a(t.recordJoin, repo + "/discussions/1")}</div>
 <section class="bench" id="routing"><div><div class="kicker">ACP Router</div><h2>${t.routesTitle}</h2>
 ${a(t.source,repo + "/blob/main/integrations/router/FEDERATION.md")}${a("benchmark.json",repo + "/blob/main/integrations/router/benchmark.json")}</div>
 <div><h3><a href="../docs/bridge/">ACP Bridge</a></h3><p>${t.bridgeDesc}</p><h3>ACP Router</h3><p>${t.routesRun}</p><h3>ACP 0.1 · HTTP</h3><p>${t.routesWire}</p><h3>A2A Task</h3><p>${t.routesTask}</p></div></section>
 <section class="bench" id="poppy"><div><div class="kicker">2026-12-18 · Poppy</div><h2>${t.poppy}</h2>
 ${a(t.poppyGuide, "../docs/poppy/")}${a(t.source, repo + "/tree/f1cfd0f/integrations/router/poppy")}</div>
 <div><h3>Grok Bot → Stays</h3><p>${t.roomsResult}</p>
 <h3>Cliffside Retail</h3><p>${t.authResult}</p>
 <h3>Print with Poppy</h3><p>${t.paymentResult}</p></div></section>
 <section class="bench" id="spec-only"><div><div class="kicker">2026-12-17 · 0.1</div><h2>${t.packetTest}</h2>
 ${a(t.packetDownload, site + "wire/acp-spec-0.1.zip")}${a("SHA-256", site + "wire/acp-spec-0.1.zip.sha256")}
 ${a(t.packetSource, repo + "/tree/main/experiments/spec-only")}</div>
 <div><h3>Ruby → Go</h3><p>${t.packetFirst}</p>
 ${a(t.packetFailures, repo + "/blob/main/experiments/spec-only/first-extended.json")}
 <h3>Python → Go</h3><p>${t.packetRepeat}</p>
 ${a(t.packetResults, site + "wire/evidence/spec-only.json")}</div></section>
 <section class="bench"><div><div class="kicker">${tag}</div><h2>${t.recordRelease}</h2>
 ${a(t.evidence, site + "wire/evidence/six-clients.json")}${a("SHA256SUMS", download + "SHA256SUMS")}</div>
 <div><p>${t.recordDetail}</p><p>${t.recordHome}</p>${a(t.interop, "../interop/")}</div></section>
 <section class="bench"><div><div class="kicker">2026-12-16</div><h2>${t.recordExplore}</h2>
 ${a("CI · ADK + FastMCP", repo + "/actions/runs/49815569856")}${a("CI · .NET", repo + "/actions/runs/49816977620/job/153488773073")}</div><div>
 <h3>Google ADK 2.16.1</h3><p>${t.recordADK}</p>${a("RemoteA2aAgent", proof + "adk")}
 <h3>FastMCP 4.2.10</h3><p>${t.recordFast}</p>${a("FastMCP · stdio", proof + "fastmcp")}
 <h3>Microsoft Agent Framework · .NET 10</h3><p>${t.recordNet}</p>${a("IAgentHandler", repo + "/tree/a98dd44e3c8378696a851fc572a9029591b05fcf/integrations/dotnet")}</div></section>
 <section class="bench"><div><h2>${t.recordPilot}</h2>${a(t.recordJoin, repo + "/discussions/1")}${a(t.pilotGuide, repo + "/blob/" + tag + "/docs/PILOT.md")}</div>
 <div><p>${t.recordSteps}</p>${a(t.recordStatus + " · #2662", "https://github.com/a2aproject/A2A/pull/2662")}<small>${t.recordNote}</small></div></section>`;
}

export function portal(locale, write) {
  const { t, path } = locale,
    site = path ? "../../" : "../";
  const configs = [
    [t.testTitle, t.testIntro, checker],
    [t.registryTitle, t.registryIntro, directory],
    [t.sdkTitle, t.sdkIntro, sdkPage],
    [t.processTitle, t.processIntro, processPage],
    [t.recordTitle, t.recordLead, recordPage],
  ];
  for (const [i, key] of paths.entries()) {
    const [title, desc, content] = configs[i];
    const links = paths
      .map(
        (p) =>
          `<a href="../${p}/" ${p === key ? 'aria-current="page"' : ""}>${p === "evidence" ? t.record : t[p]}</a>`,
      )
      .join("");
    const body = `<div class="wrap lab tools"><nav class="toolNav" aria-label="${t.tools}">${links}</nav>
    <h1>${title}</h1><p class="lead">${desc}</p>${content(t, site)}</div>`;
    write(
      path + key + "/index.html",
      layout({ locale, slug: key + "/", title, desc, body, mode: "play" }),
    );
  }
  return paths.map((p) => path + p + "/");
}
