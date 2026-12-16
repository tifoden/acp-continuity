# Check the browser exchange

Use Node.js 22+ and a local installation of Google Chrome or Chromium. From the repository root, run the following commands.

```sh
cd site
npm install --no-save --package-lock=false playwright-core
node tests/engine.mjs
```

The test looks in common Chrome and Chromium installation directories. If your browser lives elsewhere, set `CHROME_BIN` to the executable's absolute path. Playwright Core uses your local browser. The test needs no site build, API key or provider account.

The script starts an ephemeral loopback server, mounts the engine under a path prefix and runs the real Web Workers in headless Chromium. It checks all three examples with sharing on and off and both speed choices. Each run verifies the decision, exchanged fields, offer terms and response correlation. A separate check tries to consume one local offer twice. The test blocks external requests and closes the browser and server on completion.

## Optional schema validation

From `site/`, run the same checks with independent validation against [the wire schema](../../spec/profile.schema.json).

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 node tests/engine.mjs --schema
```

Alternatively, install `jsonschema` in a Python 3.11+ environment and run `node tests/engine.mjs --schema`. The script invokes `python3` unless `PYTHON` specifies another executable. Captured messages pass through stdin and remain in memory.

```text
PASS  12 browser combinations, 84 envelopes, 108 unique IDs, one-shot execution
PASS  84 envelopes conform to the ACP Continuity schema
```

A failure produces a nonzero exit code. These checks cover the local browser engine and its sample data. Use the [interoperability kit](../../spec/README.md) to test HTTP providers.
