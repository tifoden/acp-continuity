// Rebuild from the repository root after installing sdk/typescript dev dependencies.
// node site/engine/build.mjs
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";

const sdk = new URL("../../sdk/typescript/", import.meta.url);
const ts = createRequire(new URL("package.json", sdk))("typescript");
function generate(source, target, replacements) {
  let input = readFileSync(new URL("src/" + source, sdk), "utf8");
  for (const [before, after] of replacements) {
    if (!input.includes(before))
      throw new Error("SDK changed. Review browser adapter for " + source);
    input = input.replace(before, after);
  }
  const { outputText } = ts.transpileModule(input, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  });
  if (/node:|\bBuffer\b|\.\/provider\.js/.test(outputText))
    throw new Error("Node dependency in " + target);
  const banner =
    "// Generated with site/engine/build.mjs from sdk/typescript/src/" +
    source +
    ".\n";
  writeFileSync(new URL(target, import.meta.url), banner + outputText);
}
generate("wire.ts", "wire.js", [
  [
    "import { randomUUID } from 'node:crypto';",
    "const randomUUID = () => crypto.randomUUID();",
  ],
  ["Buffer.from(", "new TextEncoder().encode("],
]);
generate("index.ts", "router.js", [
  ["from './transport.js'", "from './ports.js'"],
  [
    "export { Provider, serve, type ReadSkill, type Call, type ProviderOptions } from './provider.js';",
    "",
  ],
]);
generate("signed.ts", "signed.js", []);
