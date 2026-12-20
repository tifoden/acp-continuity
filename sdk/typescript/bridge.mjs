#!/usr/bin/env node
// Use the same packaged consent and recovery code on both registries.
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const args = process.argv.slice(2);
const root = fileURLToPath(new URL("./dist/bridge/", import.meta.url));
const entry = [
  "-I",
  "-B",
  "-c",
  "import sys; sys.path.insert(0,sys.argv.pop(1)); from acp_continuity.bridge import main; main()",
  root,
  ...args,
];
const mcp = args.includes("--mcp") || args.some((a) => a.startsWith("--mcp="));
const python =
  process.env.ACP_PYTHON ||
  (process.platform === "win32" ? "python" : "python3");
const check =
  "import sys; assert sys.version_info >= (3,11)" +
  (mcp
    ? "; import importlib.metadata as m; assert m.version('mcp') == '2.3.0'"
    : "");
const local =
  spawnSync(python, ["-I", "-c", check], { stdio: "ignore" }).status === 0;
const useUv = !local && !process.env.ACP_PYTHON;
if (!local && !useUv) {
  console.error(
    "Check ACP_PYTHON. Python 3.11+ is required. MCP needs mcp==2.3.0.",
  );
  process.exit(1);
}
const proc = spawn(
  useUv ? "uv" : python,
  useUv
    ? [
        "run",
        "--no-project",
        "--python",
        "3.13",
        ...(mcp ? ["--with", "mcp==2.3.0"] : []),
        "python",
        ...entry,
      ]
    : entry,
  { stdio: "inherit" },
);
proc.on("error", () => {
  console.error(
    "Install uv or set ACP_PYTHON to a Python 3.11+ interpreter with the required dependencies.",
  );
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => proc.kill(signal));
proc.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
