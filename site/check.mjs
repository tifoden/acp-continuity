// Post-build check. Verify links at a non-root deployment prefix without network access.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("dist/", import.meta.url)));
let links = 0,
  pages = 0;
const prefix = "https://local.example/project/";
for (const f of readdirSync(".", { recursive: true })) {
  if (!f.endsWith("index.html")) continue;
  pages++;
  const html = readFileSync(f, "utf8");
  assert.equal((html.match(/<h1[ >]/g) || []).length, 1, f);
  assert(html.includes('lang="en"') && html.includes('rel="canonical"'), f);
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
for (const f of [
  "assets/GoogleSans.woff2",
  "assets/GoogleSansCode.woff2",
  "assets/GoogleSans-LICENSE.txt",
  "assets/GoogleSansCode-LICENSE.txt",
  "assets/exchange.js",
  "assets/specialist.js",
  "assets/share.png",
  "sitemap.xml",
  "wire/openapi.json",
  "wire/profile.schema.json",
])
  assert(existsSync(f), f);
console.log(
  "Verified " + links + " internal references across " + pages + " pages.",
);
