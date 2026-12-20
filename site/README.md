# Developer site

[Visit the site](https://tifoden.github.io/acp-continuity/) · [Try the playground](https://tifoden.github.io/acp-continuity/playground/)

## Local preview

From the repository root, use Node.js 22+ and Python 3 to build and serve the site.

```sh
cd site
npm ci
npm run build
npm run check
npm run dev
```

Open [localhost on port 4321](http://127.0.0.1:4321/). Run the build again after editing files. Use localhost or HTTPS for the playground so browser UUIDs and Web Workers are available.

## Editing

- Update the reference Markdown in `spec/`, `docs/`, the SDKs or the integrations. The build reads those sources directly. Tutorials live in `site/guides/`.
- Register new pages in `sections` in `build.mjs`. That list supplies the side navigation, search index and links between pages. `check.mjs` checks relative paths and fragment targets under a deployment prefix.
- `layout.mjs` defines the shared navigation. The homepage in `home.mjs` presents redacted project runs from `cases.mjs`. The cases describe router integrations, separate from the core A2A read profile.
- The original outlined wordmark and symbol live in `brand/`. Use ACP Continuity as the public name, Agent Coordination Protocol as the full protocol name and ACP as shorthand. Keep the component names ACP Router, ACP Bridge and ACP Runtime. Preserve all package names and protocol identifiers. `art.mjs` generates the cover illustration and icon. Run `node brand/share.mjs` in `site/` to regenerate the social preview.
- The build copies three Latin variable fonts from Fontsource along with their SIL Open Font Licenses. Headings use [Google Sans Flex](https://fonts.google.com/specimen/Google+Sans+Flex), body text and navigation use [Inter](https://fonts.google.com/specimen/Inter), and code uses [Google Sans Code](https://fonts.google.com/specimen/Google+Sans+Code).
- Set `SITE_URL` to override the public base URL in canonical links, social metadata and the sitemap. The build writes the static site to `site/dist/`. GitHub Actions checks pull requests and deploys successful builds of `main` to GitHub Pages.

## Languages and source documents

English lives at the original URLs. [Korean](https://tifoden.github.io/acp-continuity/ko/), [Japanese](https://tifoden.github.io/acp-continuity/ja/) and [Simplified Chinese](https://tifoden.github.io/acp-continuity/zh-hans/) use their own paths. Each page links to its equivalents. Navigation and search follow the selected path. A shared link opens in its stated language. Fonts for East Asian scripts come from the reader's system.

The English specification and schemas remain authoritative. Translations are provided for reference. Follow these steps when editing or adding a translation.

1. Check the page ID and the English source path in `sections` in [build.mjs](build.mjs). The empty ID maps to `quickstart.md`. Place translated Markdown in `locales/<language>/docs/<id>.md`. Use the same heading levels and order. The English heading IDs work across languages.
2. Keep code blocks, wire names, examples, units, protocol keywords and link destinations intact. Use sibling Markdown links for other translated documents and relative paths from the actual file for repository assets. The build resolves each destination before comparing it with the English page.
3. Translate the keys in [the English interface catalog](locales/en/ui.json) into `locales/<language>/ui.json`. Keep placeholders such as `{fields}` and `{name}`. Add the native name, path and supported task locale to [languages.mjs](languages.mjs) for a new language.
4. Run `npm run build`, `npm run check` and `npm test` from `site/`. Inspect the layout at mobile and desktop widths and compare the meaning with the English text. The structural checks cannot verify linguistic accuracy.

## Playground

**Your endpoints** connects directly from the browser to one to six trusted ACP 0.1 providers. Use a dedicated test environment and disposable read tokens. Never use production credentials or personal information. The browser must allow network access and the provider must permit the site origin through CORS. Only HTTPS origins and literal HTTP loopback addresses are accepted. Origins must have no path or trailing slash.

1. Enter the origins and discover their public cards. Choose a skill ID from the union of compatible skills. Each matching provider receives the chosen skill and policy during negotiation, even if it does not win.
2. Enter a different temporary bearer token per matching origin. Compare offers for a free, zero-retention read. Lowest estimated latency wins with entry order as the tiebreaker. Terms are provider declarations.
3. Supply synthetic JSON input and exactly the required context. Review the destination and values before approving. Editing the payload invalidates the preview. If a result is missing, check the provider before trying again.
4. Expand the log to inspect message bodies locally. Exported checks include origins, stages, timings, status and outcomes. Clear the session when done. A successful exchange verifies the observed messages. Use the [full provider probe](../spec/README.md#test-another-provider) separately for negative tests including replay and principal isolation.

To try this with the published SDK, download [provider.mjs](provider.mjs) into an empty directory, install `acp-continuity-client@0.4.0-draft.2` with npm and run `node provider.mjs`. Set `PLAYGROUND_ORIGIN=http://127.0.0.1:4321` for local preview. Stop the process to revoke its temporary token.

**Local examples** runs the home router and three local worker providers. The provider records are fixtures. No API keys, hosted model or billing account are needed. See [browser tests](tests/README.md) for full scenario and wire validation.

The task language is independent of the surrounding page. The Chinese interface uses `zh-Hans` and the sample tasks use `zh-CN` under the wire grammar. Add localized questions in `engine/exchange.js` and provider responses in `engine/specialist.js` together. Atlas and Relay accept all four demo languages. Index declines all non-English proposals. Use the [Korean code review example](https://tifoden.github.io/acp-continuity/ko/playground/?scenario=code&task=ko&share=1&fast=1) to inspect a language decline.

**Copy demo link** includes only the scenario ID, task locale and two switches. Each visit creates a fresh exchange. Questions, response bodies, session IDs and credentials are excluded from the URL.

To refresh the browser router after changing TypeScript, run these commands from the repository root and commit the generated files with the SDK change.

```sh
npm ci --prefix sdk/typescript
node site/engine/build.mjs
git diff -- site/engine/router.js site/engine/wire.js
```

The adapter replaces Node-specific transport and encoding operations. CI checks that the committed modules still match the SDK.

## Developer tools

The [interoperability workbench](https://tifoden.github.io/acp-continuity/interop/) bundles the wire schema and reference assertion lists. It checks complete JSON bodies and the internal consistency and coverage of imported reports locally. A passing report is a statement by its author. It cannot prove the identity of a server.

The [registry](https://tifoden.github.io/acp-continuity/registry/), [SDK catalog](https://tifoden.github.io/acp-continuity/sdks/) and [proposal register](https://tifoden.github.io/acp-continuity/process/) use versioned source files. Run `make adoption` at the repository root to check the directory, review process and OAuth example. Run `node tests/portal.mjs` from this folder after a build, optionally passing a deployed base URL with its trailing slash.
