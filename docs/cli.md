# Command line and tools

How to install, compile, analyze, lint and serve design tokens.

## Private release candidates

Private candidates need no Rust to run. Linux x86_64 and Linux ARM64 are
[checked on native runners](../DISTRIBUTION.md#check-every-platform). macOS Apple Silicon,
macOS Intel and Windows x64 candidates can be built, but are no longer checked automatically. See [candidate packages](../DISTRIBUTION.md#private-candidates)
for archives, offline npm, Homebrew and AUR recipes, checksum verification and uninstall steps.

To install from this checkout with Cargo, use Rust 1.85+ with the wasm32-unknown-unknown target, Node.js 24+
and npm. Keep the checkout and its
dependencies in place for analysis. Ensure Cargo’s install bin directory is on PATH.

```sh
npm ci
npm run portable
cargo install --locked --path crates/alloy-cli --features studio --bin alloy-studio
alloy-studio --help
```

## Check text contrast

**Audit** checks the theoretical button token pair at 16 CSS px and weight
400. **Inspect local page** checks a rendered state using the captured
element’s text fill, size, weight and backgrounds. Choose a light or dark
**Preferred color scheme** for pages that follow the system setting, and
inspect each theme separately.

**Computed background** combines the background colors found in styles.
**Observed background** is read from the pixels around the visible text while
that text is hidden. When they disagree, when several colors are painted
there or when another element covers the text, Studio shows the reason and no
ratio. `not measured` means no text was visible to sample, so the ratio
relies on computed styles alone. Check other states, text in form fields and
colors set by descendants separately.

WCAG 2.2 AA is the default. Choose AAA for stricter thresholds or A for a
ratio without a minimum. The engine composites 8-bit sRGB layers through
the nearest opaque background. Missing backdrops, unsupported colors,
background images and group opacity require review.

On failure, lock any red, green or blue channels to keep their values.
Studio keeps text alpha and the background fixed. It varies OKLab lightness
and samples sRGB shades and tints, then ranks passing hex colors by OKLab
distance from the original text. The suggestion is the closest sampled
candidate, with its ratio checked again after export. If neither extreme
allowed by the locks can pass, Studio reports that the constraints are
infeasible and names the channels to unlock, or says that no color at that
alpha is enough. After exporting a fix, inspect every theme that uses the
token again. Suggestions leave tokens unchanged.

## Rust workspace

Rust 1.85.0 is the minimum supported version. Install Cargo, rustfmt and
Clippy with that toolchain. The editor and Pages builds compile the Rust engine to
WebAssembly. The browser runs it without a Rust installation.

- `crates/alloy-engine` models portable Alloy documents and tokens. This
  dependency-free `no_std` library keeps browser access and file I/O out of
  the domain code.
- `crates/alloy-cli` builds the `alloy` binary. It compiles tokens and discovers frontend
  workspaces. It parses JavaScript and TypeScript with [Oxc](../THIRD_PARTY_NOTICES.md#rust-crates).

Run these commands from the repository root. Cargo’s `--locked` flag uses
the versions in the committed lockfile. The first build downloads the parser
crates, and later builds work offline.

```sh
cargo build --workspace --locked
cargo run --locked -p alloy-cli -- --help
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

To verify that the engine has no dependencies, run
`cargo tree --locked -p alloy-engine --target all --all-features`.
Only the engine itself should appear.

For DTCG 2025.10 token groups and theme contexts, see the
[resolver API, precedence and conformance gaps](dtcg-research.md#supported-dtcg-202510-subset).

## Color conversion and primitive scales

Use `alloy_engine::color::Color::hex` for sRGB hex with 3, 4, 6 or 8 digits
after `#`. For numeric inputs, use `Color::new(space, [x, y, z], alpha)`.
Alpha is separate, unpremultiplied and in 0–1, including for transparent
colors. Coordinates must be finite.

- `Space::Rgb` and `DisplayP3` use encoded channels with a nominal range of 0–1.
- `Hsl` uses degrees and fractional saturation and lightness.
- `Lab` and `Lch` use D50 with lightness on a 0–100 scale. `Oklab` and
  `Oklch` use D65 with lightness on a 0–1 scale. Polar hue is in degrees.

`color.convert(space)` returns a new color and keeps extended coordinates.
Keep the source for exact authored values, especially for powerless hues
and extended RGB colors that cannot be represented in HSL at lightness
zero or one. Derived neutrals use zero hue. `color.export(Space::Rgb)` and
`color.export(Space::DisplayP3)` clamp channels and report `clipped` for
excursions beyond a 1e-10 rounding tolerance. `color.to_hex()` does the same
for sRGB, rounds to bytes and includes alpha for nonopaque inputs.

`Color::parse` also reads `color(display-p3 …)`, `color(srgb …)`, `lab()`,
`lch()`, `oklab()` and `oklch()` and keeps their coordinates.

Set `Scale { anchor, light, dark, lock }` with an `Endpoint` on each side. Each specifies
absolute OKLCH `lightness` (0–1), nonnegative `chroma` and signed `hue_shift`
in degrees relative to the seed. `scale.generate(seed)` interpolates linearly
toward steps 50 and 950, preserves alpha and returns the original seed at
the [`anchor` step](color-research.md). Export each shade for its clipping
report. An optional `Lock` sets the minimum contrast of one step on an opaque
background. It changes lightness between the anchor and that end, and
`ScaleError` gives the best ratio when that is not enough.

## Portable documents

Use `alloy_engine::Document::parse` with an `alloy/1` JSON string. The engine
uses `alloc` for the ordered document and typed tokens. `export()` emits compact
JSON including extension fields and unexpanded aliases. JSON nesting is
limited to 64 levels below the root.

Look up a token with `document.token(&identity)`. Identity is scoped to the
theme and uses the token kind and name, or the scale and numeric step for a
primitive. A role's `Value::Alias` holds its target identity. Each token keeps
the original JSON value and its half-open UTF-8 byte range. Source 0 denotes
the initial document. Each successful `merge` returns a new document and
increments the source number. On a collision, `Error::span` identifies the
later declaration and `Error::previous` the earlier one.

Merge accepts direct theme patches or portable documents. It overlays steps,
replaces roles by name and updates named typography and breakpoint entries.
The base theme keeps its identity. The studio's other structured import
formats are outside this API.

With root npm dependencies installed, run
`node crates/alloy-engine/tests/compatibility.mjs` to compare Rust round trips
and merges with the studio model.

Studio embeds the engine at build time. Install the Rust
`wasm32-unknown-unknown` target before running Studio, its tests or the
compatibility scripts. To check the web build, run `npm ci` and `npm run build`.

## JavaScript library

With root npm dependencies and the Rust `wasm32-unknown-unknown` target
installed, run `npm run build:library`. It builds the ES module and TypeScript
declarations in `target/library/` and the Rust engine in
`target/wasm32-unknown-unknown/release/alloy_wasm.wasm`.

Run this example as an ES module from the repository root in Node.

```js
import { readFile } from 'node:fs/promises'
import { createEngine } from './target/library/index.js'

const bytes = await readFile('target/wasm32-unknown-unknown/release/alloy_wasm.wasm')
const run = await createEngine(bytes)
const source = '{"base":{"$type":"number","$value":2},"gap":{"$value":"{base}"}}'
const result = run({ op: 'compile', source, format: 'css' })
if (result.ok) console.log(result.content, result.warnings)
else console.error(result.message, result.span, result.previous)
```

The CSS includes `--number-gap: var(--number-base);` and the warnings array
is empty. In a browser, import the same module and pass the bundled WASM bytes or
`await file.arrayBuffer()` from a selected WASM file to `createEngine`.
Reuse the returned function. Calls are synchronous and need no daemon,
filesystem or network. Project scanning stays in the native CLI.

- `run({ op: 'import', source })` validates portable Alloy or DTCG input and
  returns compact JSON retaining references.
- `run({ op: 'resolve', source, path: 'gap' })` returns the DTCG
  `tokenType` and resolved JSON text in `content`. For resolver manifests
  pass a `context` such as `{ mode: 'dark' }`. Expressions use `viewportPx`
  (default 1280).
- `run({ op: 'inspect', source, context })` returns the context axes and
  every DTCG token as JSON text in `content`, with its authored and resolved
  value, extensions and where its type comes from. A token that fails has a
  `message` and an `at` span instead of a value.
- `run({ op: 'merge', source, patch })` applies a JSON patch string or
  portable document to a portable source. Patch errors use source index 1.
- `run({ op: 'palette', source: JSON.stringify('#336699'), hue: 15, chroma: 0.04 })`
  returns eleven hex shades from 50 to 950. Hue shifts the two ends in opposite
  directions (−180 to 180 degrees). Endpoint chroma ranges from 0 to 0.4.
  Optional fields are `anchor` (default 500), the `light` and `dark` end
  lightness (0.96 and 0.24) and `lock`, such as
  `{ step: 600, background: '#ffffff', minimum: 4.5 }`. The source can also be
  a CSS `color()`, `lab()`, `lch()`, `oklab()` or `oklch()` value. `warnings`
  lists steps clipped to sRGB and explains when an end lightness makes steps
  get lighter instead of darker.
- Compilation accepts `css`, `tailwind`, `tailwind-v3` or `json`. Pass original source
  text to retain error positions. Spans use source index 0 and half-open
  UTF-8 byte offsets. Duplicate declarations include the previous span.
  Token errors identify the declaration when available, and document-wide
  failures use the root span.

To display the failing source text, slice the encoded bytes. JavaScript
string indexes count UTF-16 code units, so they can differ from the byte
offsets after characters such as emoji.

```js
if (!result.ok) {
  const { start, end } = result.span
  const bytes = new TextEncoder().encode(source)
  console.error(new TextDecoder().decode(bytes.subarray(start, end)))
}
```

Run `npm run test:library` with matching Playwright Chromium installed to
compare valid and invalid requests across native Rust, Node and offline Chromium.
It then runs the [stylesheet checks](#compile-tokens). Compilations also run through the `alloy` binary, which must give the same output,
warnings, messages and source ranges.

## Compile tokens

Run `alloy build FILE|- [--from INPUT] [--format OUTPUT]`. Use `-` for stdin.
The command writes one artifact to stdout and diagnostics to stderr. For
example, try the [composite fixture](../crates/alloy-cli/tests/fixtures/composites.json).

```sh
cargo run --quiet --locked -p alloy-cli -- build crates/alloy-cli/tests/fixtures/composites.json --format tailwind
```

- `css` (default) writes custom properties under `:root` and `.type-*` classes.
- `tailwind` writes Tailwind v4 imports, `@theme` and `@utility type-*`.
  Portable `alloy/1` themes include Studio’s Google Fonts import. The
  compiler makes no network requests.
- `tailwind-v3` writes a [Tailwind v3 preset](#use-the-tailwind-v3-preset).
- `json` validates and compacts the input document, retaining the original
  format, references, layers and extension metadata.

- `scss` writes Sass variables in dependency order, including typography
  properties. An alias like `$spacing-card: $spacing-sm;` uses the target
  at Sass compile time. Names differing only by underscores and hyphens collide.
- `js`, `ts` and `style-dictionary` work as both input and output formats.
  These adapters need Node.js and the checkout’s npm dependencies.

Input defaults to `json` except for `.js`, `.mjs`, `.ts` and `.mts` files.
For example, convert a legacy Style Dictionary file to TypeScript, then
read the module as static data to generate SCSS.

```sh
alloy build tokens.json --from style-dictionary --format ts > tokens.ts
alloy build tokens.ts --format scss
```

JS and TS modules carry the same typed data as JSON. Output uses a default
export with `as const` in TS. Input accepts one default literal, an exported
`const` or a single `const` followed by its default export. Type annotations
and assertions are ignored. Alloy parses syntax without loading the input
module or its imports. Calls, spreads, getters and other dynamic expressions
fail as unresolved with no partial artifact. JS, TS and Style Dictionary
adapters warn when integers exceed JavaScript’s safe range and may round
during conversion.

Use `--from style-dictionary` for nested JSON with `type`, `value` and
`comment` fields. Standard DTCG fields use the regular JSON path. The
adapter recognizes hex colors, numbers, px/rem dimensions and ms/s durations,
including inherited types. It preserves brace aliases, converts whole-token
pointers to aliases and keeps structured colors when hex would lose precision.
Unsupported units and component pointers fail. Warnings name omitted metadata
such as token attributes. Use JSON for resolver manifests and Alloy expressions.
Run `node --test crates/alloy-cli/tests/interchange.test.mjs` for round trips
and static import checks.

Rust callers can use `alloy_engine::compiler::compile(source, Format::Css)`
and inspect the returned `content` and `warnings`. Portable themes follow
Studio order with numeric shade sorting. DTCG stylesheets use path order
and join nested names with hyphens. Use ASCII letters, digits, underscores
and hyphens in CSS token names. Invalid input, collisions, unresolved
references and unsupported CSS conversions fail with a nonzero exit code.

Errors end with the same half-open UTF-8 byte range as the library’s `span`.
A duplicate also gives the earlier range.

```text
alloy build: "tokens.json": cycle: a -> b -> a at bytes 5..21
```

For JS, TS and Style Dictionary input, the message says `as JSON` and the
range refers to the converted JSON, not to the original file.

For DTCG, group dimensions under `spacing`, `radii` or `breakpoints` and
numbers under `opacity` to select those namespaces. The token’s
`$extensions.alloy.category` can also select them. Other dimensions and
numbers use `--dimension-*` and `--number-*`. Colors use CSS Color 4
coordinates. Borders, shadows and gradients use `--border-*`, `--shadow-*`
and `--background-image-*` respectively. Gradient stops form a linear
gradient in the default CSS direction.

Stylesheets retain supported aliases as `var()` references. Warnings
identify flattened component pointers, Tailwind breakpoint references
(media queries need literal widths), default resolver context selection
and expressions evaluated at a fixed 1280px viewport. They also list tokens
whose `$description`, `$deprecated` or `$extensions` is left out. Use JSON to keep
the authored calculations, alternative contexts and metadata.
Negative font sizes and line heights fail because browsers discard them.

Run `node crates/alloy-cli/tests/build.mjs` with the project dependencies
and matching Playwright Chromium installed to compare repeated builds,
check Studio parity and verify computed CSS and Tailwind styles locally.

## Use the Tailwind v3 preset

Choose **Export → Tailwind v3** in Studio or compile a file.

```sh
alloy build theme.json --format tailwind-v3 > alloy.tailwind.js
```

Load the module from an existing Tailwind 3.3+ configuration.

```js
import alloy from "./alloy.tailwind.js";

export default { presets: [alloy], content: ["./src/**/*.{html,js,jsx,ts,tsx}"] };
```

Class names match the v4 output, such as `bg-primary-500`. Use `text-body`
where v4 uses `type-body`. It sets size, line height, letter spacing and weight.

- Aliases become literal values. Export again after changing a primitive.
- Theme breakpoints replace Tailwind’s default screens and are sorted by width.
  Other sections extend the defaults.
- Responsive text sizes need `@tailwind base`, which sets their variables.
- Load web fonts separately. A preset cannot import a font stylesheet.
- The CLI warns about tokens without a v3 theme key, such as borders.

## Index CSS and Tailwind v4

Each discovery record lists candidate paths in `styleSources`, relative to the
scan root. Pass their paths and UTF-8 contents to a shared `alloy_engine::css::Index`.
The index borrows both. Keep the buffers alive while querying it.

```rust
use alloy_engine::css::Index;

let mut index = Index::default();
index.add("base.css", "@theme { --color-ink: black; }");
index.add("Title.module.css", ".dark { --color-ink: white; color: var(--color-ink, var(--backup)); }");
let usage = &index.references[0];
assert_eq!(index.paths[usage.span.source], "Title.module.css");
assert_eq!(usage.fallback, Some("var(--backup)"));
assert_eq!(index.definitions(usage.name).count(), 2);
```

Declarations, references, arbitrary utilities and diagnostics use half-open
UTF-8 byte spans. A declaration spans the property through its value, excluding
the semicolon. Each nested `var()` gets its own span inside the enclosing
expression. Context lists the original selectors and at-rules from outside in.
Use `is_theme()` to identify theme entries. Candidate order follows input order.
Selector matching, module class renaming and cascade resolution are left to
callers. Incomplete declarations produce diagnostics and scanning resumes at
a semicolon or closing brace.

This static scanner handles CSS files (including `.module.css`), `@apply` and
quoted `class` or `className` values in other candidate files. It recognizes
bracket utilities and v4 shorthand such as `text-(--ink)`. It does not evaluate
templates, expand imports, parse embedded style blocks or validate all CSS
grammar. Markup matches are candidates and may include examples in comments.

## Discover a frontend workspace

From the Alloy checkout, run `cargo run --locked -p alloy-cli -- discover ./path/to/project`.
The built binary accepts `alloy discover [DIRECTORY]` and defaults to the current
directory, which can be the repository root or one package. It does not install dependencies, invoke package managers,
import project modules or evaluate scripts and configuration files as code.

The JSON report lists the package manager from `packageManager` or pnpm,
Yarn, Bun and npm markers in that order. Unknown managers without a marker
appear as `null`. Each package includes its relative root, name, dependency-based
framework hints, conventional entry files, Storybook config and stories.
Aliases preserve the declared `baseUrl` and `paths` from visible
`tsconfig*.json` files, including comments and trailing commas in the input.
Discovery does not resolve `extends` or evaluate dynamic story globs.

The scanner uses a simple block or inline `packages` list in
`pnpm-workspace.yaml`, then package.json `workspaces` (array or
`workspaces.packages`), falling back to the root alone. In a monorepo the
`workspace` field holds shared root metadata separately from member packages.
Nested manifests start new package boundaries. The scanner skips symlinks,
nested Git repositories, dependency directories and common generated trees.
Nested `.gitignore`, `.ignore` and `.alloyignore` rules support directory
patterns, root anchoring, wildcards and `!` exceptions. Links are never followed.

Optionally place `alloy.toml` at the scan root. Paths use forward slashes.
`*`, `?` and character classes match within a segment, and `**` spans
segments. Roots replace workspace patterns and select directories with a
package.json. Use `.` to include the root itself. Exclusions are relative to
the scan root. Per-package entry patterns replace detection for that field
and match only visible files inside the package. The file accepts tables, strings
and arrays. Multi-line strings and arrays of tables are reported as errors.

```toml
roots = ["apps/*", "packages/*"]
exclude = ["apps/archive", "**/generated/**"]
package_manager = "pnpm"

[overrides."apps/store"]
frameworks = ["react"]
entries = ["client/bootstrap.tsx"]
storybook = ["docs/.storybook/main.ts", "docs/**/*.stories.tsx"]
```

## Map React style expressions

From the Alloy checkout, run `cargo run --locked -p alloy-cli -- styles ./path/to/project`.
This command does not need Node.js or the checkout after building.
It defaults to the current directory and uses the same workspace selection and
ignore rules as discovery. Oxc parses JS (including JSX), JSX, TS and TSX without
executing the scanned code. A syntax error fails the scan with a file diagnostic.

The JSON report has two lists. Paths are workspace-relative. Each `start` and
exclusive `end` is a UTF-16 offset usable with JavaScript `source.slice(start, end)`.

- `styles` associates each JSX `className`, `class` or `style` expression with its
  enclosing component. Class `variants` are possible individual tokens before
  runtime merging. Each entry in `origins` points to a source literal or object
  key and includes its tokens and any CVA variant conditions. Inline styles
  report static string and number values in `properties`.
- `composition` links component tag names to declaration spans through local
  imports, re-exports and discovered TypeScript path aliases. Unresolved targets
  are `null`. External dependencies are never loaded.

For example, indexing `{ light: 'bg-white', dark: 'bg-black' }` by a prop can
yield either token. An interpolated class such as <code>bg-&#36;{color}</code>
has `unknown: true` and no inferred tokens. Known sibling arguments remain
visible. Supported patterns include const maps, conditionals, clsx, classnames,
twMerge, transparent rest-argument wrappers and class-variance-authority recipes.
Analysis assumes static object contents. It does not simulate mutations, run
custom functions or expand dynamic templates.

Run `cargo build --workspace --locked` followed by
`node --test crates/alloy-cli/tests/styles.test.mjs` to exercise the CLI.

## Export design conventions for coding tools

From the Alloy checkout, preview one destination at a time with the same
prerequisites as [MCP](#serve-local-design-context-over-mcp).

```sh
cargo run --quiet --locked --bin alloy-studio -- conventions ./project --target agents
```

| Target | File under the project root |
| --- | --- |
| `agents` | `AGENTS.md` |
| `claude` | `CLAUDE.md` |
| `cursor` | `.cursor/rules/alloy.mdc` |
| `copilot` | `.github/copilot-instructions.md` |

Review the diff, including names and paths from the workspace. To accept it,
repeat the command with the printed `--apply HASH` appended. A changed file or
proposal requires a fresh preview. An empty preview means the file is current.
New Cursor rules use `alwaysApply: true`. Existing front matter stays intact.

Keep handwritten guidance outside the `<!-- alloy:conventions:start -->` and
`<!-- alloy:conventions:end -->` lines. Alloy appends this block on first use
and replaces only the block on updates. Ambiguous markers, symlinked targets
or parent directories under the project root, and binary files stop the export.

Each list shows up to eight sorted examples from static discovery and analysis.
Use `alloy-studio analyze` for more components and token links. The accessibility
checklist recommends implementation practices. Run a separate accessibility audit
to assess compliance.

## Serve local design context over MCP

Run `cargo run --quiet --locked --bin alloy-studio -- mcp ./project` from
the build checkout, or configure a local stdio client to launch the built
`alloy-studio` binary with arguments `mcp` and the workspace directory.
The server uses the same static analyzer as the registry (Node.js 24+ and the checkout with installed npm dependencies). It needs no
provider key, network connection or write access to the project.

Stdio is the default and uses the current directory if omitted. Each valid
tool call scans a fresh, independent snapshot. Concurrent requests can see
different revisions, so restart pagination after edits. A scan retries once
if the workspace changes during analysis, then reports an error if still unstable. Send
`notifications/cancelled` with `params.requestId` to stop a pending request
in your session. Its response has error code -32800. Discovery skips symlinks and
honors the usual ignore rules. Clients cannot supply paths or change roots.
Only connect clients you trust with project metadata and CSS values.

### Optional Streamable HTTP

Run `alloy-studio mcp --http 0` to choose a free loopback port or replace
`0` with a specific port. The server prints its `http://127.0.0.1:PORT/mcp`
URL to stderr. Before launching, set `ALLOY_MCP_ACCESS` privately to a JSON
array of grants. Each grant has a `root` directory and a unique `token`.
For example, the following shell command grants access to two workspaces
using independent, randomly generated credentials.

```sh
export ALLOY_MCP_ACCESS="$(node -e 'const grant = root => ({root, token: require("node:crypto").randomBytes(32).toString("hex")}); console.log(JSON.stringify([grant("./first"), grant("./second")]))')"
```

Keep these values out of logs and source control. Give each trusted client
only its own token. Use 32–256 characters from letters, digits and `._~-`.
Missing or invalid grants prevent startup. If the port is taken or loopback
is blocked, the command exits with a message. Stdio still works. The server
rejects nested workspace directories to keep grants separate. Restart the
server after replacing a workspace directory. HTTP is for local use only.

POST one JSON-RPC message per request with `Authorization: Bearer TOKEN`,
`Content-Type: application/json` and `Accept: application/json, text/event-stream`.
Use the printed host and port. If supplied, Origin must match. Initialize
without a session ID and return the resulting `Mcp-Session-Id` header on
subsequent requests with the same credential. Replies use JSON, accepted
notifications return 202 and GET streams are unsupported (405). DELETE
ends the session. Idle sessions expire after 30 minutes. The listener
accepts up to 64 sessions and each session allows 16 pending requests.

### Read-only tools

After MCP initialization, use `tools/list` for JSON schemas and `tools/call`
for these read-only tools.

| Tool | Result |
| --- | --- |
| `project_summary` | Package, component, declaration, token and incomplete graph evidence counts |
| `design_rules` | Observed CSS declarations with selector context, value and byte range |
| `tokens` | CSS custom properties with IDs, values, contexts and definition ranges |
| `find_components` | Ranked IDs, scores, structural matches and definition locations, excluding stories and tests |
| `inspect_component` | Facts for an exact component `id`, including coverage, props, variants, tokens and consumers |
| `references` | Dependencies of an exact graph `id`, nearest first |
| `impact` | Downstream consumers of an exact graph `id`, nearest first |

For example, call `find_components` with
`{"query":"button","prop":"icon","token":"--ink"}`. The optional case-insensitive
name query scores exact, prefix and substring matches at 4, 3 and 2 points.
An exact prop or token match adds 3 points each. With only structural criteria,
at least one must match. Ties follow registry order. Pass an item's `id` to
`inspect_component` and `references`, then use a token's ID with `impact`.
Edges always point from dependency to consumer and include evidence and source.
Static analysis can miss dynamic references. Check the summary's `incomplete` count.

Each newline-delimited JSON-RPC request can use up to 64 KiB. Successful tool
calls return version 1 pages in both structured content and JSON text.
Supply `offset` (default 0) and `limit` (default 20, maximum 50). Read
`items` and `total`, then pass `nextOffset` as the next offset until it is
null. A page holds at most 64 KiB of item data. An oversized individual
record returns a tool error. Unknown IDs and invalid arguments return -32602.

### Verify and patch a CSS fixture

The seven tools above stay read-only. To add `verify_css` to **stdio only**,
set the host process environment before launch. For example, start with

```sh
ALLOY_MCP_VERIFY='{"mode":"suggest","file":"theme.css"}' alloy-studio mcp ./project
```

The host selects a single UTF-8 CSS file. Use existing regular files up to
64 KiB in the workspace root with simple names, without links. The request
limit also applies to JSON including the proposed replacement. Work in a
trusted, isolated fixture directory with one writer. Avoid concurrent editors
during replacement. The server checks the revision again just before atomic
rename, but cannot lock out other processes.

| Host mode | Static checks | Migration previews | Write with `write:true` | Browser with `execute:true` |
| --- | --- | --- | --- | --- |
| `read` | Yes | No | No | No |
| `suggest` | Yes | Yes | No | No |
| `assisted` | Yes | Yes | Exact host approval | Yes |
| `autonomous` | Yes | Yes | Yes | Yes |
| `ci` | Yes | No | No | Yes |

Both grants default to false. Execution here means launching Chromium.
Static indexing uses the built-in Alloy parser and lint rules. Clients
cannot supply permissions, paths, commands or URLs.

1. Call `{"operation":"check"}` for the SHA-256 `revision`, parser diagnostics
   and design lint findings with UTF-8 byte ranges. Checks cover one sheet,
   so cross-file references may be unresolved.
2. Call `{"operation":"suggest"}` for matching `:root` color substitutions.
   Preview a whole-file replacement with `{"operation":"suggest","revision":"…","css":"…"}`.
   Inspect the exact CSS and the returned `approval`, the SHA-256 hex digest
   of UTF-8 `JSON.stringify([root,file,revision,css])`. The `root` is the
   workspace directory with symbolic links resolved, so consent given for one
   workspace never applies to a copy elsewhere.
3. For assisted editing, restart with the reviewed digest in the host policy,
   e.g. `{"mode":"assisted","file":"theme.css","write":true,"approval":"…"}`.
   Send the same proposal with `operation` set to `apply`. All findings,
   including warnings, stop replacement. On success check `applied:true`
   and run `check` again against the new revision. For `stale-revision`,
   `conflict` names the changed `file` with its `expected` and `actual`
   revisions. Inspect the current file and preview again. Never blindly retry.

For optional browser verification set `"execute":true,"html":"members.html"`
in an eligible host policy and pass `"browser":true` on each desired call.
Add `"baseline":"approved.css"` to compare screenshots against the same
page rendered with a separate reference stylesheet. Use self-contained
static HTML. Fixture scripts and external assets are blocked. Matching
Playwright Chromium runs axe and checks horizontal overflow at 320 and
1280 pixels. Screenshot comparisons cover the first 800 pixels of height
at each width. Any PNG difference stops a requested comparison. Browser
checks are opt-in per call, so static approval alone makes no visual claim.

Read version 1 `structuredContent` or the identical JSON text. `results` gives
each requested check a `status`.

| Status | Meaning |
| --- | --- |
| `passed` | The check ran without findings |
| `failed` | The check ran and `findings` counts its problems |
| `unavailable` | The check could not run. See its `reason`, such as `browser-failed` or `baseline-required` |
| `denied` | The host does not allow Chromium. Static results are still returned |

Browser checks you did not request are absent. A comparison without a baseline
is `unavailable` and does not stop the request. `checks` lists completed checks,
and `sources` lists each file examined with its SHA-256 revision. For a proposed
replacement, the `stylesheet` revision is that of the proposal. Each finding
names its `check` and source file.

`findings` holds one page. Supply `offset` (default 0) and `limit` (default 20,
maximum 50), read `total`, then pass `nextOffset` as the next offset until it is
null. A page holds at most 64 KiB of findings, or a single larger finding. Each
page repeats the checks, so send the first page's `revision` with later `check`
calls to get `stale-revision` if the stylesheet changed. A file that changes
during a request also returns `stale-revision`, without the outdated evidence.

CSS validation covers Alloy parser
diagnostics and misplaced top-level declarations. It cannot guarantee that
browsers support every property or value. A null `stop`
means success. Otherwise inspect `findings` for rule, severity, source or
viewport and available fixes. For `write-denied`, `suggest-denied`,
`execution-denied` or `approval-required`, stop for host authorization.
Correct `invalid-arguments` against the tool schema. Check the fixture
configuration and installed browser on `fixture-required`, `browser-failed`
or `verification-failed`. With host `"history":true`, call
`{"operation":"history"}` for the last 50 operation names, stop codes,
applied flags and finding counts in this process only. Delete them with
`{"operation":"clear-history"}`. Requests still running are recorded when they
finish. History is also discarded on exit. Without the host setting, both
operations return `history-disabled`.

Run `node --test crates/alloy-cli/tests/verify.test.mjs` with the checkout
dependencies and matching Chromium to exercise this workflow.

## Search the component registry

Component searches and [graph queries](#trace-a-token-change) need no Node.js.
`--suggest` and `--snapshot` still do. Run
`cargo run --locked --bin alloy-studio -- analyze . --name Button` or use the
built binary. The existing `alloy` binary accepts the same command.

```sh
alloy-studio analyze ./project --name Button
alloy-studio analyze ./project --usage Wrapper
alloy-studio analyze ./project --usage src/App.tsx:12:8 --json
```

The optional directory defaults to the current directory. Name searches match
case-insensitive substrings. Usage searches match the direct consumer's name,
file or JSX tag, including aliases. Supply an exact relative `file:line` or
`file:line:column` for the opening tag name to jump to its definition. Combine
filters to narrow results. The first line of each text entry gives the
definition's editor location.

`No matching components` means that every file was read. When some files were
not, the message says that the search is incomplete.

JSON version 1 has `version`, `components`, `incomplete` (paths) and `reasons`
(one per path). Components
sort by name then definition address. Consumer locations sort by file and
source position. Lines and UTF-16 columns start at one. JS offsets follow
`styles`. CSS definitions use zero-based half-open UTF-8 byte ranges
(`byteStart`, `byteEnd`). Text shows CSS locations as `file@byteStart`.

- **Confirmed** includes named, uppercase JSX-bearing definitions, resolved
  uses, destructured props, local TypeScript property signatures, string
  unions, reachable CVA choices and explicit CSS variable references.
- **Inferred** includes finite class-map choices, CSS selector matches and
  story or test filenames matching the component. Token definitions list
  candidates across themes without selecting a cascade winner.
- **Observed** lists literal prop values seen at JSX call sites. Analysis
  never runs the target project.
- **Unknown** flags unresolved information such as dynamic props or styles.

Story and test coverage describes direct source evidence within discovery's
scope. A resolved JSX use in a `.story`, `.stories`, `.test`, `.spec` or
`__tests__` source, or resolved Storybook default metadata naming the
component, means `present`. A filename candidate alone or incomplete analysis
of that coverage category means `unknown` when no direct match exists.
Otherwise the result is `missing`. Syntax errors, unsupported story files and
unresolved component references in coverage files appear in `incomplete`. A
component from an npm package is unresolved because packages are not indexed.
Indirect wrapper coverage, runtime rendering and test success are outside the
report. Run `node --test crates/alloy-cli/tests/*.test.mjs` after the frozen build.

## Compare token snapshots

Run `alloy diff before.json after.json` with Node.js 24 and two DTCG token
groups. The command writes a JSON report to stdout and leaves the inputs
untouched. Both snapshots must resolve. For component and route impact,
capture a [dependency graph](#trace-a-token-change) from the baseline project
with the relevant bindings.

```sh
alloy-studio analyze ./project --graph --tokens before.json --bind gap=--gap > graph.json
alloy diff project/before.json after.json --graph graph.json
```

- `api` compares token paths and resolved types. Removing a name or changing
  its type requires a major bump. Additions, compatible renames and new
  deprecations suggest a minor bump.
- `visualChanges` shows old and new resolved DTCG values, including effects
  through aliases. These indicate possible visual changes. The command
  does not render pages or evaluate Alloy expression extensions. Value-only
  edits suggest a patch. `version` gives the highest bump and its reasons,
  or `none` for no release. `changelog` includes entries at every level.
- `impact` lists baseline consumers and incomplete evidence by path. Without
  a graph, only token references are available. New paths use references
  from the candidate snapshot.
- `migration.steps` previews substitutions from deprecated paths to active
  paths of the same type. Check direct candidate `references` and review
  downstream `consumers` before editing. A step flags `visualChange` when
  values differ. Missing, incompatible, deprecated or cyclic replacements
  appear in `migration.skipped`.

For example, to rename a numeric token called `size` to `space`, keep its
old path as a whole-value alias in the candidate.

```json
{
  "space": { "$type": "number", "$value": 4 },
  "size": { "$deprecated": true, "$value": "{space}" },
  "gap": { "$value": "{size}" }
}
```

The report recognizes the alias to a new path as a rename and proposes
changing `gap` to reference `space`. For a deprecated literal, set
`$extensions.alloy.replacement` to the target path. For a rename that drops
the old path, set `$extensions.alloy.renamedFrom` on the new token to the
old path. Without either a retained alias or explicit rename metadata,
unrelated additions and removals stay separate even when values coincide.

## Trace a token change

Use the registry prerequisites above. Graph queries always emit JSON.
Start with a CSS custom property or copy an exact node ID from `--graph`.

```sh
alloy-studio analyze ./project --forward --blue
alloy-studio analyze ./project --reverse route:/shop/cart
alloy-studio analyze ./project --graph > graph.json
alloy-studio analyze ./project --forward token:palette.blue --tokens theme.json --context mode=dark --bind action.fill=--ink
```

Add `--incremental` to any graph query to reuse the last graph while nothing
changed. Use `--watch` for an initial result and one compact JSON line per
settled update. Stop with Ctrl+C.

```sh
alloy-studio analyze ./project --graph --incremental
alloy-studio analyze ./project --forward --blue --watch
```

After the first line, each one also has `changed`: node IDs that were
`added` or `removed`, and those `updated` with other incoming edges or gaps.
An ID contains its position, so a moved definition is removed and added.
Saving a file without changing it prints nothing.

The watcher polls discovery and input contents every 150 ms between scans.
It waits for two matching observations, runs one analysis at a time and
checks the inputs again before printing. Rapid saves can produce one update.
Unchanged source files stay parsed in memory. Links between files are always
rebuilt, so moves, deletions and new import targets take effect.
While configuration or selected token JSON is incomplete, diagnostics go to
stderr. A stable syntax error in a source file appears as incomplete evidence
just as it does in a clean scan.

`--incremental` keeps the last graph in `.cache/alloy/graph` in the scanned
directory. Keep this directory private and out of version control, because the
graph lists file names and selectors. The record is reused, also for another start node,
while the files, aliases, theme options and Alloy build are the same. Otherwise
the project is analyzed again. Alloy replaces the record in one step and ignores
a damaged one. Delete the directory to reset it. [Measurements](index-research.md)
explain why it is not a database. Other graph queries stay read-only.

For DTCG, use a discovered project-relative JSON file and repeat
`--context axis=choice` and `--bind token.path=--property` as needed.
The [resolver](dtcg-research.md) selects the winning authored values
before traversal. Each explicit binding connects one token through the
selected context to a CSS property. The graph follows brace aliases and
local value pointers, including composite fields. It does not evaluate
expressions or validate types. CSS scopes remain possible candidates across
themes because static analysis cannot determine the runtime cascade.

In Rust, `alloy_engine::graph::trace(&edges, start, Direction::Forward)` follows
`(dependency, consumer)` pairs and returns the reached nodes, paths and cycles.
Use the same graph for multiple library queries from a root-level ES module.

```js
import { readFileSync } from 'node:fs'
import { trace } from './crates/alloy-cli/src/trace.mjs'

const graph = JSON.parse(readFileSync('graph.json', 'utf8'))
const impact = trace(graph, '--blue', 'forward')
const causes = trace(graph, 'route:/shop/cart', 'reverse')
for (const path of causes.paths) console.log(path.map(i => causes.edges[i]))
```

- `consumers` lists unique reached IDs (dependencies in reverse). `paths`
  and `cycles` list edge indices in traversal order. Each edge points from
  dependency to consumer and carries a type, source and evidence. Repeated
  JSX uses share one edge with `additionalSources`.
- CSS and DTCG ranges use UTF-8 bytes. JSX locations use registry offsets.
  Explicit bindings are configured. Selector matches and file-based route
  relationships are inferred. Direct references are confirmed.
- Next.js traces follow nested `app/**/layout` and `app/**/page` default
  exports, including anonymous functions, and `pages` entries with optional
  `_app`. Direct class references such as `className={styles.nav}` from a
  relative default import of a `.module.css` file match only that sheet.
- SvelteKit traces follow `src/routes/**/+layout.svelte` and
  `+page.svelte`. Svelte definitions use the filename stem and first
  markup tag (file start for text-only files). Static component imports
  support relative paths, configured aliases and the default `$lib/`.
  Literal inline styles provide confirmed evidence. Simple class selectors
  in component CSS or SCSS provide inferred evidence within that file.
  A standalone `:global(.name)` can match other files. Runtime class and
  style directives remain unknown.
- Both frameworks keep parenthesized groups in layout ancestry and omit
  them from URLs. Dynamic segments retain their file spelling, so use
  `--reverse 'route:/shop/[item]'` to inspect a pattern. Its `incomplete`
  entry flags the unresolved address. The scanner does not execute runtime
  routers or enumerate parameter values. Story and test consumers are
  excluded from impact paths.
- Check `incomplete` for unresolved references, skipped files, unknown
  starts and path enumeration limits. File-level diagnostics apply to the
  entire scan. A traversal budget of 100,000 edge visits and copied path
  indices bounds enumeration while preserving the reachable graph.

## CSS language server

Run `alloy-studio lsp` over standard input and output for one local workspace.
It does not need Node.js. If `alloy-studio` is not installed, build it from
the Alloy repository.

```sh
cargo build --locked --bin alloy-studio
export PATH="$PWD/target/debug:$PATH"
```

If you use a custom Cargo target directory, put its debug directory on PATH
instead. For example, add this minimal client to Neovim 0.11's `init.lua` and start Neovim from
the project you want to inspect.

```lua
vim.lsp.config('alloy', {
  cmd = { 'alloy-studio', 'lsp' },
  filetypes = { 'css' },
  root_dir = function(_, on_dir) on_dir(vim.fn.getcwd()) end,
})
vim.lsp.enable('alloy')
```

Open a discovered CSS file and try completion inside `var()`. Hover shows
declarations. Go to definition and find references follow the same custom
property across workspace CSS files. Run `:lua vim.lsp.buf.rename('--text')`
on `--ink` to update its declarations and uses, including nested fallbacks.
Comments and quoted strings stay intact. Names use ASCII letters, digits,
underscores and hyphens after `--`. Rename treats all declarations with the
same name as one token across selectors. Review edits before saving.

The server reads the same token index as `analyze` and `lint`, and keeps
unsaved full-document updates in memory. It writes no files. Open, save and close
refresh discovery. Clients should send a file `rootUri` and support UTF-16
positions and versioned `documentChanges`. Open files carry their current
version and closed files carry `null`. Only the client applies edits.
Default CSS token warnings and incomplete syntax appear on open buffers.
Use a code action on a missing reference to replace it with a defined token.
An editor should refuse an edit made for an older version of an open file.

Only `.css` files are supported. Any other open document, or a stylesheet that
Alloy does not discover, gets an `unsupported` information message. Rename
does not change JSX, Vue, Svelte or Sass files, but a warning lists those that
contain the old name.

## Lint design rules

Run `alloy-studio lint ./project` for a version 1 JSON report, or add
`--format text` for one line per finding. It needs no Node.js. All rules
default to `warn`. Set individual rules to `off`, `warn` or `error` in a
project-root JSON file such as `rules.json`.

```json
{
  "rules": {
    "hardcoded-value": "warn",
    "arbitrary-spacing": "warn",
    "naming": "error",
    "alias-layer": "error",
    "missing-reference": "error",
    "duplicate-token": "error",
    "story-coverage": "warn",
    "unused-token": "warn"
  },
  "naming": "^--[a-z][a-z0-9]*(?:-[a-z0-9]+)*$",
  "layers": {"--semantic-": "--base-", "--component-": "--semantic-"},
  "exclude": [
    {"file": "src/vendor.css", "rule": "naming", "reason": "Upstream API"}
  ]
}
```

- The example shows the default CSS custom property naming expression and
  alias prefixes. Each matching layer must reference at least one token,
  and every reference must use its target prefix. Duplicate definitions
  share a name, file and CSS context.
- Static CSS and JSX checks flag literal hex and common functional colors
  outside token definitions, margin, padding and gap lengths, and numeric
  arbitrary spacing utilities. Missing references have no discovered CSS
  definition or explicit fallback. Results describe the inspected scope.
  Runtime values and styles loaded externally can change what resolves.
- Story coverage uses the component registry. Unknown coverage and possibly
  unused tokens always remain uncertain warnings when enabled. Inspect
  `incomplete` for skipped files and CSS diagnostics.
- Findings carry a rule, severity, certainty, context, detail and source.
  CSS ranges use UTF-8 bytes (`byteStart`, `byteEnd`). Component, attribute
  and class literal ranges use UTF-16 offsets (`start`, `end`). Both are
  zero-based and end-exclusive. Exact file and rule exclusions appear
  separately in `excluded` with their reasons.

Create a baseline once, then use the second command locally and in CI.
Both filenames are relative to the scanned root.

```sh
alloy-studio lint ./project --config rules.json --init-baseline debt.json
alloy-studio lint ./project --config rules.json --baseline debt.json
git diff --exit-code -- project/debt.json
```

Initialization refuses to overwrite a file. Checks exit nonzero for new
confirmed errors or invalid inputs. Existing errors match by rule, file,
context and detail, counting identical occurrences separately. Moving lines
preserves the match. Each check removes unmatched entries from the baseline
and reports the `retired` count, even when other errors fail the run.
Review and commit the updated file with fixes so reintroductions fail on
fresh checkouts. The final Git command detects uncommitted retirement in CI.
Use consistent discovery scope and configuration across runs.

## Review design system candidates

Run `cargo run --locked --bin alloy-studio -- analyze ./project --suggest`.
Add `--json` for the version 1 suggestion report. Both formats go to stdout.
Analysis does not execute project code, create tokens or edit files.

- **styles** ranks repeated CSS declarations and static JSX inline uses by
  frequency, then by distinct file and selector or component contexts.
  Review `extract` groups for a shared token. Single uses remain available
  as `inspect` for comparison. Each group shows up to three examples using
  the registry's source coordinates. JSX points to the style attribute.
  Typography combines declarations within a rule or inline object. Spacing,
  radii and shadows retain their property and literal value. Numeric JSX
  lengths are interpreted as pixels, with zero and unitless fields preserved.
- **comparisons** links zero-based style indices for colors with equal
  alpha and Euclidean OKLab distance (ΔEOK) at most 0.05. This review
  threshold never merges neighbors. Hex, RGB(A), HSL(A) and OKLab literals
  group by normalized `[L, a, b, alpha]` (nine decimal places for OKLab)
  and role. Text, surfaces, borders, outlines, fills and strokes stay
  separate. Common selector and component words such as `error`, `success`,
  `hover` and `disabled` further distinguish roles. These are hints.
  Check the examples for project-specific meanings. Dynamic values,
  inherited styles and the computed cascade are outside this analysis.
- **duplicates** compares components with matching root tags and literal
  roles. The score weights overlap in tag counts by nesting depth (50%),
  declared and observed prop names (30%) and consumer file/component
  contexts (20%). Each overlap is intersection divided by union, with zero
  for missing evidence. Pairs need at least 50% structural overlap, a
  shared prop (or two empty prop sets and shared usage) and a score of
  at least 0.65. Review in descending score then combined use count.
  `--name` and `--usage` filter the component pool only. Check definitions
  and consumer examples before deciding whether to consolidate.

## Vue and SCSS analysis

Run `alloy styles ./project` for Vue template bindings and
`alloy-studio analyze ./project --name Badge --json` for their token links.
For example, put `$ink: #123;` in `_theme.scss` beside this `Badge.vue`.

```vue
<template><span class="badge" :class="mode">New</span></template>
<style scoped lang="scss">
@use './theme' as t;
.badge { color: t.$ink; }
</style>
```

The registry names the component after the filename and anchors its definition
at the opening `template` name. The literal class links to `$ink` under
`inferred.tokens`. Each `references` item identifies the file, value range
(`t.$ink`), selector range (`.badge`) and `scoped` flag. These offsets and
template binding ranges are half-open UTF-16 offsets from zero in the original
file. Sass definition ranges cover the variable name including `$` in UTF-8
bytes. The link identifies a declaration, without evaluating its value.
The runtime class `mode` stays unknown. In graph queries, use the Sass
declaration ID from `--graph` (for example, `$ink@_theme.scss:0`) to keep
same-named variables in separate files distinct.

- HTML templates support quoted `class` and simple inline `style` declarations,
  plus `:` and `v-bind:` on both attributes. Bound string classes and literal
  string or number fields in style objects are static. Runtime names,
  conditional classes, arrays and computed keys are unknown. Script bindings,
  template preprocessing and entity decoding are outside this scan.
- Inline CSS and SCSS blocks and discovered `.scss` files support top-level
  single-class rules with direct `var(--name)`, `$name` or `namespace.$name`
  values. Scoped rules match only their own template. Other matches are
  workspace candidates. CSS variable definitions come from discovered CSS files.
- Sass supports semicolon-terminated top-level declarations, direct quoted
  relative `@use` (default namespace, alias or `as *`) and single-file
  `@import`, including omitted `.scss` and underscore partials. Missing,
  ambiguous and shadowed references stay unknown. Interpolation and CSS
  `v-bind()` are dynamic. Nested selectors, mixins, forwarding, package
  resolution, external style blocks and CSS Modules in Vue are unsupported.
- The scanner keeps complete bindings and rules it can read before a truncated
  block. Unclosed blocks and unfinished top-level declarations appear in
  `incomplete`. This is a partial scan, so unsupported syntax may be skipped.
