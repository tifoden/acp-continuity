export function lab(t, site) {
  return `<div class="switcher"><button id="remote" aria-pressed="true">${t.live}</button><button id="practice" aria-pressed="false">${t.practice}</button></div>
<section class="bench" id="bench">
<div class="setup">
<h2>${t.providersLive}</h2>
<p>${t.disposable}</p>
<div id="origins"></div>
<div class="actions"><button id="add">＋ ${t.morePeer}</button><button id="clear">${t.clearLive}</button></div>
<button class="primary button" id="discover">${t.discoverLive}</button>
<section id="terms" hidden>
<label>${t.capabilityLive}<select id="skill"></select></label>
<label>${t.taskLanguage}<input id="locale" value="en" maxlength="6" autocomplete="off"></label>
<p>${t.readLive}</p>
<button class="primary button" id="propose">${t.proposeLive}</button>
</section>
<section id="work" hidden>
<label>${t.input} · JSON<textarea id="input" rows="4" spellcheck="false" autocomplete="off">{"query":"Hello, ACP"}</textarea></label>
<label>Context · JSON<textarea id="context" rows="3" spellcheck="false" autocomplete="off">{}</textarea></label>
<button id="review" class="primary button">${t.reviewLive}</button></section>
<details class="help"><summary>${t.networkHelp}</summary><p>${t.corsLive}</p>
<pre>Access-Control-Allow-Origin: <span id="siteOrigin"></span>
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Authorization, Content-Type, A2A-Version, A2A-Extensions</pre>
<a href="../docs/provider-tests/#test-another-provider">${t.cliLive} ↗</a></details>
</div>
<div class="exchange-report">
<div class="reporthead"><h2>${t.logLive}</h2><button id="save" disabled>${t.saveLive} ↓</button></div>
<p role="status" id="note">${t.idleLive}</p>
<div id="events"></div><ol id="plan"><li>GET  /.well-known/agent-card.json</li><li>propose → offer / decline</li><li>accept → result</li></ol><details class="help"><summary>${t.quickstart} · Node.js 22+</summary>
<a href="${site}assets/provider.mjs" download>provider.mjs ↓</a>
<pre>npm install https://github.com/tifoden/acp-continuity/releases/download/npm-v0.4.0-draft.2/acp-continuity-client-0.4.0-draft.2.tgz
<span id="startCommand"></span>node provider.mjs</pre><p>${t.fixtureLive}</p></details>
<section id="consent" hidden><h3>${t.reviewLive}</h3><p id="destination"></p><pre id="preview"></pre><div class="actions"><button class="primary button" id="approve">${t.onceLive}</button><button id="cancel">${t.cancelLive}</button></div></section>
<section id="output" hidden><h3>${t.returnLive}</h3><pre id="returned"></pre></section>
</div></section>`;
}
