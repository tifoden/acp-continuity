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
import { favicon } from "./art.mjs";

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
  ["GoogleSans", "google-sans"],
  ["GoogleSansCode", "google-sans-code"],
]) {
  const root = "node_modules/@fontsource-variable/" + slug;
  copyFileSync(
    root + "/files/" + slug + "-latin-wght-normal.woff2",
    dist + "assets/" + family + ".woff2",
  );
  copyFileSync(root + "/LICENSE", dist + "assets/" + family + "-LICENSE.txt");
}
for (const file of ["style.css", "ui.js", "demo.js", "share.png"])
  if (existsSync(file)) copyFileSync(file, dist + "assets/" + file);
for (const file of readdirSync("engine").filter((s) => s.endsWith(".js")))
  copyFileSync("engine/" + file, dist + "assets/" + file);
write("assets/icon.svg", favicon);
write(".nojekyll", "");
for (const dir of ["fixtures", "contracts", "evidence"])
  cpSync("../spec/" + dir, dist + "wire/" + dir, { recursive: true });
for (const f of ["openapi.json", "profile.schema.json"])
  copyFileSync("../spec/" + f, dist + "wire/" + f);
const sections = {
  "Start here": [
    ["", "Quickstart", "site/guides/quickstart.md"],
    ["concepts", "Core concepts", "site/guides/concepts.md"],
    ["python", "Python tutorial", "site/guides/python.md"],
    ["javascript", "Node.js tutorial", "site/guides/javascript.md"],
  ],
  Protocol: [
    ["specification", "Wire specification", "spec/PROTOCOL.md"],
    ["baseline", "Minimum implementation", "spec/BASELINE.md"],
    ["contracts", "Skill contracts", "docs/CONTRACTS.md"],
  ],
  SDKs: [
    ["python-sdk", "Python", "docs/PYTHON.md"],
    ["typescript-sdk", "TypeScript", "sdk/typescript/README.md"],
  ],
  Integrations: [
    ["consult", "MCP host", "integrations/consult/README.md"],
    ["http", "HTTP adapter", "integrations/http/README.md"],
    ["mcp", "MCP tools", "docs/MCP.md"],
    ["a2a", "A2A client", "integrations/a2a/README.md"],
  ],
  "Testing & operations": [
    ["provider-tests", "Provider tests", "spec/README.md"],
    ["home-tests", "Home tests", "spec/home/README.md"],
    ["deployment", "Deployment", "docs/DEPLOYMENT.md"],
    ["verification", "Test results", "docs/VERIFICATION.md"],
  ],
  Project: [
    ["governance", "Governance", "GOVERNANCE.md"],
    ["contributing", "Contributing", "CONTRIBUTING.md"],
    ["releases", "Release notes", "CHANGELOG.md"],
    ["security", "Security", "SECURITY.md"],
  ],
};
const entries = Object.entries(sections).flatMap(([section, rows]) =>
  rows.map(([id, label, file]) => ({
    section,
    id,
    label,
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
const search = [];
for (const [i, page] of entries.entries()) {
  const { section, slug, label, file } = page;
  const root = "../".repeat(slug.split("/").length - 1);
  const source = read("../" + file).trim();
  const h1 = source.split("\n")[0].replace(/^# /, "");
  const toc = [];
  const html = marked.parse(source.replace(/^# .+\n/, ""), {
    renderer: undefined,
    async: false,
  });
  const renderer = new marked.Renderer();
  renderer.code = ({ text, lang }) => {
    const language = lang || "text";
    return `<div class="codeblock"><div class="code-label"><span>${esc(language)}</span>${copy}</div><pre tabindex="0"><code>${colors(text, language)}</code></pre></div>`;
  };
  let article = marked
    .parse(source.replace(/^# .+\n/, ""), { renderer, async: false })
    .replace(/<h([23])>(.*?)<\/h\1>/g, (_, n, t) => {
      let id = slugify(t);
      if (toc.some((s) => s.id === id)) id += "-" + toc.length;
      toc.push({ n, t: clean(t), id });
      return `<h${n} id="${id}">${t}<a class="anchor" aria-label="Link to section" href="#${id}">#</a></h${n}>`;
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
      const [name, hash] = href.split("#");
      const target = path.posix.normalize(
        path.posix.join(path.dirname(file), decodeURIComponent(name)),
      );
      const mapped = entries.find((e) => e.file === target);
      if (mapped)
        return 'href="' + root + mapped.slug + (hash ? "#" + hash : "") + '"';
      if (target.startsWith("spec/") && target.endsWith(".json"))
        return (
          'href="' +
          root +
          "wire/" +
          target.slice(5) +
          (hash ? "#" + hash : "") +
          '"'
        );
      if (target === "README.md") return 'href="' + root + '"';
      if (!existsSync("../" + target))
        throw new Error("Broken documentation link: " + file + " -> " + target);
      return (
        'href="' +
        repo +
        (target.endsWith("/") ? "/tree/main/" : "/blob/main/") +
        target +
        (hash ? "#" + hash : "") +
        '"'
      );
    });
  const desc = clean(html.replace(/<pre[\s\S]*?<\/pre>/g, "")).slice(0, 155);
  search.push({ title: label, slug, section, body: clean(h1 + " " + desc) });
  for (const s of toc.filter((s) => s.n === "2")) {
    const segment =
      article.split('id="' + s.id + '">')[1]?.split("<h2")[0] || "";
    search.push({
      title: s.t,
      section: label,
      slug: slug + "#" + s.id,
      body: clean(segment).slice(0, 900),
    });
  }
  const side = Object.entries(sections)
    .map(
      ([title, list]) =>
        `<div class="rail-group"><h3>${esc(title)}</h3>${list.map(([key, l]) => `<a href="${root}${entries.find((e) => e.id === key).slug}" ${key === page.id ? 'aria-current="page"' : ""}>${esc(l)}</a>`).join("")}</div>`,
    )
    .join("");
  const bottom = [entries[i - 1], entries[i + 1]]
    .map((e, k) =>
      e
        ? `<a href="${root}${e.slug}"><small>${k ? "Next" : "Previous"}</small>${k ? "" : "← "}${esc(e.label)}${k ? " →" : ""}</a>`
        : "<span></span>",
    )
    .join("");
  const resources =
    slug === "specification/"
      ? `<div class="resources"><a href="${root}wire/profile.schema.json">JSON Schema ${icon("next", 14)}</a><a href="${root}wire/openapi.json">OpenAPI 3.1 ${icon("next", 14)}</a></div>`
      : "";
  const body = `<div class="docwrap">
 <button id="contents" aria-expanded="false" aria-controls="docsnav">${icon("menu", 18)} Browse docs ${icon("chevron", 16)}</button>
 <aside id="docsnav"><nav aria-label="Documentation">${side}</nav></aside>
 <article><div class="crumb">${esc(section)} <span>/</span> ${esc(label)}</div><h1>${esc(h1)}</h1>${resources}${article}<nav class="prevnext">${bottom}</nav></article>
 <div class="toc"><nav aria-label="Section links"><b>On this page</b>${toc
   .filter((s) => s.n === "2")
   .map((s) => `<a href="#${s.id}">${esc(s.t)}</a>`)
   .join(
     "",
   )}<hr><a class="source" href="${repo}/blob/main/${file}">View source ${icon("next", 14)}</a></nav></div></div>`;
  write(
    slug + "index.html",
    layout({ slug, title: h1, desc, body, mode: "docs" }),
  );
}
const steps = [
  [
    "Propose",
    "Ask for terms without revealing the question or any memory values.",
    "propose",
  ],
  [
    "Compare offers",
    "Check the price, time estimate and requested fields against local policy.",
    "offer",
  ],
  [
    "Delegate",
    "Send the input and approved fields to one provider using a one-time offer.",
    "accept",
  ],
  [
    "Return the result",
    "Verify the response and continue the conversation at home.",
    "result",
  ],
].map(([t, s, key]) => {
  const payload = JSON.parse(read("../spec/fixtures/" + key + ".json")).message
    .parts[0].data;
  return [t, s, key + ".json", colors(JSON.stringify(payload, null, 2))];
});
write("assets/index.js", "window.acpIndex=" + JSON.stringify(search) + ";");
write("index.html", home(steps));
write("playground/index.html", playground());
const pages = ["", "playground/", ...entries.map((e) => e.slug)];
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
    title: "Page not found",
    desc: "Page not found",
    body:
      '<div class="wrap lab"><h1>Page not found</h1><a class="button primary" href="' +
      base +
      '/docs/">Browse documentation</a></div>',
  }).replace("<head>", '<head><base href="' + base + '/">'),
);
console.log(
  "Generated " +
    pages.length +
    " pages with " +
    search.length +
    " search entries.",
);
