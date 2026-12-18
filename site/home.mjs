// The diagram and transcript share a live browser exchange.
export function overview({ t, wire, path }, icon, copy) {
  const site = path ? "../" : "";
  const arrow = icon("arrow", 17);
  const routes = ["Atlas", "Relay", "Index"];
  const providers = routes
    .map(
      (name, index) =>
        `<li data-recipient="${name}"${index === 0 ? ' aria-current="true"' : ""}><i class="glyph g-${name}"></i><b>${name}</b><span class="received">${index ? t.onlyTerms : t.sentFields}</span></li>`,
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
  <div class="label-line"><b>ACP</b><span>Agent Connect Protocol</span></div>
  <div class="opening">
    <h1>${t.headingA}<br>${t.headingB}</h1>
    <p><strong>${t.pitch}</strong> ${t.brief}</p>
    <div class="entry"><a href="docs/">${t.quickstart}</a><a href="specification/">${t.specAction}</a></div>
  </div>
</section>
<section class="wrap demonstration" id="walkthrough" data-selected="Atlas" data-language="${wire}" aria-label="${t.interactive}">
  <div class="scenario-strip">
    <div class="samples">${["places", "code", "research"].map((s, i) => `<button type="button" data-sample="${s}" aria-pressed="${i === 0}">${t[s]}</button>`).join("")}</div>
    <a id="full-example" href="playground/?scenario=places&amp;task=${wire}&amp;share=1&amp;fast=0">${t.openExample} ${arrow}</a>
  </div>
  <div class="stage">
    <div class="rail">
      <div class="traffic" aria-hidden="true"><i></i><i></i><i></i></div>
      <ul class="agents">${providers}</ul>
      <fieldset class="preferences" disabled>
        <legend class="visually-hidden">${t.decisions}</legend>
        <label><input type="checkbox" role="switch" id="give-district" checked><span id="field-label">${t.shareArea}</span></label>
        <label><input type="checkbox" role="switch" id="prefer-fast"><span>${t.fast}</span></label>
      </fieldset>
    </div>
    <div class="thread">
      <div class="thread-head"><img src="${site}assets/symbol.svg" width="24" height="15" alt="">${t.mainAgent}<button id="rerun" aria-label="${t.again}" title="${t.again}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/></svg></button></div>
      <div class="transcript" aria-live="polite">
        <p class="bubble" id="prompt-text">${t.cafe}</p>
        <div class="hop"><i class="glyph g-Atlas"></i><b id="respondent">Atlas</b><span id="quote"></span></div>
        <p id="response-text"></p>
        <p id="handoff">${t.localCaption}</p>
      </div>
    </div>
  </div>
  <div class="inspect-line"><span class="local-note">${t.localNote}</span>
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
