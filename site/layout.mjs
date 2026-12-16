import { languages } from "./languages.mjs";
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
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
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
export const copy = (t) =>
  `<button class="copy" type="button" aria-label="${t.copy}" title="${t.copy}">${icon("copy", 16)}<span hidden>${t.copied}</span></button>`;
export const brand = (p) =>
  `<a class="brand" href="${p}">${logo}ACP Continuity</a>`;
export function layout({
  locale,
  slug = "",
  title,
  desc,
  body,
  mode = "home",
}) {
  const p = slug ? "../".repeat(slug.split("/").filter(Boolean).length) : "./";
  const { lang, label, path, t } = locale;
  const site = p + (path ? "../" : "");
  const url = base + "/" + path + slug;
  const alternate = languages
    .map(
      (l) =>
        `<link rel="alternate" hreflang="${l.lang}" href="${base}/${l.path}${slug}">`,
    )
    .join("\n");
  const switcher = `<details class="languages"><summary aria-label="${t.language} · ${label}" title="${t.language}">${icon("globe", 19)}<span>${label}</span>${icon("chevron", 13)}</summary>
  <nav aria-label="${t.language}">${languages.map((l) => `<a lang="${l.lang}" hreflang="${l.lang}" href="${site}${l.path}${slug}" ${l.lang === lang ? 'aria-current="page"' : ""}>${l.label}</a>`).join("")}</nav></details>`;
  const full =
    title === "ACP Continuity"
      ? "ACP Continuity — Agent Continuity Protocol"
      : title + " · ACP Continuity";
  const nav = [
    ["docs/", t.documentation],
    ["specification/", t.spec],
    ["playground/", t.play],
    ["interop/", t.tools],
  ];
  const links = nav
    .map(
      ([s, label]) =>
        `<a ${slug.startsWith(s) || (s === "interop/" && ["registry/", "process/", "sdks/"].includes(slug)) ? 'aria-current="page"' : ""} href="${p}${s}">${label}</a>`,
    )
    .join("");
  return `<!doctype html>
<html lang="${lang}" data-root="${p}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="#fbfbf9">
<link rel="icon" href="${site}assets/icon.svg" type="image/svg+xml"><link rel="canonical" href="${url}">
<meta property="og:site_name" content="ACP Continuity"><meta property="og:type" content="website"><meta property="og:url" content="${url}"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${base}/assets/share.png"><meta name="twitter:card" content="summary_large_image">
${alternate}
<link rel="alternate" hreflang="x-default" href="${base}/${slug}">
<link rel="preload" href="${site}assets/GoogleSans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${site}assets/style.css">
<script defer src="${site}assets/index-${lang}.js"></script><script defer src="${site}assets/ui.js"></script></head>
<body class="${mode}"><a class="skip" href="#content">${t.skip}</a>
<header class="top"><div class="wrap bar">
${brand(p)}
<nav class="wide-nav" aria-label="${t.primary}">${links}</nav>
<div class="bar-tools">
<button class="search" type="button" aria-label="${t.search}" aria-haspopup="dialog">${icon("search", 17)}<span>${t.shortSearch}</span><kbd>/</kbd></button>
${switcher}
<a class="github" href="${repo}" aria-label="${t.repository}">${icon("github", 20)}<span>GitHub</span>${icon("next", 13)}</a>
<button class="menubtn" aria-label="${t.navigation}" aria-expanded="false" aria-controls="mobile">${icon("menu", 23)}</button>
</div></div><nav id="mobile" hidden aria-label="${t.mobile}">${links}<a href="${repo}">GitHub ${icon("next", 14)}</a></nav></header>
<main id="content">${body}</main>
<footer><div class="wrap foot-top">${brand(p)}<div class="footlinks">${links}<a href="${repo}">GitHub ${icon("next", 13)}</a></div></div>
<div class="wrap foot-sub"><span>Agent Continuity Protocol · ${t.draft}</span><div><a href="${repo}/blob/main/LICENSE">Apache 2.0</a><a href="${p}docs/governance/">${t.governance}</a><a href="${p}docs/security/">${t.security}</a></div></div></footer>
<dialog id="lookup" aria-label="${t.search}"><div class="query">${icon("search", 21)}<input id="search" aria-label="${t.search}" placeholder="${t.search}…" autocomplete="off" spellcheck="false"><button id="close">Esc</button></div><div id="matches"></div></dialog>
</body></html>`;
}

export function home(locale, steps) {
  const { t } = locale;
  return layout({
    locale,
    title: "ACP Continuity",
    desc: t.summary,
    body: `
<section class="wrap hero">
<div class="intro">
<a class="eyebrow" href="specification/"><i></i>Agent Continuity Protocol <span>/</span> ${t.draft}</a>
<h1>${t.hero1}<br><em>${t.hero2}</em></h1>
<p>${t.intro}</p>
<div class="actions"><a class="button primary" href="docs/">${t.start} ${icon("arrow")}</a><a class="button" href="playground/">${icon("play", 16)} ${t.try}</a></div>
<div class="evidence-note"><span>${t.recordNotice}</span><a href="evidence/">${t.recordLink} ${icon("arrow", 14)}</a></div>
</div>
<figure class="network">${drawing(t)}</figure>
</section>
<section class="section mechanism"><div class="wrap how">
<div><div class="kicker">01 / ${t.groupProtocol}</div><h2>${t.how}</h2>
<div class="steps">${steps.map(([name, sub], i) => `<button data-step="${i}" aria-pressed="${i === 0}"><span>0${i + 1}</span><div><b>${name}</b><p>${sub}</p></div>${icon("arrow", 17)}</button>`).join("")}</div></div>
<div class="example"><div class="console">${steps.map(([, , filename, code], i) => `<div data-panel="${i}" ${i ? "hidden" : ""}><div class="console-head">${icon("code", 16)} <span>${filename}</span>${copy(t)}</div><pre tabindex="0"><code>${code}</code></pre></div>`).join("")}</div>
<a class="text-link" href="specification/">${t.readSpec} ${icon("arrow", 16)}</a></div></div></section>
<section class="section wrap pathways"><div><div class="kicker">02 / ${t.integration}</div><h2>${t.stack1}<br>${t.stack2}</h2><p>${t.stackDesc}</p></div>
<div class="linkrows">${[
      ["Python & TypeScript", t.sdkDesc, "docs/"],
      [t.hosts, t.hostsDesc, "docs/consult/"],
      [t.services, t.servicesDesc, "docs/http/"],
      [t.implementations, t.implDesc, "docs/a2a/"],
      [t.other, t.otherDesc, "docs/provider-tests/"],
    ]
      .map(
        ([t, s, u]) =>
          `<a href="${u}"><div><b>${t}</b><p>${s}</p></div>${icon("arrow", 20)}</a>`,
      )
      .join("")}</div></section>`,
  });
}

export function playground(locale) {
  const { t } = locale;
  return layout({
    locale,
    mode: "play",
    slug: "playground/",
    title: t.play,
    desc: t.playDesc,
    body: `
<div class="wrap lab"><div class="kicker">${t.interactive}</div><h1>${t.trace}</h1><p class="lead">${t.lead}</p>
<div class="lab-grid"><div class="controls">
<label for="scenario">${t.scenario}</label><select id="scenario"><option value="places">${t.places}</option><option value="code">${t.code}</option><option value="research">${t.research}</option></select>
<label class="task-lang" for="task-language">${t.taskLanguage}</label><select id="task-language">${languages.map((l) => `<option lang="${l.lang}" value="${l.wire}" ${l.lang === locale.lang ? "selected" : ""}>${l.label}</option>`).join("")}</select>
<div class="subhead">${t.input}</div><p id="question"></p>
<label class="setting"><span id="share-label"></span><input type="checkbox" id="share" checked></label>
<p id="shared-value"></p>
<label class="setting"><span>${t.fast}</span><input type="checkbox" id="fast"></label>
<p id="limits"></p>
<button class="primary button run" id="run">${icon("play", 16)} ${t.run}</button>
<div class="demo-actions"><button id="reset">${t.reset}</button>
<button id="share-link">${icon("copy", 14)}<span aria-live="polite">${t.copyLink}</span></button></div>
<input id="manual-link" readonly hidden aria-label="${t.copyManually}">
</div>
<div class="results"><div class="resultrow"><h2>${t.decisions}</h2><span id="status" role="status">${t.negotiating}</span></div>
<div id="candidates"></div>
<div class="receipt" aria-live="polite"><div class="kicker" id="sender"></div><p id="answer"></p><div id="shared"></div></div>
</div></div>
<section class="inspector"><div class="resultrow"><h2>${t.inspector}</h2><a href="../specification/" class="text-link">${t.spec} ${icon("arrow", 15)}</a></div>
<p>${t.inspect}</p>
<div class="peer-tabs" id="peers"></div>
<div class="inspection"><div id="trace"></div><div class="console"><div class="console-head"><span id="packet"></span>${copy(t)}</div><pre tabindex="0"><code id="payload"></code></pre></div></div>
</section></div><script type="module" src="../${locale.path ? "../" : ""}assets/demo.js"></script>`,
  });
}
