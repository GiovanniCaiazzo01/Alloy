# Alloy guides

Read the [quick start](src/content/docs/index.md) or browse the Markdown sources
for [concepts](src/content/docs/concepts.md), [Studio](src/content/docs/studio.md),
[CLI](src/content/docs/cli.md), [configuration](src/content/docs/configuration.md),
[local MCP](src/content/docs/mcp.md), [recipes](src/content/docs/recipes.md),
[contributions](src/content/docs/contributing.md) and the [JavaScript API](src/content/docs/api.md).
Links inside articles resolve from the root of the Starlight site.

The docs have their own package to keep the Studio build and portable HTML independent.
With Node 24 and a cache containing Astro, Starlight, Sharp and their dependencies,
run these commands from the repository root.

```sh
npm ci --prefix site --offline --ignore-scripts
ASTRO_TELEMETRY_DISABLED=1 npm run build --prefix site
ASTRO_TELEMETRY_DISABLED=1 npm run preview --prefix site
```

Open the loopback address printed by Astro. The static output belongs in
`site/dist/`. The Studio preview at `/Alloy/` serves a separate application.

After building the site, use the [root quick start](../README.md#quick-start)
prerequisites and install the root dependencies. With the matching Playwright
Chromium available, run these checks from the repository root.

```sh
npm run build && npm run test:library && node scripts/check-guides.mjs
```

The script starts its own loopback preview, follows the desktop and mobile
sidebar links, and checks rendered headings and anchors. It also checks the
command examples, offline Studio, both screenshots and demo playback.
