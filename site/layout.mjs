import { logo, drawing } from "./art.mjs";

export const repo = "https://github.com/tifoden/acp-continuity";
export const base = (
  process.env.SITE_URL || "https://tifoden.github.io/acp-continuity"
).replace(/\/$/, "");
export const esc = (str) =>
  str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icons = {
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  next: '<path d="M6 18 18 6M6 6h12v12"/>',
  copy: '<rect x="9" y="9" width="11" height="12" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h1"/>',
  play: '<path d="M6 4v16l13-8z"/>',
  search: '<circle cx="10" cy="10" r="6.8"/><path d="m15.2 15.2 5.8 5.8"/>',
  menu: '<path d="M3 8h18M3 16h18"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  github:
    '<path fill="currentColor" stroke="none" d="M12 .8C5.7.8.6 5.9.6 12.2c0 5.1 3.3 9.3 7.8 10.8.6.1.8-.2.8-.5v-2.2c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.7-1.3-1.7-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.6 1.3 3.3 1 .1-.7.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.6 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.2-3.1 0 0 1-.3 3.2 1.2a11.2 11.2 0 0 1 5.8 0C17.2 5 18.2 5.3 18.2 5.3c.6 1.6.3 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.3-2.7 5.3-5.3 5.6.4.4.8 1.1.8 2.2v3.2c0 .3.2.6.8.5 4.5-1.5 7.8-5.7 7.8-10.8C23.6 5.9 18.5.8 12 .8Z"/>',
};
export const icon = (key, n = 18) =>
  `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key]}</svg>`;
export const copy = `<button class="copy" type="button" aria-label="Copy code" title="Copy code">${icon("copy", 16)}<span hidden>Copied</span></button>`;
export const brand = (p) =>
  `<a class="brand" href="${p}">${logo}ACP Continuity</a>`;
export function layout({ slug = "", title, desc, body, mode = "home" }) {
  const p = slug ? "../".repeat(slug.split("/").filter(Boolean).length) : "./";
  const url = base + "/" + slug;
  const full =
    title === "ACP Continuity"
      ? "ACP Continuity — Agent Continuity Protocol"
      : title + " · ACP Continuity";
  const nav = [
    ["docs/", "Documentation"],
    ["specification/", "Specification"],
    ["playground/", "Playground"],
  ];
  const links = nav
    .map(
      ([s, label]) =>
        `<a ${slug.startsWith(s) ? 'aria-current="page"' : ""} href="${p}${s}">${label}</a>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en" data-root="${p}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="#fbfbf9">
<link rel="icon" href="${p}assets/icon.svg" type="image/svg+xml"><link rel="canonical" href="${url}">
<meta property="og:site_name" content="ACP Continuity"><meta property="og:type" content="website"><meta property="og:url" content="${url}"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${base}/assets/share.png"><meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="${p}assets/GoogleSans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${p}assets/style.css">
<script defer src="${p}assets/index.js"></script><script defer src="${p}assets/ui.js"></script></head>
<body class="${mode}"><a class="skip" href="#content">Skip to content</a>
<header class="top"><div class="wrap bar">
${brand(p)}
<nav class="wide-nav" aria-label="Primary">${links}</nav>
<div class="bar-tools">
<button class="search" type="button" aria-label="Search documentation" aria-haspopup="dialog">${icon("search", 17)}<span>Search docs</span><kbd>/</kbd></button>
<a class="github" href="${repo}" aria-label="GitHub repository">${icon("github", 20)}<span>GitHub</span>${icon("next", 13)}</a>
<button class="menubtn" aria-label="Navigation" aria-expanded="false" aria-controls="mobile">${icon("menu", 23)}</button>
</div></div><nav id="mobile" hidden aria-label="Mobile">${links}<a href="${repo}">GitHub ${icon("next", 14)}</a></nav></header>
<main id="content">${body}</main>
<footer><div class="wrap foot-top">${brand(p)}<div class="footlinks">${links}<a href="${repo}">GitHub ${icon("next", 13)}</a></div></div>
<div class="wrap foot-sub"><span>Agent Continuity Protocol · Draft 0.1</span><div><a href="${repo}/blob/main/LICENSE">Apache 2.0</a><a href="${p}docs/governance/">Governance</a><a href="${repo}/blob/main/SECURITY.md">Security</a></div></div></footer>
<dialog id="lookup" aria-label="Search documentation"><div class="query">${icon("search", 21)}<input id="search" aria-label="Search documentation" placeholder="Search documentation…" autocomplete="off" spellcheck="false"><button id="close">Esc</button></div><div id="matches"></div></dialog>
</body></html>`;
}

export function home(steps) {
  return layout({
    title: "ACP Continuity",
    desc: "An open protocol for delegating work across agent services. Compare offers, control context sharing and bring results back to your home agent.",
    body: `
<section class="wrap hero">
<div class="intro">
<a class="eyebrow" href="specification/"><i></i>Agent Continuity Protocol <span>/</span> Draft 0.1</a>
<h1>One conversation.<br><em>Many agents.</em></h1>
<p>An open protocol for delegating work across AI services. Your agent compares offers and shares the task only with the provider it selects.</p>
<div class="actions"><a class="button primary" href="docs/">Get started ${icon("arrow")}</a><a class="button" href="playground/">${icon("play", 16)} Try the playground</a></div>
</div>
<figure class="network">${drawing()}</figure>
</section>
<section class="section mechanism"><div class="wrap how">
<div><div class="kicker">01 / Protocol</div><h2>How delegation works</h2>
<div class="steps">${steps.map(([name, sub], i) => `<button data-step="${i}" aria-pressed="${i === 0}"><span>0${i + 1}</span><div><b>${name}</b><p>${sub}</p></div>${icon("arrow", 17)}</button>`).join("")}</div></div>
<div class="example"><div class="console">${steps.map(([, , filename, code], i) => `<div data-panel="${i}" ${i ? "hidden" : ""}><div class="console-head">${icon("code", 16)} <span>${filename}</span>${copy}</div><pre tabindex="0"><code>${code}</code></pre></div>`).join("")}</div>
<a class="text-link" href="specification/">Read the wire specification ${icon("arrow", 16)}</a></div></div></section>
<section class="section wrap pathways"><div><div class="kicker">02 / Integration</div><h2>Start with the stack<br>you already use.</h2><p>Build a new agent, wrap an existing API, or test an independent implementation.</p></div>
<div class="linkrows">${[
      [
        "Python & TypeScript",
        "Run a provider and a home agent locally.",
        "docs/",
      ],
      [
        "MCP hosts",
        "Connect multiple services through one tool.",
        "docs/consult/",
      ],
      [
        "HTTP services",
        "Map an existing JSON API to an answer skill.",
        "docs/http/",
      ],
      [
        "A2A implementations",
        "Use the A2A 1.0 direct-message binding.",
        "docs/a2a/",
      ],
      [
        "Other languages",
        "Check interoperability with the test suite.",
        "docs/provider-tests/",
      ],
    ]
      .map(
        ([t, s, u]) =>
          `<a href="${u}"><div><b>${t}</b><p>${s}</p></div>${icon("arrow", 20)}</a>`,
      )
      .join("")}</div></section>`,
  });
}

export function playground() {
  return layout({
    mode: "play",
    slug: "playground/",
    title: "Playground",
    desc: "Run a live negotiation between three local providers and inspect every ACP message in the browser.",
    body: `
<div class="wrap lab"><div class="kicker">Interactive playground</div><h1>Trace a delegation</h1><p class="lead">Run the TypeScript router against three providers in separate browser workers. All data and prices are examples. Nothing is sent to an external agent.</p>
<div class="lab-grid"><div class="controls">
<label for="scenario">Scenario</label><select id="scenario"><option value="places">Local search</option><option value="code">Code review</option><option value="research">Research</option></select>
<div class="subhead">Task input</div><p id="question"></p>
<label class="setting"><span id="share-label">Share district</span><input type="checkbox" id="share" checked></label>
<p id="shared-value"></p>
<label class="setting"><span>Fast response</span><input type="checkbox" id="fast"></label>
<p id="limits"></p>
<button class="primary button run" id="run">${icon("play", 16)} Run again</button>
<button class="reset" id="reset">Reset settings</button>
</div>
<div class="results"><div class="resultrow"><h2>Provider decisions</h2><span id="status" role="status">Negotiating…</span></div>
<div id="candidates"></div>
<div class="receipt" aria-live="polite"><div class="kicker" id="sender"></div><p id="answer"></p><div id="shared"></div></div>
</div></div>
<section class="inspector"><div class="resultrow"><h2>Message inspector</h2><a href="../specification/" class="text-link">Specification ${icon("arrow", 15)}</a></div>
<p>Select a provider to inspect the actual outgoing and incoming message bodies. Discovery and transport credentials are excluded.</p>
<div class="peer-tabs" id="peers"></div>
<div class="inspection"><div id="trace"></div><div class="console"><div class="console-head"><span id="packet"></span>${copy}</div><pre tabindex="0"><code id="payload"></code></pre></div></div>
</section></div><script type="module" src="../assets/demo.js"></script>`,
  });
}
