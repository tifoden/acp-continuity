# Check the browser exchange

Use Node.js 22+ and a local installation of Google Chrome or Chromium. From the repository root, run the following commands.

```sh
cd site
npm ci
node tests/engine.mjs
```

The test looks in common Chrome and Chromium installation directories. If your browser lives elsewhere, set `CHROME_BIN` to the executable's absolute path. Playwright Core uses your local browser. The test needs no site build, API key or provider account.

The script starts an ephemeral loopback server, mounts the engine under a path prefix and runs the real Web Workers in headless Chromium. It checks all three examples with sharing on and off and both speed choices across all four task languages. Index supports only English. The test requires a locale decline before it receives a non-English question. Each run verifies the decision, exchanged fields, offer terms and response correlation. A separate check tries to consume one local offer twice. The test blocks external requests and closes the browser and server on completion.

## Multilingual interface

Run `npm run build && npm run check && npm test` in `site/`. The interface test serves the build under a project prefix and checks both mobile and desktop widths for every language. It verifies section links, search, task locales, a language refusal and a fresh run from a copied link. It substitutes an in-memory clipboard in the test page.

Run `node tests/interface.mjs https://tifoden.github.io/acp-continuity/` after deployment to test the public pages.

## Homepage

Run `node tests/home.mjs` against the build or pass the public URL with a trailing slash. The test exercises four languages at three widths, checks the rendered fonts and logo, and opens each integration record. It verifies the playground link and rejects unexpected network activity.

## Browser interoperability

Run `npm run build && node tests/live.mjs` in the site directory. Two HTTP servers using the TypeScript provider implementation on separate origins negotiate with Chromium. Assertions cover token isolation, selection, context minimization, cancellation, editable payloads, a single approved read and report redaction.

## Optional schema validation

From `site/`, run the same checks with independent validation against [the wire schema](../../spec/profile.schema.json).

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 node tests/engine.mjs --schema
```

Alternatively, install `jsonschema` in a Python 3.11+ environment and run `node tests/engine.mjs --schema`. The script invokes `python3` unless `PYTHON` specifies another executable. Captured messages pass through stdin and remain in memory.

```text
PASS  48 browser combinations, 336 envelopes, 396 unique IDs, one-shot execution
PASS  336 envelopes conform to the ACP Continuity schema
```

A failure produces a nonzero exit code. These checks cover the local browser engine and its sample data. Use the [interoperability kit](../../spec/README.md) to test HTTP providers.
