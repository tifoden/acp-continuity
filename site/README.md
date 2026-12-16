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
- `layout.mjs` contains the page templates. `art.mjs` generates the protocol diagram and icon as SVG. The build copies the Latin variable fonts [Google Sans](https://fonts.google.com/specimen/Google+Sans) and [Google Sans Code](https://fonts.google.com/specimen/Google+Sans+Code) from Fontsource along with their SIL Open Font Licenses.
- Set `SITE_URL` to override the public base URL in canonical links, social metadata and the sitemap. The build writes the static site to `site/dist/`. GitHub Actions checks pull requests and deploys successful builds of `main` to GitHub Pages.

## Playground

Each exchange runs the home router and three local worker providers. The provider records are fixtures. No API keys, hosted model or billing account are needed. See [browser tests](tests/README.md) for full scenario and wire validation.

To refresh the browser router after changing TypeScript, run these commands from the repository root and commit the generated files with the SDK change.

```sh
npm ci --prefix sdk/typescript
node site/engine/build.mjs
git diff -- site/engine/router.js site/engine/wire.js
```

The adapter replaces Node-specific transport and encoding operations. CI checks that the committed modules still match the SDK.
