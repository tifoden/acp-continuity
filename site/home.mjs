import { cases } from "./cases.mjs";

function signal(c) {
  function ribbon(id, count, bend) {
    const curves = Array.from({ length: count }, (_, i) => {
      const t = i / (count - 1),
        y = 20 + 300 * t,
        spread = bend * Math.sin(t * Math.PI);
      return `<path opacity="${(0.18 + 0.54 * t).toFixed(2)}" d="M-5 ${y} C180 ${y},208 ${340 - y + spread * 0.75},390 ${340 - y} S562 170,720 170"/>`;
    }).join("");
    return `<div class="ribbon ${id}"><svg viewBox="0 0 1440 340" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width=".85">
 <defs><g id="${id}">${curves}</g></defs>
 <use href="#${id}"/><use href="#${id}" transform="rotate(180 720 170)"/>
 </svg></div>`;
  }
  return `<figure class="signal" aria-hidden="true">
 <div class="current">${ribbon("filaments", 40, 230)}${ribbon("undertone", 16, 196)}</div>
 <figcaption class="wrap"><span>${c[11]}</span><span>${c[12]}</span></figcaption></figure>`;
}
export function overview({ t, lang, path }, icon) {
  const site = path ? "../" : "";
  const arrow = icon("arrow", 17);
  const c = cases[lang];
  const entries = [
    ["sdks/", t.sdks, "Python, TypeScript, Go, Java, Rust, Swift"],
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
  <div class="label-line"><b>ACP</b><span>Agent Connect Protocol</span></div>
  <div class="opening">
    <h1>${t.headingA}<br>${t.headingB}</h1>
    <p><strong>${t.pitch}</strong> ${t.brief}</p>
    <div class="entry"><a href="docs/">${t.quickstart}</a><a href="specification/">${t.specAction}</a></div>
  </div>
</section>
 ${signal(c)}
<section class="wrap records" id="walkthrough">
<div><div class="label-line">${c[0]}</div><h2>${c[1]}</h2><p>${c[2]}</p><a class="inline-link" href="playground/">${t.tryPlay} ${arrow}</a></div>
<div>${c
    .slice(7, 10)
    .map(
      (
        [title, ...steps],
        i,
      ) => `<details class="record" name="cases" ${i === 0 ? "open" : ""}>
<summary><small>0${i + 1}</small>${title}<i aria-hidden="true"></i></summary>
<div class="account"><div class="pathline">Grok Bot → ${["Devin → GitHub", "Restful Booker · Sandbox", "PayU · Sandbox"][i]}</div>
<dl>${steps.map((text, j) => `<dt>${c[3 + j]}</dt><dd>${text}</dd>`).join("")}</dl>
<a class="inline-link" href="https://github.com/tifoden/acp-continuity/blob/main/integrations/router/${i ? "HOSTED" : "EXECUTION"}.md">${c[10]} ${arrow}</a></div></details>`,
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
<script type="module" src="${site}assets/overview.js"></script>`;
}
