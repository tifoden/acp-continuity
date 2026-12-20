import { assets, portal } from "./portal/pages.mjs";
import { languages } from "./languages.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  copyFileSync,
  cpSync,
  existsSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import hljs from "highlight.js";
import {
  repo,
  base,
  layout,
  home,
  playground,
  esc,
  icon,
  copy,
} from "./layout.mjs";
import { favicon, drawing } from "./art.mjs";

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(p, "utf8");
const dist = "dist/";
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/assets", { recursive: true });
function write(name, str) {
  mkdirSync(path.dirname(dist + name), { recursive: true });
  writeFileSync(dist + name, str);
}
for (const [family, slug] of [
  ["GoogleSansFlex", "google-sans-flex"],
  ["Inter", "inter"],
  ["GoogleSansCode", "google-sans-code"],
]) {
  const root = "node_modules/@fontsource-variable/" + slug;
  copyFileSync(
    `${root}/files/${slug}-latin-wght-normal.woff2`,
    dist + "assets/" + family + ".woff2",
  );
  copyFileSync(root + "/LICENSE", dist + "assets/" + family + "-LICENSE.txt");
}
for (const file of [
  "style.css",
  "surface.css",
  "home.css",
  "lab.css",
  "provider.mjs",
  "ui.js",
  "demo.js",
  "overview.js",
  "connect-example.js",
  "deepwiki.js",
  "share.png",
])
  if (existsSync(file)) copyFileSync(file, dist + "assets/" + file);
for (const file of readdirSync("engine").filter((s) => s.endsWith(".js")))
  copyFileSync("engine/" + file, dist + "assets/" + file);
for (const file of ["acp.svg", "symbol.svg"])
  copyFileSync("brand/" + file, dist + "assets/" + file);
write("assets/icon.svg", favicon);
copyFileSync("brand/touch.png", dist + "assets/touch.png");
write("assets/continuity.svg", drawing());
write("assets/continuity-small.svg", drawing(47));
write(".nojekyll", "");
for (const dir of ["fixtures", "contracts", "evidence"])
  cpSync("../spec/" + dir, dist + "wire/" + dir, { recursive: true });
for (const f of ["openapi.json", "profile.schema.json"])
  copyFileSync("../spec/" + f, dist + "wire/" + f);
execFileSync("python3", [
  "-B",
  "../spec/bundle.py",
  "dist/wire/acp-spec-0.1.zip",
]);
execFileSync("python3", [
  "-B",
  "../experiments/extensions/packet.py",
  "dist/wire/acp-extensions-v1.zip",
]);
cpSync("../spec/extensions", dist + "wire/extensions", { recursive: true });
const sections = {
  groupStart: [
    ["", "site/guides/quickstart.md"],
    ["bridge", "site/guides/bridge.md"],
    ["concepts", "site/guides/concepts.md"],
    ["python", "site/guides/python.md"],
    ["javascript", "site/guides/javascript.md"],
  ],
  groupProtocol: [
    ["specification", "spec/PROTOCOL.md"],
    ["extensions", "site/guides/extensions.md"],
    ["baseline", "spec/BASELINE.md"],
    ["contracts", "docs/CONTRACTS.md"],
  ],
  groupSDKs: [
    ["python-sdk", "docs/PYTHON.md"],
    ["typescript-sdk", "sdk/typescript/README.md"],
  ],
  groupIntegrations: [
    ["connect", "site/guides/connect.md"],
    ["poppy", "site/guides/poppy.md"],
    ["consult", "integrations/consult/README.md"],
    ["http", "integrations/http/README.md"],
    ["mcp", "docs/MCP.md"],
    ["a2a", "integrations/a2a/README.md"],
  ],
  groupTesting: [
    ["provider-tests", "spec/README.md"],
    ["home-tests", "spec/home/README.md"],
    ["deployment", "docs/DEPLOYMENT.md"],
    ["verification", "docs/VERIFICATION.md"],
  ],
  groupProject: [
    ["governance", "GOVERNANCE.md"],
    ["contributing", "CONTRIBUTING.md"],
    ["releases", "CHANGELOG.md"],
    ["security", "SECURITY.md"],
  ],
};
const entries = Object.entries(sections).flatMap(([section, rows]) =>
  rows.map(([id, file]) => ({
    section,
    id,
    label: id || "quickstart",
    file,
    slug:
      id === "specification"
        ? "specification/"
        : "docs/" + (id ? id + "/" : ""),
  })),
);
const colors = (s, lang = "json") =>
  hljs.getLanguage(lang)
    ? hljs.highlight(s, { language: lang, ignoreIllegals: true }).value
    : esc(s);
const slugify = (t) =>
  t
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const clean = (t) =>
  t
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&[a-z0-9#]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
// All translations share English section IDs. Deep links survive a language change.
const parse = (src) =>
  marked.parse(src.replace(/^# .+\n/, ""), { async: false });
const headings = (html) => [...html.matchAll(/<h([23])>(.*?)<\/h\1>/g)];
const english = JSON.parse(read("locales/en/ui.json"));
assets(write);
const pages = [];
let indexSize = 0;
for (const language of languages) {
  const { lang, path: prefix } = language;
  const strings = JSON.parse(read(`locales/${lang}/ui.json`));
  assert.deepEqual(
    Object.keys(strings).sort(),
    Object.keys(english).sort(),
    lang + " UI keys",
  );
  const placeholders = (str) => (str.match(/\{\w+\}/g) || []).sort();
  for (const [k, v] of Object.entries(strings)) {
    assert(typeof v === "string" && v.trim(), lang + " " + k);
    assert.deepEqual(placeholders(v), placeholders(english[k]), lang + " " + k);
  }
  const t = Object.fromEntries(
    Object.entries(strings).map(([k, v]) => [k, esc(v)]),
  );
  const locale = { ...language, t };
  const search = [];
  for (const [i, page] of entries.entries()) {
    const { slug, file } = page;
    const section = strings[page.section],
      label = strings[page.label];
    const root = "../".repeat(slug.split("/").length - 1);
    const site = root + (prefix ? "../" : "");
    const original = read("../" + file).trim();
    const translated = `site/locales/${lang}/docs/${page.label}.md`;
    const source = prefix ? read("../" + translated).trim() : original;
    // Resolve relative Markdown links where the file actually lives on GitHub.
    // Treat links to sibling translations as the corresponding reference document.
    const targetOf = (href, from) => {
      if (/^(?:https?:|#|mailto:)/.test(href)) return href;
      const [name, hash] = href.split("#");
      let target = path.posix.normalize(
        path.posix.join(path.posix.dirname(from), decodeURIComponent(name)),
      );
      const sibling = entries.find(
        (e) => target === `site/locales/${lang}/docs/${e.label}.md`,
      );
      return (sibling?.file || target) + (hash ? "#" + hash : "");
    };
    const sourcePath = prefix ? translated : file;
    assert(/^# .+\n/.test(source), translated + " title");
    const originalHtml = parse(original);
    const anchors = headings(originalHtml);
    const html = parse(source);
    if (prefix) {
      const blocks = (s) => s.match(/<pre>[\s\S]*?<\/pre>/g) || [];
      const targets = (s, from) =>
        [...s.matchAll(/href="([^"]+)"/g)]
          .map((m) => targetOf(m[1], from))
          .sort();
      assert.deepEqual(
        blocks(html),
        blocks(originalHtml),
        translated + " code differs from source",
      );
      // A dropped NOT or a changed field name can invert a protocol requirement.
      for (const pattern of [
        /<code>[^<]+<\/code>/g,
        /\b(?:MUST NOT|MUST|SHOULD|MAY)\b/g,
      ]) {
        const tokens = (fragment) => (fragment.match(pattern) || []).sort();
        assert.deepEqual(
          tokens(html),
          tokens(originalHtml),
          translated + " changed a technical term",
        );
      }
      assert.deepEqual(
        targets(html, sourcePath),
        targets(originalHtml, file),
        translated + " links differ from source",
      );
      assert.deepEqual(
        headings(html).map((h) => h[1]),
        anchors.map((h) => h[1]),
        translated + " heading structure",
      );
    }
    // Use the short public name in navigation and headings. Published
    // profile documents, examples and links retain their original identifiers.
    const h1 =
      page.id === "specification"
        ? "ACP " + strings.spec
        : source
            .split("\n")[0]
            .replace(/^# /, "")
            .replace("ACP Continuity", "ACP");
    const toc = [];
    const renderer = new marked.Renderer();
    renderer.code = ({ text, lang }) => {
      const language = lang || "text";
      return `<div class="codeblock"><div class="code-label"><span>${esc(language)}</span>${copy(t)}</div><pre tabindex="0"><code>${colors(text, language)}</code></pre></div>`;
    };
    let article = marked
      .parse(source.replace(/^# .+\n/, ""), { renderer, async: false })
      .replace(/<h([23])>(.*?)<\/h\1>/g, (_, n, heading) => {
        let id = slugify(anchors[toc.length][2]);
        if (toc.some((s) => s.id === id)) id += "-" + toc.length;
        toc.push({ n, t: clean(heading), id });
        return `<h${n} id="${id}">${heading}<a class="anchor" aria-label="${t.link}" href="#${id}">#</a></h${n}>`;
      })
      .replace(/<table>/g, '<div class="scroll"><table>')
      .replace(/<\/table>/g, "</table></div>")
      .replace(/href="([^"]+)"/g, (_, href) => {
        if (href.startsWith(repo + "/blob/main/")) {
          let match = entries.find(
            (e) => e.file === href.slice((repo + "/blob/main/").length),
          );
          if (match) return 'href="' + root + match.slug + '"';
        }
        if (/^(?:https?:|#|mailto:)/.test(href)) return _;
        const [target, hash] = targetOf(href, sourcePath).split("#");
        const mapped = entries.find((e) => e.file === target);
        if (mapped)
          return 'href="' + root + mapped.slug + (hash ? "#" + hash : "") + '"';
        if (target.startsWith("spec/") && target.endsWith(".json"))
          return (
            'href="' +
            site +
            "wire/" +
            target.slice(5) +
            (hash ? "#" + hash : "") +
            '"'
          );
        if (target === "README.md") return 'href="' + root + '"';
        if (!existsSync("../" + target))
          throw new Error(
            "Broken documentation link: " + file + " -> " + target,
          );
        return (
          'href="' +
          repo +
          (target.endsWith("/") ? "/tree/main/" : "/blob/main/") +
          target +
          (hash ? "#" + hash : "") +
          '"'
        );
      });
    if (page.id === "connect") {
      article += `<script type="module" src="${site}assets/connect-example.js"></script>`;
    }
    const desc = clean(html.replace(/<pre[\s\S]*?<\/pre>/g, "")).slice(0, 155);
    search.push({
      title: label,
      slug,
      section,
      body: clean(h1 + " " + html.split("<h2>")[0]),
    });
    for (const s of toc.filter((s) => s.n === "2")) {
      const segment =
        article.split('id="' + s.id + '">')[1]?.split("<h2")[0] || "";
      search.push({
        title: s.t,
        section: label,
        slug: slug + "#" + s.id,
        body: clean(segment),
      });
    }
    const side = Object.entries(sections)
      .map(
        ([title, list]) =>
          `<div class="rail-group"><h3>${t[title]}</h3>${list.map(([key]) => `<a href="${root}${entries.find((e) => e.id === key).slug}" ${key === page.id ? 'aria-current="page"' : ""}>${t[key || "quickstart"]}</a>`).join("")}</div>`,
      )
      .join("");
    const bottom = [entries[i - 1], entries[i + 1]]
      .map((e, k) =>
        e
          ? `<a href="${root}${e.slug}"><small>${k ? t.next : t.previous}</small>${k ? "" : "← "}${t[e.label]}${k ? " →" : ""}</a>`
          : "<span></span>",
      )
      .join("");
    const resources =
      slug === "specification/"
        ? `<div class="resources"><span>${t.draft}</span><a href="${site}wire/profile.schema.json">JSON Schema ${icon("next", 14)}</a><a href="${site}wire/openapi.json">OpenAPI 3.1 ${icon("next", 14)}</a></div>`
        : page.id === "extensions"
          ? `<div class="resources"><a download href="${site}wire/acp-extensions-v1.zip">Spec ZIP ${icon("download", 14)}</a><a download href="${site}wire/acp-interop-v1.zip">Interop ZIP ${icon("download", 14)}</a><a href="${site}wire/acp-extensions-v1.zip.sha256">SHA-256</a><a href="${site}wire/extensions/schema.json">JSON Schema</a><a href="${site}wire/extensions/vectors.json">vectors.json</a></div>`
          : "";
    const reference = prefix
      ? `<div class="translation"><span>${page.id === "specification" ? t.canonical : t.translation}</span><a class="original" hreflang="en" href="${site}${slug}">${t.original} ${icon("arrow", 13)}</a></div>`
      : "";
    const report = ["provider-tests", "home-tests", "verification"].includes(
      page.id,
    )
      ? `<aside class="report"><a class="text-link" href="${repo}/issues/new?template=interop.yml">${t.report} ${icon("next", 15)}</a>${t.reportNote}</aside>`
      : "";
    const body = `<div class="docwrap">
 <button id="contents" aria-expanded="false" aria-controls="docsnav">${icon("menu", 18)} ${t.browse} ${icon("chevron", 16)}</button>
 <aside id="docsnav"><nav aria-label="${t.documentation}">${side}</nav></aside>
 <article><div class="crumb">${esc(section)} <span>/</span> ${esc(label)}</div><h1>${esc(h1)}</h1>${reference}${resources}${article}${page.id === "specification" ? `<aside class="report"><a class="text-link" href="${root}docs/poppy/">${t.poppy} ${icon("next", 14)}</a>${t.optionalProfile}</aside>` : ""}${report}<nav class="prevnext">${bottom}</nav></article>
 <div class="toc"><nav aria-label="${t.sectionLinks}"><b>${t.toc}</b>${toc
   .filter((s) => s.n === "2")
   .map((s) => `<a href="#${s.id}">${esc(s.t)}</a>`)
   .join(
     "",
   )}<hr><a class="source" href="${repo}/blob/main/${sourcePath}">${t.source} ${icon("next", 14)}</a></nav></div></div>`;
    write(
      prefix + slug + "index.html",
      layout({ locale, slug, title: h1, desc, body, mode: "docs" }),
    );
  }
  write(
    "assets/index-" + lang + ".js",
    "window.acpIndex=" +
      JSON.stringify(search) +
      ";window.acpText=" +
      JSON.stringify(strings) +
      ";",
  );
  pages.push(...portal(locale, write));
  write(prefix + "index.html", home(locale));
  write(prefix + "playground/index.html", playground(locale));
  pages.push(
    ...["", "playground/", ...entries.map((e) => e.slug)].map(
      (slug) => prefix + slug,
    ),
  );
  indexSize += search.length;
}
write(
  "sitemap.xml",
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    pages.map((p) => "<url><loc>" + base + "/" + p + "</loc></url>").join("") +
    "</urlset>",
);
write(
  "robots.txt",
  "User-agent: *\nAllow: /\nSitemap: " + base + "/sitemap.xml\n",
);
write(
  "404.html",
  layout({
    locale: { ...languages[0], t: english },
    title: "Page not found",
    desc: "Page not found",
    body:
      '<div class="wrap lab"><h1>Page not found</h1><a class="button primary" href="' +
      base +
      '/docs/">Browse documentation</a></div>',
  }).replace("<head>", '<head><base href="' + base + '/">'),
);
console.log(
  "Generated " + pages.length + " pages with " + indexSize + " search entries.",
);
