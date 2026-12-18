import { languages } from "./languages.mjs";
import { base } from "./layout.mjs";
// Post-build check. Verify links at a non-root deployment prefix without network access.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("dist/", import.meta.url)));
let links = 0,
  pages = 0;
const sitemap = readFileSync("sitemap.xml", "utf8");
const englishPages = readdirSync(".", { recursive: true }).filter(
  (f) =>
    f.endsWith("index.html") &&
    !languages.some((l) => l.path && f.startsWith(l.path)),
);
const prefix = "https://local.example/project/";
for (const f of readdirSync(".", { recursive: true })) {
  if (!f.endsWith("index.html")) continue;
  pages++;
  const html = readFileSync(f, "utf8");
  assert.equal((html.match(/<h1[ >]/g) || []).length, 1, f);
  const { lang, path: dir } =
    languages.find((l) => l.path && f.startsWith(l.path)) || languages[0];
  const route = f.slice(dir.length, -"index.html".length);
  const canonical = base + "/" + dir + route;
  assert(html.includes(`<html lang="${lang}"`), f);
  assert(html.includes(`rel="canonical" href="${canonical}"`), f);
  assert(sitemap.includes(`<loc>${canonical}</loc>`), f);
  assert(html.includes("assets/index-" + lang + ".js"), f);
  assert(!/>undefined<|="undefined"/.test(html), f);
  for (const other of languages) {
    assert(
      html.includes(
        `rel="alternate" hreflang="${other.lang}" href="${base}/${other.path}${route}"`,
      ),
      f,
    );
    const a = html.match(
      new RegExp(
        `<a lang="${other.lang}" hreflang="${other.lang}" href="([^"]+)"`,
      ),
    );
    assert(a, f + " missing language link for " + other.lang);
    assert.equal(
      new URL(a[1], new URL(f, prefix)).href,
      prefix + other.path + route,
      f + " language link",
    );
  }
  const ids = (s) => [...s.matchAll(/<h[23] id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    ids(html),
    ids(readFileSync(route + "index.html", "utf8")),
    f + " section IDs",
  );
  assert(!/github\.com\/OWNER|\/Users\//.test(html), f);
  for (const [, href] of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
    if (/^(?:https?:|mailto:)/.test(href)) continue;
    const link = new URL(href, new URL(f, prefix));
    assert(link.href.startsWith(prefix), f + " escaped site root " + href);
    let relative =
      decodeURIComponent(link.pathname.slice("/project/".length)) || ".";
    assert(existsSync(relative), f + " → " + href);
    if (statSync(relative).isDirectory())
      relative = path.join(relative, "index.html");
    assert(existsSync(relative), relative);
    if (relative.endsWith(".html") && link.hash)
      assert(
        readFileSync(relative, "utf8").includes(
          'id="' + link.hash.slice(1) + '"',
        ),
        f + " → " + href,
      );
    links++;
  }
}
assert.equal(pages, englishPages.length * languages.length);
assert.equal((sitemap.match(/<loc>/g) || []).length, pages);
for (const f of [
  "assets/acp.svg",
  "assets/symbol.svg",
  "assets/continuity.svg",
  "assets/continuity-small.svg",
  "assets/home.css",
  "assets/overview.js",
  "assets/GoogleSansFlex.woff2",
  "assets/Inter.woff2",
  "assets/GoogleSansCode.woff2",
  "assets/GoogleSansFlex-LICENSE.txt",
  "assets/Inter-LICENSE.txt",
  "assets/GoogleSansCode-LICENSE.txt",
  "assets/exchange.js",
  "assets/specialist.js",
  "assets/share.png",
  "sitemap.xml",
  "wire/openapi.json",
  "wire/acp-spec-0.1.zip",
  "wire/acp-spec-0.1.zip.sha256",
  "wire/profile.schema.json",
  "wire/acp-interop-v1.zip",
  "wire/acp-interop-v1.zip.sha256",
  "wire/acp-extensions-v1.zip",
  "wire/acp-extensions-v1.zip.sha256",
])
  assert(existsSync(f), f);
console.log(
  "Verified " + links + " internal references across " + pages + " pages.",
);
