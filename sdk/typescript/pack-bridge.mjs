import { copyFileSync, mkdirSync, rmSync } from "node:fs";
const dest = new URL("./dist/bridge/acp_continuity/", import.meta.url);
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const name of [
  "__init__",
  "actions",
  "adapt",
  "answer",
  "asgi",
  "bridge",
  "client",
  "provider",
  "transport",
  "wire",
]) {
  copyFileSync(
    new URL("../../src/acp_continuity/" + name + ".py", import.meta.url),
    new URL(name + ".py", dest),
  );
}
