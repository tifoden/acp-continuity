// Static content and the initial view also work without the browser engine.
const branches = `<svg viewBox="0 0 130 180" preserveAspectRatio="none" fill="none" aria-hidden="true">
  <path data-to="Atlas" d="M0 90H26C63 90 59 24 99 24H130"/>
  <path data-to="Relay" d="M0 90H130"/>
  <path data-to="Index" d="M0 90H26C63 90 59 156 99 156H130"/>
</svg>`;

export function overview({ t, wire, path }, icon, copy) {
  const site = path ? "../" : "";
  const arrow = icon("arrow", 17);
  const routes = ["Atlas", "Relay", "Index"];
  const providers = routes
    .map(
      (name, index) =>
        `<li data-recipient="${name}"${index === 0 ? ' aria-current="true"' : ""}><span class="port"></span><b>${name}</b><span class="received">${index ? t.onlyTerms : t.sentFields}</span></li>`,
    )
    .join("");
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
  <div class="opening">
    <h1 lang="en">ACP</h1>
    <p>${t.intro}</p>
    <div class="entry">
      <a href="specification/">${t.specAction}${arrow}</a>
      <a href="docs/">${t.quickstart}${arrow}</a>
    </div>
  </div>
  <picture class="imprint" aria-hidden="true">
    <source media="(max-width: 660px)" srcset="${site}assets/continuity-small.svg">
    <img src="${site}assets/continuity.svg" alt="" width="640" height="380" fetchpriority="high">
  </picture>
</section>
<section class="demonstration" id="walkthrough" data-selected="Atlas" data-language="${wire}" aria-labelledby="walk-title">
  <div class="wrap">
    <div class="walk-layout">
      <div class="walk-intro">
        <h2 id="walk-title">${t.disclosure}</h2>
        <p>${t.cafe}</p>
        <fieldset class="preferences" disabled>
          <legend class="visually-hidden">${t.decisions}</legend>
          <label><input type="checkbox" role="switch" id="give-district" checked><span>${t.shareArea}</span></label>
          <label><input type="checkbox" role="switch" id="prefer-fast"><span>${t.faster}</span></label>
        </fieldset>
        <p class="local-note">${t.localNote}</p>
      </div>
      <div class="journey">
        <div class="switchboard" aria-live="polite" aria-atomic="true">
          <div class="origin">${t.mainAgent}<span class="port"></span></div>
          <div class="branches">${branches}</div>
          <ul>${providers}</ul>
        </div>
        <p id="handoff" role="status">${t.localCaption}</p>
      </div>
    </div>
    <div class="inspect-line">
      <a id="full-example" href="playground/?scenario=places&amp;task=${wire}&amp;share=1&amp;fast=0">${t.openExample} ${arrow}</a>
      <details id="show-messages" hidden>
        <summary>${t.wireToggle} ${icon("chevron", 16)}</summary>
        <div class="wire-view">
          <div class="wire-menu">
            <div class="packet-tabs" role="group" aria-label="${t.inspector}"></div>
            ${copy(t)}
          </div>
          <pre tabindex="0"><code></code></pre>
        </div>
      </details>
    </div>
  </div>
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
