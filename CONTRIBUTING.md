# Contributing to Alloy

Write issues, pull requests, code comments, documentation, commit messages and changelog entries in English.

## Propose a change

1. Start a short-lived branch from current `main` for one change, such as `fix/export-spacing`. Split larger changes into independently reviewable pull requests.
2. Follow Conventional Commits for commits and the pull request title. Use `type(scope): summary` with an optional scope and an imperative summary. For example, `fix(export): preserve zero spacing`. Use `feat` for features, `fix` for corrections and `docs` for documentation. Mark breaking changes with `!` before the colon and explain the migration in a `BREAKING CHANGE:` footer.
3. Include tests for changed behavior and follow the [changelog rules](#changelog). For new dependencies or assets, document origin, license and required notices in the [license audit](THIRD_PARTY_NOTICES.md).
4. Describe the problem, solution and verification in the pull request. Run the [Studio checks](.github/workflows/checks.yml) with Node.js 24 and matching Playwright Chromium. Report any checks you could not run.
5. After review and passing checks, squash merge into `main`. Use the reviewed title as the single commit subject, retain breaking change notes and contributor credits, then delete the branch.

## License of contributions

Unless you state otherwise, any contribution you intentionally submit for
inclusion in Alloy, as defined in the Apache-2.0 license, is licensed under
[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE) at the user's option, without
additional terms.

## Reproduce Studio checks

Use Node.js 24 and [the Rust workspace toolchain](docs/cli.md#rust-workspace).
Run `npm ci` from the repository root. Full checks also need the Chromium
build matching the locked Playwright version. With a populated offline cache
and that browser already installed, use `npm ci --offline --ignore-scripts`.

| Run | Indicative target | What runs |
| --- | --- | --- |
| Local `npm run check` | 30 seconds | Frozen Rust workspace tests and Vitest |
| Clean `npm run check:integration` | 1 minute | One check per boundary from Rust to Studio, on a copy without installed packages, npm cache or build output |
| CLI suites `npm run test:cli` | 5 minutes | Analysis, local Studio and visual checks with matching Chromium and Firefox |
| Normal CI | 3 minutes | Parallel Rust, web, CLI and clean integration jobs in [Studio checks](.github/workflows/checks.yml) |
| Full `npm run check:full` | 5 minutes | The Rust and web CI jobs locally in sequence, including the production build and Chromium journeys |

These are planning targets. Keep checks focused and avoid fixed coverage
gates, nightly runs and soak tests. As the engine gains graph and color
operations, add small equivalence and invariant examples at its public API.
Today the studio checks JSON graph restoration, live aliases and contrast.

The clean check compiles the [example shop](examples/shop/theme.json) with the CLI, then
changes `primary.500` in Studio, follows it to both affected routes, and
previews, applies and undoes the edit. It compares every file and the painted
pages, including one that must not change, and checks that compiling the same
change from the theme gives the same stylesheet. It also covers MCP and the library
bridge, prints a duration for each step and reports failures without stopping
at the first, except when packages cannot be installed. It downloads packages
again, and Chromium if it is missing. The longer browser suites stay separate:
`npm run e2e` and `npm run test:cli`.

On 2026-12-26 it took 53 seconds (Node.js 26.12.1, Rust 1.98.1, four-core
laptop, Chromium already installed): 14 for packages, 10 for MCP, 22 for the
example shop and 6 for the library bridge.

To reproduce a CI failure locally, run `npm run check:full`. Narrow a failure
with `cargo test --locked -p alloy-cli --test help`, `npm test -- -t contrast`
or `npm run build && npm run e2e -- -g "Alloy JSON"`. Playwright starts its
own preview at the Pages path. Leave port 4173 free.

One local run with dependencies installed (Node.js 26.15.0, Rust 1.85.0,
Playwright 1.66.1) took 0.94 seconds for the quick check and 14.84 seconds
for the full check. All 3 Rust tests, 14 Vitest tests and 12 Chromium cases
passed, along with formatting, Clippy, lint and both builds.

## Changelog

Add a bullet under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for each user-visible change. Group entries under Added, Changed, Deprecated, Removed, Fixed or Security. Describe the effect on users, link the related issue or pull request when available and include migration steps for breaking changes. Skip internal maintenance with no user impact.

At release, move those entries under a heading like `## [1.2.0] - 2026-01-15` using the actual version and ISO release date. Keep the newest release first and leave an empty Unreleased section above it.
