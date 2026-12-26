---
title: Test a documentation change
---

Start with [a clean checkout](/#prepare-a-checkout). Keep examples in English
and use synthetic fixtures. For a Studio change, reproduce the
[edit and export](/studio/) with the matching Playwright Chromium installed.

```sh
npm run build && npm run e2e -- e2e/demo.spec.ts
```

Leave port 4173 free. The test starts its own preview, checks the alias,
downloads JSON and reopens it offline. For engine examples, run
`npm run test:library` to compare native, Node and browser results.

Edit articles under `site/src/content/docs/` and register new pages in
`site/astro.config.mjs`. Build the site using `site/README.md`, follow links
in the preview and check the sidebar on a narrow screen. Follow the root
`CONTRIBUTING.md` for checks and changelog entries. In short, use one
short-lived branch per change, Conventional Commits, and a squash merge after
review. A release moves the changelog's Unreleased entries under its version.
Identify proposals explicitly and report any checks you could not run.
