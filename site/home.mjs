import { cases } from "./cases.mjs";

function signal(c) {
  return `<figure class="signal" aria-hidden="true">
 <canvas class="wave"></canvas>
 <figcaption class="wrap"><span>${c.home}</span><span>${c.services}</span></figcaption></figure>`;
}
export function overview({ t, lang, path }, icon) {
  const site = path ? "../" : "";
  const arrow = icon("arrow", 17);
  const c = cases[lang];
  const entries = [
    ["sdks/", t.sdks, "Python, TypeScript, Go, Java, Rust, Swift"],
    ["docs/bridge/#acp-router", "ACP Router 0.5.0", {
      en: "Install from npm to use approved MCP tools through one connection.",
      ko: "npm에서 설치하고 허용한 MCP 도구를 하나의 연결로 사용합니다.",
      ja: "npm からインストールし、許可した MCP ツールを一つの接続で利用します。",
      "zh-Hans": "从 npm 安装，通过一个连接使用已授权的 MCP 工具。",
    }[lang]],
    ["docs/bridge/", t.bridge, t.bridgeDesc],
    ["docs/connect/", t.connect, t.connectDesc],
    ["docs/poppy/", "Poppy", t.poppyDesc],
    ["docs/consult/", t.hosts, t.hostsDesc],
    ["docs/http/", t.services, t.servicesDesc],
    ["docs/a2a/", "A2A", t.implDesc],
    ["interop/", t.interop, t.checkMessage],
  ]
    .map(
      ([href, name, description]) =>
        `<a href="${href}"><b>${name}</b><span>${description}</span>${arrow}</a>`,
    )
    .join("");
  return `
<section class="wrap cover">
  <div class="label-line"><b>ACP Continuity</b><span>Agent Coordination Protocol</span></div>
  <div class="opening">
    <h1>${t.headingA}<br>${t.headingB}</h1>
    <p><strong>${t.pitch}</strong> ${t.brief}</p>
    <div class="entry"><a href="docs/">${t.quickstart}</a><a href="specification/">${t.specAction}</a></div>
  </div>
</section>
 ${signal(c)}
<section class="wrap records" id="walkthrough">
<div><div class="label-line">${c.label}</div><h2>${c.heading}</h2><p>${c.intro}</p><a class="inline-link" href="playground/">${t.tryPlay} ${arrow}</a></div>
<div>${c.records
    .map(
      (
        { title, path, steps },
        i,
      ) => `<details class="record" name="cases" ${i === 0 ? "open" : ""}>
<summary><small>0${i + 1}</small>${title}<i aria-hidden="true"></i></summary>
<div class="account"><div class="pathline">${path}</div>
<dl>${steps.map((text, j) => `<dt>${c.fields[j]}</dt><dd>${text}</dd>`).join("")}</dl>
<a class="inline-link" href="https://github.com/tifoden/acp-continuity/blob/main/integrations/router/${["FEDERATION", "EXECUTION", "HOSTED", "HOSTED"][i]}.md">${c.more} ${arrow}</a></div></details>`,
    )
    .join("")}</div>
</section>
<section class="wrap develop">
  <div>
    <h2>${t.develop}</h2>
    <p>${t.developText}</p>
    <a class="inline-link" href="docs/concepts/#where-this-fits">${t.connectionGuide} ${arrow}</a>
    <a class="inline-link" href="${site}wire/acp-spec-0.1.zip" download>${t.zipLabel} ${icon("download", 17)}</a>
    <div class="evidence-note"><a class="inline-link" href="evidence/">${t.resultsLink} ${arrow}</a></div>
  </div>
  <div class="guide-list">${entries}</div>
</section>
<script type="module" src="${site}assets/overview.js?v=wave4"></script>`;
}
