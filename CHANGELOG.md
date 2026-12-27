# Changelog

See the [entry conventions](CONTRIBUTING.md#changelog).

## Unreleased

### Added

- [Orbit replays](docs/studio.md#record-an-orbit-scenario) stop at the first step that differs and say what they found. Exported Playwright tests use numbered steps and refuse requests that could change data ([#100](../../issues/100)).
- `verify_css` reports [each check](docs/cli.md#verify-and-patch-a-css-fixture) as passed, failed, unavailable or denied, with the revision of every file examined ([#109](../../issues/109)).
- Filter [Orbit accessibility findings](docs/studio.md#check-accessibility-in-orbit) by WCAG level, flag missing focus styles, unnamed dialogs and focus outside a modal dialog, list small targets accepted for their spacing, and measure long RTL text at intermediate widths and in a rotated frame ([#106](../../issues/106)).
- [Graph](docs/studio.md#launch-local-studio) draws one branching map where every token, component and route appears once, next to a live sample. Large projects start as groups that open into nodes, unaffected routes stay visible, and the arrow keys follow links. **List** shows the same nodes and is the default on a phone ([#92](../../issues/92)).
- [Generate a scale around any step](docs/studio.md#editing-and-recovering-a-studio-session) in Studio from a hex, Display P3, Lab or OKLCH source, set the lightness of each end, see which steps clip to sRGB or run from dark to light, and hold one step to a minimum contrast ([#77](../../issues/77)).
- Export a [Tailwind v3 preset](docs/cli.md#use-the-tailwind-v3-preset) from Studio or with `alloy build --format tailwind-v3`.
- Studio [keeps the source color and settings of a scale](docs/studio.md#keep-the-source-color-of-a-scale) after **Apply palette**, so a reopened theme generates the same shades again. Editing a generated shade drops them. Older versions open these themes with the same stylesheets and keep the new `scaleSources` field without using it, but drop it without a warning when they merge the theme into another ([#122](../../issues/122)).
- Build and check private [macOS Apple Silicon and Windows x64 candidates](DISTRIBUTION.md#check-every-platform) alongside Linux x64, including `npx` and Cargo entry points ([#113](../../issues/113)).
- Studio keeps the [token you are changing](docs/studio.md#editing-and-recovering-a-studio-session), with its old and new value, in the header of every view, and can switch its own appearance between Titanium, Graphite and High Contrast. The project bar and error messages sit below the work without covering it. On a phone the preview comes before the token list and the inspector ([#93](../../issues/93)).
- Build and check private [Linux ARM64 and macOS Intel candidates](DISTRIBUTION.md#check-every-platform), and install the Homebrew and Arch recipes on each platform they cover. Recipes are refused for an archive built for another platform ([#115](../../issues/115)).
- Open a project in [Studio without Node.js](docs/studio.md#open-a-project-without-nodejs) to browse its CSS tokens, and see the checked-out branch and revision in every view ([#74](../../issues/74)).
- Visual reports list [masked regions](docs/visual-testing.md#review-visual-changes), and unstable captures name the elements that differed and open in Changes with both visits ([#101](../../issues/101)).
- Visual reports name the [browser engine and version](docs/visual-testing.md#capture-visual-baselines) and say when it cannot attribute causes. An installed engine with missing Linux libraries now gives the command to install them ([#104](../../issues/104)).
- [Orbit is the main area of Studio](docs/studio.md#compare-frames-in-orbit), beside the token list and the inspector, instead of a separate view. Frames follow every edit, RouteCard can be edited on aligned light and dark frames, and a resizable second pane shows the original, the audit or the changes. The project role to try in local frames is in the inspector. Saved layouts still open, and unsaved ones survive a visit to another view ([#93](../../issues/93)).
- Follow an inspected element’s token [to the graph and source editor and back](docs/studio.md#inspect-a-local-page). Orbit frames mark provenance as unknown when the page removes or replaces the element ([#99](../../issues/99)).
- [Inspect a DTCG file](docs/studio.md#editing-and-recovering-a-studio-session) in Studio’s Import dialog or with the library’s `inspect` request. Choose brand, mode and other contexts, compare authored and resolved values, see where each type comes from and find cycles, missing references and type conflicts by line ([#76](../../issues/76)).
- `verify_css` names the changed file and both revisions when it rejects a stale request, and deletes its optional local history on request ([#108](../../issues/108)).
- Preview [one project color role across local Orbit frames](docs/studio.md#local-frames), see which frames cannot change without a rebuild, and keep the pan position in saved layouts ([#98](../../issues/98)).

### Changed

- A local project opens in Orbit with [your own app](docs/studio.md#local-frames) in a light and a dark frame instead of the demo dashboards. Studio suggests the last page you opened, also after a restart, and still asks for authorization each time.
- Release candidates are [checked automatically](DISTRIBUTION.md#check-every-platform) only on Linux x64 and ARM64. macOS and Windows candidates can still be built and checked by hand.
- `verify_css` returns findings in pages of 20 by default. Follow `nextOffset` to read the rest ([#109](../../issues/109)).
- Studio’s [Components view](docs/studio.md#inspect-a-component) is a searchable library with the variants and theme roles of a sample RouteCard, plus the components of a local project. Yellow now marks only Alloy and the current selection, blue marks focus, links and actions, and pressing a control gives brief feedback that reduced motion turns off ([#91](../../issues/91)).
- `alloy analyze` [graph queries](docs/cli.md#trace-a-token-change) no longer need Node.js, and explain why each file is incomplete. Studio without Node.js now also shows components and routes. Rust code can follow dependencies with `graph::trace` ([#87](../../issues/87)).
- The [CSS language server](docs/cli.md#css-language-server) no longer needs Node.js. It reports unsupported documents, and rename warns about other files that contain the old name ([#85](../../issues/85)).
- Studio [turns repeated values into tokens](docs/studio.md#turn-repeated-values-into-tokens). Select the uses, name the token and review the changes before anything is written ([#83](../../issues/83)).
- Stylesheets built from DTCG tokens warn about omitted `$description`, `$deprecated` and `$extensions`, and fail on negative font sizes and line heights, which browsers discard. [JSON output](docs/cli.md#compile-tokens) keeps the metadata ([#78](../../issues/78)).
- `alloy analyze --watch` [lists the nodes that changed](docs/cli.md#trace-a-token-change) with each update and parses only edited files again. `--incremental` keeps one graph instead of a record per file, and answers in a fraction of the time when nothing changed ([#88](../../issues/88)).
- `alloy build` errors give the [byte range](docs/cli.md#compile-tokens) of the declaration, matching the library’s `span`. They ended with `at byte N`, or no position for token errors such as cycles ([#79](../../issues/79)).
- `alloy lint` [no longer needs Node.js](docs/cli.md#lint-design-rules), says why each file is incomplete and prints one line per finding with `--format text`. Existing settings and baselines still work ([#84](../../issues/84)).
- Alloy is now licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE) at your option. The private npm candidate is named `alloy-studio` instead of `@alloy/studio` ([#112](../../issues/112)).
- `alloy styles` [no longer needs Node.js](docs/cli.md#map-react-style-expressions) and gives the same report as before. Building from source now downloads the Oxc parser crates once ([#81](../../issues/81)).
- `alloy analyze` [component searches](docs/cli.md#search-the-component-registry), including Vue and SCSS files, no longer need Node.js. They explain why each file is incomplete, and say when an empty result is not certain ([#82](../../issues/82), [#86](../../issues/86)).
- `alloy analyze` [graph queries](docs/cli.md#trace-a-token-change) no longer need Node.js, unless you add `--incremental` or `--watch`, and explain why each file is incomplete. Studio without Node.js now also shows components and routes. Rust code can follow dependencies with `graph::trace` ([#87](../../issues/87)).
- Repository analysis [no longer needs Python](docs/cli.md#discover-a-frontend-workspace), and private candidates no longer include it. Discovery finds the same files as before. In `alloy.toml`, multi-line strings and arrays of tables are now errors ([#80](../../issues/80)).
- Generated scales have eleven steps, adding 50 and 950, and new scales start with them. Saved scales keep their steps until you generate shades. The `palette` operation now places its end colors at 50 and 950 instead of 100 and 900, so shades other than the anchor differ from 1.0.0. In Rust, `Scale` has new `anchor` and `lock` fields and `generate` returns a `Result`. Set `anchor: 500` and `lock: None` to migrate ([#77](../../issues/77)).
- Local [Orbit frames](docs/studio.md#local-frames) pause when they move offscreen and continue from the same state, instead of closing. **Inspect** shows the DOM, computed styles, viewport and token provenance of the open session. Frames report a stopped server, **Reload page** opens the authorized URL again, and **Stop** works while a page is busy ([#97](../../issues/97)).

### Fixed

- **Inspect local page** no longer reports a [contrast ratio](docs/cli.md#check-text-contrast) when the pixels behind the text disagree with computed styles, can prefer a dark color scheme, and names the locks that make a correction impossible ([#105](../../issues/105)).
- `verify_css` no longer returns findings from a file that changed while the request ran ([#109](../../issues/109)).
- Opening a link in an [Orbit local frame](docs/studio.md#local-frames) no longer sometimes ends the preview when the next page loads during the screenshot ([#107](../../issues/107)).
- [Orbit accessibility comparisons](docs/studio.md#compare-accessibility-impact) survive a page load, no longer verify a fix on a different route, leave names and text alternatives for you to decide, and mark simulations as unverified ([#107](../../issues/107)).
- Source ranges of failed DTCG aliases point to the declaration that closes the cycle, names the missing token or conflicts, not to the first alias that reaches it ([#76](../../issues/76)).
- `alloy analyze` no longer fails when a page gives a Svelte component a dynamic class ([#82](../../issues/82)).
- Closing a Studio dialog no longer takes focus back from a control you already moved to.
- [Selective visual checks](docs/visual-testing.md#select-affected-stories) can skip an unrelated route that has no shared layout. Every route used to be captured as uncertain. The reason for keeping a capture now names the uncertain node or edge ([#102](../../issues/102)).
- `alloy-studio mcp --http` explains when its [loopback port is unavailable](docs/cli.md#optional-streamable-http) instead of printing a stack trace ([#110](../../issues/110)).
- Include third-party license texts in the web app, the standalone file and [private candidates](DISTRIBUTION.md#private-candidates) ([#112](../../issues/112)).
- Cancelling or failing a refresh in Studio [keeps the last complete index](docs/studio.md#launch-local-studio) instead of pairing new definitions with the older graph, and saving files during a scan no longer mixes two versions ([#75](../../issues/75)).
- Selected definitions [stay selected](docs/studio.md#launch-local-studio) after they move in the file, command palette results keep their highlight during indexing, and Studio explains what to do if VS Code does not open ([#94](../../issues/94)).
- Orbit explains how to install a missing Chromium instead of asking you to check the page URL ([#97](../../issues/97)).

### Security

- MCP edit approval is now [bound to the workspace directory](docs/cli.md#verify-and-patch-a-css-fixture) as well as the file, revision and replacement, so it cannot be reused on a copy elsewhere. Preview again and replace any `approval` saved in `ALLOY_MCP_VERIFY` ([#108](../../issues/108)).

## [1.0.0] - 2026-12-20

### Added

- Check the installed version with `alloy-studio --version` and [upgrade or roll back](DISTRIBUTION.md#upgrade-and-rollback) private Linux x86_64 installations ([#58](../../issues/58)).
- Follow the [offline quick start](README.md#quick-start) and [English guides](site/README.md) with a recorded Studio walkthrough ([#57](../../issues/57)).
- [Verify and patch a CSS fixture](docs/cli.md#verify-and-patch-a-css-fixture) over stdio MCP with separate write and browser permissions, revision checks and optional redacted history ([#49](../../issues/49)).
- [Compare Git revisions](docs/visual-testing.md#compare-git-revisions) offline and opt into redacted GitHub Actions summaries ([#46](../../issues/46)).
- Generate [private package recipes](DISTRIBUTION.md#private-candidates) pinned to the native Linux archive checksum ([#62](../../issues/62)).
- [Compare accessibility impact](docs/studio.md#compare-accessibility-impact) across Orbit draft checks and preview forced colors, reduced motion and color vision differences ([#42](../../issues/42)).
- [Select affected stories](docs/visual-testing.md#select-affected-stories) and review token paths, source ranges and isolated replay evidence in Changes ([#45](../../issues/45)).
- [Review visual changes](docs/visual-testing.md#review-visual-changes) in four keyboard-accessible views and approve individual layout, color and token changes locally ([#44](../../issues/44)).
- [Inspect keyboard paths and accessibility in Orbit](docs/studio.md#check-accessibility-in-orbit) with numbered Tab stops, dialog focus checks, axe findings and reflow probes ([#41](../../issues/41)).
- [Record Dashboard scenarios](docs/studio.md#record-an-orbit-scenario), opt in to syncing selected Orbit frames and export Playwright tests for each distinct width ([#38](../../issues/38)).
- [Compare interactive frames in Orbit](docs/studio.md#compare-frames-in-orbit), save arrangements and preview temporary scene or local CSS colors ([#35](../../issues/35)).
- Check [text contrast](docs/cli.md#check-text-contrast) for token pairs and inspected states, with WCAG levels and color suggestions that respect channel locks ([#40](../../issues/40)).
- Trace inspected colors through indexed CSS aliases, see which declaration an inline override replaces and open source locations without losing the capture ([#36](../../issues/36)).
- Choose Chromium, Firefox or WebKit for [visual checks](docs/visual-testing.md#capture-visual-baselines) with separate baselines, missing browser setup instructions and optional CSS support checks ([#47](../../issues/47)).
- [Record and check local visual baselines](docs/visual-testing.md#capture-visual-baselines) by rendering environment with explicit masks and separate missing, unstable and excluded results ([#43](../../issues/43)).
- Preview and update [design conventions for coding tools](docs/cli.md#export-design-conventions-for-coding-tools) while keeping handwritten instructions intact (#51).
- Save the [standalone demo](docs/studio.md#try-the-browser-demo) from Pages and reopen exported Alloy JSON offline. Font previews now use installed fonts or bundled Inter ([#46](../../issues/46)).
- Explore impact paths, cycles and incomplete evidence in Studio’s zoomable map or keyboard list and open source lines in VS Code ([#33](../../issues/33)).
- Review local CSS token edits, rebase pending changes and undo a verified multi-file update without losing unrelated external edits in Studio ([#37](../../issues/37)).
- Search Studio commands, tokens and components with a configurable shortcut, open indexed sources in VS Code and inspect partial scans and conflicts ([#32](../../issues/32)).
- [Inspect a trusted local page or story](docs/studio.md#inspect-a-local-page) in an isolated Chromium session with explicit permission for each capture. Studio waits for the Storybook canvas before collecting DOM, computed styles and token evidence ([#34](../../issues/34)).
- Run private [Studio candidates](DISTRIBUTION.md#private-candidates) from a checksummed native archive or offline npm package without installing Rust. Inspect local pages with a separately installed matching Chromium ([GH-55](../../issues/55)).
- Launch [local Studio](docs/studio.md#launch-local-studio) with a private workspace URL, live graph progress, cancellation and retry ([#30](../../issues/30)).
- Run concurrent MCP requests with isolated workspace snapshots and per-request cancellation. Stdio remains the default. Configure bearer tokens and workspace roots to enable loopback [Streamable HTTP](docs/cli.md#optional-streamable-http) ([#50](../../issues/50)).
- Navigate, rename and fix CSS token references in editors with the optional [Alloy language server](docs/cli.md#css-language-server) (#59).
- Check design rules with `alloy-studio lint`, review scoped exclusions and fail CI on new errors as resolved baseline entries retire ([#39](docs/cli.md#lint-design-rules)).
- Watch graph queries with `--watch` or reuse a rebuildable local index with `--incremental` (#25).
- Trace token changes to routes or follow dependencies back through layouts, components, aliases and theme contexts with the CLI and JavaScript library (#24).
- Exchange typed JS, TS and Style Dictionary data without running imported scripts, and export SCSS variables with [`alloy build`](docs/cli.md#compile-tokens) (GH-60). Unsupported expressions fail as unresolved, and adapters warn about omitted metadata and unsafe integers.
- Compile portable themes and DTCG tokens into CSS, Tailwind v4 or JSON with [`alloy build`](docs/cli.md#compile-tokens), with warnings for flattened references and calculations (GH-16).
- Review repeated styles, perceptual color differences and potential duplicate JSX components with read-only `alloy-studio analyze --suggest` (#23).
- Trace layout tokens to nested Next.js and SvelteKit pages, distinguish local CSS Module and Svelte styles, and identify unresolved dynamic routes ([#27](../../issues/27)).
- Trace Vue template classes through scoped styles to imported Sass variable declarations and identify dynamic bindings (GH-61).
- Rank reusable components by name, prop and token matches, then trace their references through seven read-only [local MCP tools](docs/cli.md#serve-local-design-context-over-mcp) without a provider key (#48).
- Search components by name or usage with `alloy-studio analyze` and inspect definition locations, variants, tokens and coverage evidence in text or versioned JSON (#22).
- Round-trip local Figma Variables and Penpot snapshots, generate Swift and Kotlin definitions, and inspect conversion losses with the [exchange prototype](examples/exchange/README.md) (GH-63).
- Rust clients can convert colors, inspect gamut clipping and generate nine-step palettes around an unchanged seed ([GH-15](docs/color-research.md)).
- Compare DTCG snapshots with [`alloy diff`](docs/cli.md#compare-token-snapshots) to review API compatibility and visual changes separately, identify downstream consumers and get a recommended version bump with release notes. Preview replacements for deprecated tokens without editing files ([#26](../../issues/26)).
- Evaluate typed calculations, fluid font sizes and sRGB transforms with compatibility warnings on resolved DTCG export (GH-17).
- Preview palette changes, apply shades in bulk and adjust type by breakpoint. Download or repair an incompatible Studio session before starting over. Studio now validates, merges and exports themes with the shared engine ([#31](../../issues/31)).
- Open local projects, create design systems and branches, or explore a demo. Keep your selected token, view, panel sizes and focus mode across reloads, with single-pane phone navigation and English or Italian controls ([#29](../../issues/29)).
- Discover style sources and trace CSS variables, scoped CSS Modules overrides, Tailwind v4 themes and arbitrary utilities with source ranges and partial results for unfinished CSS (#20).
- Map JSX class variants, inline styles and component imports to source spans with `alloy styles` (GH-21).
- Import, resolve and compile tokens offline in Node and browsers with the [typed WebAssembly library](docs/cli.md#javascript-library). Errors include source ranges ([GH-18](../../issues/18)).

### Changed

- MCP tools now scan a fresh workspace snapshot on each call. Restart pagination after edits ([#50](../../issues/50)).

### Fixed

- Keep undo history across same-tab reloads, block source updates while disconnected and keep keyboard focus in view at high zoom ([#53](../../issues/53)).
- Open the command palette with its keyboard shortcut as soon as partial workspace results appear ([#37](../../issues/37)).
- Studio checks for concurrent saves before shortening a CSS file or rolling back a source edit and reports conflicting files for review ([#37](../../issues/37)).
- After a rebase conflict, Studio keeps the draft until you discard it, then shows the latest indexed CSS values ([#37](../../issues/37)).
