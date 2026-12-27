# Alloy

Edit design tokens, trace a color to the controls that use it and export CSS.
Studio runs in a browser. The native CLI can also index a local project and
serve design context to a trusted MCP client.

[English guides](site/README.md) · [Watch the 8-second demo](docs/media/demo.webm) · [Architecture](#architecture)

## Quick start

The quickest way in is the [browser demo](#try-the-browser-demo), with nothing
to install. Editing, tracing, previewing and undoing changes are free, local
and account-free.

Alloy is not published to npm, crates.io or GitHub Releases yet, so there is no
public installation. If someone gave you a private build,
[install that candidate](DISTRIBUTION.md#use-a-candidate) or
[upgrade and restore saved work](DISTRIBUTION.md#upgrade-and-rollback).

To build from a checkout, install Node.js 24+, npm and Rust 1.85+, then run

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run portable
```

`npm ci` downloads the locked packages once. With a populated npm cache you can
use `npm ci --offline --ignore-scripts` instead.

Open `portable/index.html` directly. The walkthrough uses only the built-in
synthetic project. For a terminal-only example, [compile a token pair](site/src/content/docs/index.md).

## Try the browser demo

Use the local file or open [Alloy on Pages](https://giovannicaiazzo01.github.io/Alloy/) in a
WebAssembly-capable browser. No account or repository connection is required.

1. Open **My project** and choose **Explore demo**. This switches to a synthetic
   project with its own local edits.
2. Select **primary.500**, enter `#123456` in **HEX** and press Enter. Watch the
   Login button change. The inspector flags low contrast against the existing
   label. Review the text color before using this pairing in a product.
   Open **Graph** to see which roles reference the color,
   including `background-brand-primary`.
3. Return to **Studio** and choose **Export → Alloy JSON → Download**.
   To work offline, save the [standalone HTML](https://giovannicaiazzo01.github.io/Alloy/portable.html)
   using **Save link as**. Open that file directly and choose **Import**.
   Select the JSON file, choose **Replace** and then **Apply import**.

![Alloy Studio showing primary.500 set to #123456 and the dark blue Login button](docs/media/studio.png)

![Graph showing primary.500 linked to background-brand-primary](docs/media/graph.png)

The demo reads files you select. Scanning a repository and finding source
locations require [local Studio](#launch-local-studio). Opening those locations
in VS Code also requires its URL handler. Clipboard access depends on browser
permissions. Download or select the export text if copying is denied.
Storage can be temporary or unavailable for local files and private windows.
Keep the JSON to move between browsers, origins or file paths.

The editor bundles Inter. Code and values use Geist Mono if it is installed,
or the system monospace font. Generated Tailwind CSS
includes a Google Fonts import as text. Remove that import and supply a
local font when using the CSS in an offline project.

## Development server

After installation run `npm run dev` from the checkout root.
Open `http://localhost:5173/Alloy/`. Run `npm run build` to prepare `dist/`
for the existing Pages path, including `dist/portable.html`. Use `npm run preview`
to try it locally at `http://localhost:4173/Alloy/`. For just the standalone
file, run `npm run portable` and open `portable/index.html`.

---

## Private release candidates

Private candidates need no Rust to run. Linux x86_64 and Linux ARM64 are
[checked on native runners](DISTRIBUTION.md#check-every-platform). macOS Apple Silicon,
macOS Intel and Windows x64 candidates can be built, but are no longer checked automatically. See [candidate packages](DISTRIBUTION.md#private-candidates)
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

## Launch local Studio

Use Node.js 24+ and the Rust toolchain below. From the trusted
Alloy checkout, build the single-file editor and
embed it in the native launcher.

```sh
npm ci
npm run build:studio
cargo run --locked --features studio --bin alloy-studio -- studio ./project
```

With this build on PATH, run `alloy-studio` or `alloy-studio studio` in the
workspace, or supply a directory after `studio`. Open the private URL printed
in the terminal. Keep it private and use it again to reload the workspace.
Stop the launcher with Ctrl+C. A plain Cargo build omits the editor to
support Rust-only builds. Rebuild with `npm run build:studio` after UI changes.
The HTML, styles, scripts and server are embedded. Indexing uses the existing
checkout's analyzer modules and locked dependencies at runtime.

The bar at the bottom shows the project directory, branch, short revision,
indexing activity and recovery actions in every view. Studio reads them from Git's files each time the index changes. It does
not run Git, hooks or project scripts.

### Open a project without Node.js

If Node.js 24+ is not on PATH, Studio still opens and indexes tokens, components
and routes across every package. **Edit source** and page inspection need it.
After installing Node.js, restart Studio.

The server listens on an ephemeral IPv4 loopback port and checks Host and
browser Origin. The read-only index covers the selected directory. Studio starts indexing on connection. The project selector shows the
directory name and Graph shows the indexed dependencies. Portable theme edits stay in the browser. Select **Reindex** after external
edits. The previous snapshot is marked stale during refresh and remains
available after cancellation or failure. Fix the issue and retry in place.
If files change during a scan, Studio discards the result and scans again. It
reports an error if they keep changing.

Use **Edit source** to draft changes to indexed CSS custom properties.
**Preview changes** shows the old and new values by file and selector.
**Apply reviewed changes** checks all file revisions, replaces only the
reviewed value ranges, then reanalyzes the project. A failed check after
writing rolls back the batch. **Undo source changes** restores the last
batch in this session if its files still match. Undo checks the project
again. It allows diagnostics from the original project and preserves
unrelated edits made since applying the batch. Avoid saving the same files
in another editor during apply or undo. Studio checks for concurrent saves,
but a revision check and the following write are separate operations. If
Studio reports a rollback conflict, review the listed files before retrying.
Keep backups for process or machine failures during a write.

After an external edit, **Rebase draft** refreshes the preview against disk.
A changed target value, missing declaration or ambiguous duplicate requires
manual resolution. Reindexing leaves pending edits intact. **Discard draft**
loads the indexed values. Values containing embedded comments or multiple
declarations are refused. Surrounding comments and formatting are retained.

#### Turn repeated values into tokens

**Find candidates** lists repeated colors, type styles, spacing, radii and
shadows, most used first. Among equally used values, those with the closest
similar color come first, then those in more selectors or components. Each use
links to its source. Similar colors and different roles, such as `surface` and
`surface.danger`, stay separate candidates.

1. Select the uses that mean the same thing and name the token.
2. Choose the stylesheet for the new `:root` rule. Every page that uses the
   token must load it, because Studio cannot check this for you.
3. **Preview changes** drafts the batch without writing. **Cancel** drops it.
4. **Apply reviewed changes** uses the checks described above. **Undo source
   changes** is in **Edit source**.

Studio replaces single values in `.css` files. Typography, inline styles, Vue,
Svelte, Sass, values with `!important` and similar components are for review
only. Colors with `!important` are not listed.

Authenticated clients can POST the [patch commands](src/studioProtocol.ts)
to `/patch`. Use the registry range revision and value for each edit.
Preview or rebase returns the batch ID for apply, which returns an undo ID.
Apply and undo accept only the command type and ID. A conflict returns 409.
Switching branches also returns 409 until you reindex.

`GET /api` returns the workspace snapshot, and `/events` sends each update over
a WebSocket. Both use the [`StudioEvent`](src/studioProtocol.ts) format, with
`version` set to 1.

Press **Ctrl+K** or **Cmd+K** to find commands, tokens and components.
Change the shortcut in the palette. Use the arrow keys and Enter to select a
result, or Escape to return focus. During linking, definitions are searchable
before the graph is ready. Expand **Activity** for incomplete analysis and
name conflicts. Use the file path to distinguish matching names. Select
**Open in VS Code** to open an indexed definition at its line and column.
This requires a local VS Code URL handler with access to the same paths. If
nothing opens, use **Copy location** and go to it in another editor. After you
edit and reindex, Studio keeps the selection and updates its position unless
the file has several definitions with the same name and context.
Cancelling a scan keeps the selected source visible.

In **Graph**, select a token from the palette or choose a start node.
Follow **Consumers** downstream or **Dependencies** upstream. Each node
appears once, even when several paths reach it. Arrows always point toward
the consumer. Line styles separate confirmed, observed, inferred and unknown
links. Dashed boxes are routes that the start does not reach. They say **No path
found** instead of **Not affected** when the index has gaps.

Drag or scroll the map to pan. At 50% zoom, nodes of the same kind and area
form groups. Open one to see its nodes, or zoom in for files and evidence.
Graphs with more than 80 nodes start at 50%. Filter by text or result type to
keep the matches and the paths that lead to them. Press Enter in the filter to
select the first match.

By keyboard, Tab to the map and use the arrow keys to pan it. Tab again to
reach a node, then use the arrow keys to follow links, Enter to select or open
a group and Escape to close the group. Press + or − to zoom and 0 to reset.
**Map** and **List** share one Tab stop. Use the left and right arrow keys
between them. **List** keeps the same nodes, filters and selection, and is the
default on a phone. **View evidence** goes to the source location of every link between the
start and the selected node. Nodes in a cycle or with incomplete analysis are
labeled, and their evidence names the cycle or the analyzer’s reason.
Locations without line information show the available file or byte range.

Beside the map, a portable theme shows the scene open in **Studio**, and the
RouteCard sample while it is selected in **Components**. For a
project token, Graph shows its indexed value. Studio does not run project code,
so open the page in Orbit to see it rendered.

For local clients, the URL fragment is a per-launch token. Use it as a
Bearer credential for `GET /api` (current state) and `POST /api` (JSON
`{"type":"index"}` or `{"type":"cancel"}`). The only accepted path is
`.` and it can be omitted. For live events connect to `/events` from the
same origin with the token as WebSocket subprotocol. Send the same commands
as single text frames up to 125 bytes. The socket receives the current
state and each transition through indexing, linking, ready, cancelled or
error. See [the shared types](src/studioProtocol.ts) and run
`node --test crates/alloy-cli/tests/studio.test.mjs` with matching Playwright
Chromium installed to exercise both transports offline.

### Compare frames in Orbit

**Orbit** is the main area of Studio, between the token list and the inspector.
Choose **Scene** beside it for a single preview or the color matrix. Start with
the light and dark dashboards or choose a scene, viewport and initial component
state for each frame. **Edit RouteCard in Orbit** in **Overview** adds a light
and a dark RouteCard side by side. Frames show every edit you make in the
inspector. **Current** uses your open document, while **Light** and **Dark** add
your edits to the default themes. RouteCard always uses your document, on a light
or dark background. **Add frame** copies the selected settings, up to 24 frames.

**Second pane** splits the area. It shows the selected frame before your edits,
**Audit** or **Changes**. Drag the divider or use the arrow keys on it. The split,
its tab and **Focus mode** are saved for each branch. On a phone the second pane
replaces the frame, and **Back to preview** returns to it.

- In **Design**, drag a title or focus it and press the arrow keys. Shift
  moves in larger steps. Drag the dotted background to pan, scroll with a
  trackpad or swipe on touch. Use **Align row** to arrange frames by list order.
- Use the **Frame list** and **Locate** to reach a frame by keyboard. **Save
  layout** stores frame settings, positions, zoom and pan in this browser for
  this branch. Previews unmount offscreen. Scenario steps still reach suspended dashboards.
- **Interact** runs scene controls. **Inspect** shows the token behind a
  scene action or heading and selects it in the inspector. **Scene color** opens
  a trial: **Apply draft** previews one primitive color across scenes that use it,
  including linked roles. **Discard** restores their original colors. Trials never
  enter the document, layout or export.

#### Record an Orbit scenario

In **Interact**, choose a Dashboard in **Frame list** and check **Include
frame** for each comparison width. Live synchronization starts off. Enable
**Sync selected** to mirror report navigation, the last focused report
control (outlined without moving keyboard focus), entry scrolling, fixture
changes and frame theme between included dashboards.

**Record scenario** replaces the in-memory recording, resets the selected
dashboard’s report and records its starting theme. During recording only
that frame broadcasts. Open **Reports**, choose **Expenses**, switch **Frame
theme**, and try **Loading**, **Empty**, **Error** and **Success** in the
fixture selector. These states use fixed local data and wait for your next
action. **Stop recording**, then **Replay** on the included dashboards or,
with none included, the current dashboard. Replay applies the recorded
theme to those frames and compares each visible one with the recorded step.
It ends at the first difference and names the step, the frame and what it
found. **Stop replay** ends it without running later steps. **Export Playwright** downloads a test for each
distinct target width in one file. Save it under a unique name in `e2e/`
and run it with the project's desktop Playwright configuration against a
clean local preview. Each action is a numbered step, so a failure names the
first one that differs. The test refuses requests to other origins and any
method other than GET or HEAD, and fails if the page tries one.

Only those named controls can generate steps. Sign-in fields, command text,
scene action buttons, submissions and local pages are excluded. Recording,
frame inclusion and live sync are never saved with a layout. Export before
leaving Orbit to keep the scenario.

#### Local frames

In local Studio, a project opens with a light and a dark **Local page**
frame. Start your app's development server, enter its address and select
**Authorize preview** in each frame. **Use a demo scene** shows a built-in
dashboard instead. In other frames, select **Local page** as the scene. A frame
accepts a trusted loopback HTTP page or direct story URL. Use different story
URLs for component states.

Studio suggests the last page you opened, also after a restart, but every
session needs a new authorization. The address is kept without its query and
fragment in `.cache/alloy/studio` in the project, which Git ignores. Delete that
directory to forget it. Story URLs are not kept.

Chromium uses the selected viewport and preferred color scheme.
Each session follows the network restrictions below. Clicks can cause side
effects on the local server. Orbit takes a new screenshot after each click.
Use **Refresh** for delayed updates. **Inspect** reads the element at the
clicked point without activating it. The frame shows its DOM, computed styles,
viewport and [token provenance](#inspect-a-local-page) from the open session.
Studio reads the same element again after each action. If the page removed or
replaced it, the frame marks its provenance as unknown until you inspect again.

If the local server stops, the frame keeps the last preview and says so.
Restart the server, then select **Reload page** to open the authorized URL
again. **Stop** closes a session at any time, even while the page is busy.
Other frames keep their own browser, storage and origin.

To compare one change across frames, choose a color under **Project role**, below
the token value in the inspector, and select **Preview in local frames**. Studio lists CSS variables from the
workspace index that resolve to a color, with their alias path and source
lines. Each visible frame shows the change or explains why it has none:

- the page does not use the variable in this viewport
- a narrower scope such as `.dark` sets its own value
- the variable is missing at run time, for example because Tailwind's
  `@theme inline` or a preprocessor fixed the value at build time. Edit the
  source, rebuild, then select **Reload page**

**Discard project draft** restores every frame, even while updates are pending.
Paused frames follow when they return to view, and reloaded pages get the draft
again. Source files never change.

**Apply CSS draft** changes a single frame. It adds a temporary root
custom property in that browser. Scoped overrides or page security policies
can prevent a visible change.
**Discard CSS draft** removes the override without editing any source file.
Moving a frame offscreen pauses its scripts and timers. Bring it back to
continue from the same state. Dedicated workers keep running while paused.
Orbit allows six concurrent local sessions, including paused ones. Stop a
frame, change its settings, or switch to **Scene** or another view to close it.
On a phone, opening the inspector pauses the frames instead. Following a token to **Graph** also
pauses the frames until you return. Idle sessions expire
after five minutes. URLs and sessions are never saved with the layout.

### Check accessibility in Orbit

In an authorized local frame, select **Check accessibility**. Use disposable
data. Tab, focus handlers and resizing can change app state or trigger local
requests. The numbers on the screenshot follow Chromium’s Tab presses from
the current focus. **View findings** jumps to the ordered list, including
offscreen stops. Expand **Other semantics** for additional roles, accessible
names, ID references and states. Preview updates clear the overlay and label the last impact report as previous.

- Orbit checks up to 80 Tab presses in the main document. Repeated focus
  and covered center points need human review. Modal focus containment
  can be intentional. In **Interact**, click a dialog opener, then select
  **Check dialog Escape** to send Escape and compare focus with that opener.
  Check delayed transitions, nested dialogs and intentional alternate
  destinations manually.
- Orbit compares each stop with and after focus and flags stops whose own,
  parent, label or adjacent styles stay the same. Text fields show a cursor
  and are not flagged. A style change can still be too faint to see. Orbit
  also flags open dialogs without a name and stops outside a dialog marked
  `aria-modal`.
- The local axe-core scan includes target size and focus order semantics.
  Small targets that meet the spacing rule are listed with their size, apart
  from failing ones. Review flagged targets for
  inline, equivalent control, user-agent and essential presentation
  exceptions. Incomplete checks also require review.
- Reflow compares current dimensions, a half-size CSS viewport simulating
  200% zoom, and 320 CSS pixels with normal text, doubled text and RTL.
  Doubled RTL text is also measured at 480 and 900 pixels and with the
  frame rotated.
  Orbit restores the viewport, modified text nodes and root direction.
  Review clipping and horizontal scrolling with real translations, browser
  zoom and any layouts that require two-dimensional scrolling.

**WCAG 2.2 level** shows findings up to A, AA (the default) or AAA and says
how many are hidden. Findings without a level, such as best practices, always
appear. The same filter applies to the listed gesture and motion checks,
which Orbit cannot run for you.

Confirm focus visibility, logical reading and reverse Tab order, keyboard
escape paths, meaningful labels and assistive technology behavior by hand.
Check embedded documents and shadow trees separately. Automated observations
cannot establish accessibility conformance.

#### Compare accessibility impact

1. Run **Check accessibility** before editing. The first scan is the baseline
   until you close the frame. Use **View findings** and group by component,
   affected token, severity, coverage or new versus existing findings.
2. Enter a CSS variable and color, then **Apply CSS draft**. Review the
   original root value and proposed override. This changes only the preview.
3. Run **Check accessibility** again. The whole page is rescanned to catch
   regressions outside the expected components. A verified fix requires an
   explicit axe pass for the same rule, page address and DOM element. Fixing
   one of two matching buttons leaves the other open. Replaced elements,
   missing checks, incomplete results, target exceptions and keyboard or
   reflow concerns need manual review. So do missing names and text
   alternatives: Orbit never proposes the text, and a name that appears later
   still needs your confirmation. Suggested changes are open violations.
   Loading another page drops the CSS draft and keeps earlier findings open.
   Discard the draft and rerun to compare the original again.

Component hints use the nearest `data-component`. A token link means
switching the draft off changed computed text or background colors during
the scan. Transitions, layered paint and page updates can obscure attribution.
Unmapped results remain visible. Review source separately in **Edit source**.

**Preview simulation** switches Chromium to forced colors, reduced motion
or one of three approximate color vision filters. Real system palettes and
individual perception vary. Every simulation is marked as unverified, and
color vision filters as illustrative. Reduced motion requests a preference and still
screenshots cannot establish animation behavior. Turn simulation off before
comparing checks. Verify with real settings and assistive technology.

### Inspect a local page

With the matching Playwright Chromium and its system libraries installed,
select **Inspect local page**. Enter the URL of an already running trusted
HTTP server on localhost, 127.0.0.1 or [::1]. This works for Vite pages,
served HTML fixtures and direct Storybook canvas links such as
`http://localhost:6006/iframe.html?id=button--primary&viewMode=story`.
Enter a CSS selector such as `button`. **Authorize and inspect** runs that
page in a fresh browser for one capture. It can cause side effects on
the selected server. Studio never starts a project command. Static indexing
works independently of the browser installation.

The authenticated HTTP-only `POST /api` command is
`{"type":"inspect","authorized":true,"url":"http://localhost:5173/","selector":"button"}`.
Add `"theme":"dark"` to prefer a dark color scheme. Keep the JSON within 1,024 bytes. Each capture uses a 1280 × 720 viewport,
blocks service workers, WebSockets, redirects and cross-origin resource
requests, and closes Chromium afterward. Apps requiring those resources may
render incompletely. Use a final URL with all dependencies on the same origin.

The response records the final URL, selector, time, viewport, first matching
element's outer HTML, computed styles and CSS variable references in
matching rules and inline declarations. For `iframe.html` URLs with an `id` parameter,
Studio waits for a match inside the Storybook canvas (`#storybook-root`)
for up to eight seconds. If no canvas appears, Studio queries the page
directly to support plain HTML fixtures with the same URL pattern.
Inspection follows explicit inheritance and common
inherited properties such as color and typography. Each reference includes its
declaration, source, line when available and computed variable value when
resolved. The inspector filters same-property overrides and unused
fallbacks. Treat the results as evidence from matching declarations.
Complex cascades such as mixed shorthands and longhands can still
include inactive references.
A failed attempt leaves the previous capture and your edits in place.

**Rendered styles** compares the captured element with the current workspace
index. **Verified** means a single direct `color` or `background-color` variable
reference resolves through simple CSS aliases to a literal color that Chromium
confirms. Each token must have one indexed definition, matching stylesheet
contents and the same dependency path. Inline overrides, ambiguous declarations,
unavailable evidence and differences between the served and indexed CSS show
**Unknown provenance**. Equal colors alone cannot identify a token.

Expand **Open token** to see its definition, indexed alias ranges and VS Code
link without leaving the capture. **Show in graph** opens the token in
**Graph**, where you can also use **Edit source**. **Return to inspected
element** goes back to the same capture or Orbit frame. A `data-component="Button"` attribute and
declared variant attributes such as `data-tone="quiet"` can suggest a component
source. Studio labels these as hints because DOM attributes alone cannot prove
which component rendered an element.

### Capture visual baselines

Use the repository's Node and Playwright installation with a trusted local
HTTP fixture on a fixed port. Save a configuration such as `fixture.json`.

```json
{
  "url": "http://127.0.0.1:5173/card",
  "environment": "linux-ci-fonts-v1",
  "engine": "chromium",
  "requiredCSS": ["display: grid"],
  "viewport": {"width": 1280, "height": 720},
  "theme": "light",
  "masks": [".live-counter"],
  "data": {"/api/profile": {"name": "Ada"}}
}
```

```sh
npm run --silent visual -- record fixture.json .cache/alloy/baselines
npm run --silent visual -- check fixture.json .cache/alloy/baselines
```

Run both commands per `engine` (`chromium` by default, `firefox` or `webkit`).
Each has separate baselines in the same directory. For a missing browser,
run the returned `setup` command, such as `npx playwright install firefox`.
If the browser is installed but Linux libraries are missing, `setup` gives
the `install-deps` command instead. A reference recorded by another engine
is never compared. Reports name the engine and version. In Firefox and
WebKit they list `cause attribution` as `unavailable`, because tracing a
change to its declaration needs Chromium.
If any `requiredCSS` condition fails `CSS.supports()`, Alloy lists it in
`unsupported` and stops before visiting the fixture.

Each capture authorizes **two visits** in isolated contexts with the
[local inspector's network restrictions](#inspect-a-local-page). Requests
can affect the selected server. Use disposable data and keep secrets out of
URLs, selectors and visible content. The required environment label should
identify your OS image and font set. Viewport and light/dark color scheme
default to the values shown. Omit masks and data when unused. Each CSS mask
must match a visible element. Playwright covers matching boxes in pink.
Text can paint a pixel outside its box, so mask a slightly larger parent if
a masked region stays unstable at its edge.
Data maps exact local paths including queries to JSON responses for fetch
and XHR. Other requests reach the local server.

Alloy fixes the date, seeds Math.random, requests reduced motion and disables
animations for the screenshot. Timers still run. It waits for network idle,
fonts and image decoding. Each versioned PNG and JSON pair is keyed by URL,
environment, platform, architecture, browser engine and version, rendering settings,
masks and a digest of fixture data. Record creates new files exclusively,
including a hash-checked `.elements.json` file for geometry and styles.
Keep IDs and CSS values free of secrets too. Check compares exact PNG bytes
and captured element evidence without updating the baseline. Older baselines
still support pixel comparison. Record in a new directory for element review.

The command prints one JSON result. Only `recorded`, `passed` and `skipped` exit 0.
A stable difference gives `changed`, disagreeing visits give `unstable`,
and unavailable pages, assets, masks or incomplete baseline pairs give
`missing`. Set `"exclude": "reason"` to report `excluded` without visiting.
An unstable result lists the `elements` that differed and a `report` with
both visits to open in [Changes](#review-visual-changes). Pin their data or
mask them, then run again.
These outcomes and `unsupported` exit 1. Configuration, other startup and
file errors exit 2.

On Linux, use the project's Playwright builds of Chromium and Firefox.
WebKit is optional. To verify isolation with one local fixture, run

```sh
node --test --test-name-pattern='one fixture keeps separate baselines' crates/alloy-cli/tests/visual.test.mjs
```

After recording Chromium, the first Firefox check should report
`missing` with reason `baseline`. The test records and checks Firefox
in the same directory, then checks Chromium against its original baseline.
Run the same command without `--test-name-pattern` for the full visual suite.

### Select affected stories

Run one check per story URL. To limit captures, add an `impact` object to
each fixture. Set `graph` to the JSON object from `analyze --graph`, `story`
to the exact graph ID of the component or route exercised by that story,
and `changed` to the changed node IDs. The following example
uses a graph loaded into the JavaScript variable `graph`.

```js
fixture.impact = {graph, story: "Card@src/Card.tsx:3:1", changed: ["--brand"]}
```

Alloy follows dependencies back from that consumer. A matching path,
unknown node, incomplete analysis (including dynamic styles), cycle or
uncertain dependency keeps the capture. The JSON `reason` and the Changes
report name the path, node or edge responsible. Routes below a shared
layout are always captured, because the layout's global CSS can restyle a
page without an edge in the graph. Missing and unstable results keep
this evidence in `inclusion`. An unaffected story returns
`skipped` with exit 0 without visiting the URL. Record ignores `impact`.
Omit `impact` for full checks, especially when the graph or change list
could be stale or omit dependencies. Both modes use the same baselines.

### Compare Git revisions

Use a trusted Alloy checkout with Node 24, matching Playwright Chromium,
Rust and the cached Cargo dependencies. From a repository containing two
local commits, point the [visual fixture](#capture-visual-baselines) URL at
a committed static page, for example `http://localhost/examples/card.html`.
The URL path maps to each detached worktree's root. Directory URLs ending
in a slash load `index.html`. Playwright fulfills requests from local files
and fixture data. No server, dependency installation or build runs in either
worktree. Compile apps to static fixtures before committing them.

```sh
npm run --silent visual -- compare HEAD~1 HEAD fixture.json ../review.html --allow-project-code
```

Only authorize reviewed revisions in a trusted repository. Checkout can
run configured Git filters and pages can execute scripts. Use disposable
data and a sandbox without secrets. Both revisions use the same settings
and always get full capture even with an impact filter. Git hooks are
disabled. The command removes its temporary worktrees on completion,
failure, Ctrl-C or SIGTERM. Existing output files are preserved.

Open the new HTML file offline for commit IDs, captures, masked regions and
a heatmap when changed. If two visits to one revision disagree, the status is
`unstable` and the report shows both visits instead. Keep it private because it embeds screenshots. JSON stdout
includes status, base and head commit IDs and, for completed comparisons,
changed pixel count. Exit 0 means passed, 1 means changed or unavailable
(check status), and 2 means a command error.

#### Optional GitHub Action

Add this step to a manually approved Linux job with read-only permissions,
a trusted checkout of Alloy containing both commits, credentials disabled
after checkout, and the dependencies above installed. Keep the action,
toolchain and settings on the trusted revision. Never run unreviewed PR
code with secrets or elevated permissions.

```yaml
- uses: ./.github/actions/visual
  with:
    base: HEAD~1
    head: HEAD
    fixture: fixture.json
    allow-project-code: 'true'
    fail-on: change
```

Authorization defaults to false. The default `change` policy fails on
differences or errors. Choose `error` to allow differences. Unavailable
captures always fail. Only a fixed status and pixel count reach the job
summary. The action deletes the private report and uploads nothing.

### Review visual changes

A changed or unstable run uses the frozen Rust workspace locally and prints a
`report` path. In **Changes**, choose **Open visual report** and select that
`.changes.json` file. It contains both screenshots and a heatmap, so keep it
private with the baseline. No fixture server is needed during review.

For direct CSS variable uses with unambiguous stylesheet definitions,
Changes shows the token path and current declaration ranges, starting
with the use. Lines and columns start at one and ends are exclusive.
Inline or unresolved definitions can lack attribution. **Probable cause**
means the changed token is a candidate. **Confirmed by isolated replay**
means replacing only the terminal literal with the old token value in
the disposable second visit changed the computed property and restored
the entire baseline PNG. Undoing the edit restored the current PNG.
This conservative check can leave
independent simultaneous changes probable. It does not identify which
source edit introduced the difference.

Use Tab and Enter or Space to switch between **Side by side**, **Slider**,
**Overlay** and **Heatmap**. Drag the range control or use arrows, Home and
End for reveal or opacity. Heat runs from yellow to red by maximum absolute
RGB channel difference. Select an element to outline its old and new bounds.
Counts cover the union of those bounds and can overlap across elements.
Pixels outside changed boxes appear together in a separate finding, with
their bounds and the smallest element that contains them. Changes lists each
mask with its position as excluded from comparison. For an unstable run it
shows the first and second visits, and nothing can be approved.

Give elements stable IDs for matching. Without an ID, Alloy uses DOM
position. Evidence covers visible, unmasked light DOM elements in the
viewport, their computed paint and custom properties referenced by inline
styles or matching CSS rules. Matching declarations can be overridden.
Use the images to confirm the cause. A token value can change even when
the rendered colors match.

**Approve** marks just that finding as intentional. **Reopen** reverses it.
Other findings stay available. Decisions are stored in this browser for
the branch and exact report. Open the same file again to resume. Theme
token approvals apply to the specific before and after values. Approval
leaves the baseline, project files and CLI exit status unchanged.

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
  workspaces. It parses JavaScript and TypeScript with [Oxc](THIRD_PARTY_NOTICES.md#rust-crates).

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
[resolver API, precedence and conformance gaps](docs/dtcg-research.md#supported-dtcg-202510-subset).

### Color conversion and primitive scales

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
the [`anchor` step](docs/color-research.md). Export each shade for its clipping
report. An optional `Lock` sets the minimum contrast of one step on an opaque
background. It changes lightness between the anchor and that end, and
`ScaleError` gives the best ratio when that is not enough.

### Portable documents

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

### Editing and recovering a Studio session

Drag a color to preview linked roles. Release to commit once or press Escape
to cancel. **Edit palette** lets you change several shades together or
generate eleven steps from 50 to 950. **Source color** starts as step 500. Choose
the **Anchor step** that should hold it, or type another color such as
`color(display-p3 1 0 0 / 0.5)`.
Studio lists steps clipped to sRGB and warns when an end reverses the order
from light to dark. **Apply palette** commits one undo step. It stores the shades
as hex and [the source color with its settings](#keep-the-source-color-of-a-scale),
so you can reopen the theme and generate the same scale again. A **Contrast lock** holds one step to a minimum ratio and
explains when the scale cannot reach it. Saved nine-step scales open unchanged
and gain 50 and 950 only when you generate shades.
In **Import**, open **Inspect resolved tokens** to read a DTCG file for one brand,
mode or other context without importing it. Broken tokens show the reason and
line, and the rest keep their values. Try [two brands](examples/brands/tokens.json).
Use Up and Down on numeric fields, Shift for steps of ten and Alt for tenths.
Under **Responsive sizes**, set optional minimum-width overrides. For example,
`"sizes": {"md": "20px"}` on a typography token uses the theme’s md breakpoint.
Scenes simulate 360 or 1280 CSS pixels with a 16px media-query baseline.

The header shows the token you are changing, with its old and new value, in
every view. Select it to open **Changes**. **Alloy appearance** switches the
editor between Titanium, Graphite and High Contrast. The choice is saved in this
browser and never changes your theme or its previews. On a phone, Studio shows
one pane at a time and starts from the preview.

Studio keeps the current theme and original comparison in browser storage
under `alloy:studio:v1` for My project on main. Other branches use their own keys.
If either is incompatible, saving pauses. Download the original, repair the
session JSON and choose **Restore session**, or keep a backup and start fresh.
Document settings reopen recovery. The latest raw backup is stored under the
session key plus `:backup`. Older copies receive numeric suffixes. If storage
is full, download the original before freeing space.

#### Keep the source color of a scale

Themes in `alloy/1` JSON can hold an optional `scaleSources` object next to `primitives`:

```json
"scaleSources": {
  "primary": {
    "color": "color(display-p3 1 0 0 / 0.5)",
    "anchor": 600, "light": 0.96, "dark": 0.24, "hue": 0, "chroma": 0.04,
    "lock": { "step": 400, "background": "#000000", "minimum": 3 }
  }
}
```

The settings are those of the library’s [`palette` request](#javascript-library),
and only `lock` is optional. The field never changes generated CSS, SCSS or Tailwind
output, and JSON keeps it. Malformed entries are errors, like any other invalid value.

Alloy generates the scale again whenever it reads the theme, and drops a source
that no longer gives the saved shades. This happens when you edit a generated
shade by hand, in Studio, in the file or with a `merge` request, and when you
rename or remove the scale. Undo restores the source with its shades. Imported DTCG
tokens carry colors, not settings, so a scale they change has no source.

Versions of Alloy without this field open the theme, give the same stylesheets and
keep the field when they save or export it. They do not show the source color, and
start again from the hex of step 500. They also leave the field in place when you
edit a shade, so this version drops it the next time it opens that theme. Merging
the theme into another with an older version drops the field without a warning.

### Inspect a component

Open **Components** and search the library. **RouteCard** is a sample drawn with
your theme, in four variants on a light or dark background. The panel beside it
lists the role behind each part and marks those that follow the selected token.
Choose a role to edit it in Studio.

In [local Studio](#launch-local-studio), the library also lists project
components with their file and the variants found in source. Studio does not
render them there. Open their page in [Orbit](#local-frames) instead.

### JavaScript library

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

### Compile tokens

Run `alloy build FILE|- [--from INPUT] [--format OUTPUT]`. Use `-` for stdin.
The command writes one artifact to stdout and diagnostics to stderr. For
example, try the [composite fixture](crates/alloy-cli/tests/fixtures/composites.json).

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

### Use the Tailwind v3 preset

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

### Index CSS and Tailwind v4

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

### Discover a frontend workspace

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

---

### Map React style expressions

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

### Export design conventions for coding tools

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

### Serve local design context over MCP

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

#### Optional Streamable HTTP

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

#### Read-only tools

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

#### Verify and patch a CSS fixture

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

### Search the component registry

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

### Compare token snapshots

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

### Trace a token change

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
a damaged one. Delete the directory to reset it. [Measurements](docs/index-research.md)
explain why it is not a database. Other graph queries stay read-only.

For DTCG, use a discovered project-relative JSON file and repeat
`--context axis=choice` and `--bind token.path=--property` as needed.
The [resolver](docs/dtcg-research.md) selects the winning authored values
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

### CSS language server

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

### Lint design rules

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

### Review design system candidates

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

### Vue and SCSS analysis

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

## 📖 Usage

### 1. Define Primitives

Start with your base color scales. Alloy ships with sensible defaults for `grey`, `primary`, `secondary`, and `pink`, but you can add any scale you need.

```css
/* Generated output */
@theme {
  --color-grey-100: #f4f4f2;
  --color-grey-200: #eae9e5;
  --color-grey-300: #dfddd8;
  --color-grey-400: #cac7be;
  --color-grey-500: #a29f98;
  --color-grey-600: #797772;
  --color-grey-700: #51504c;
  --color-grey-800: #282826;
  --color-grey-900: #0a0a0a;

  --color-primary-500: #ffc404;
  /* ... */
}
```

### 2. Map Semantics

Create aliases that describe *intent*, not *value*.

```css
@theme {
  --color-background-neutral-primary: var(--color-grey-100);
  --color-text-neutral-primary: var(--color-grey-900);
  --color-border-neutral-active: var(--color-primary-500);
}
```

### 3. Set Typography

Configure your type scale with exact measurements.

```css
@theme {
  --text-display-large: 3.063rem;
  --text-display-large--line-height: 120%;
  --text-display-large--letter-spacing: 0;
}

@utility type-display-large {
  font-family: var(--font-sans);
  font-size: var(--text-display-large);
  line-height: var(--text-display-large--line-height);
  letter-spacing: var(--text-display-large--letter-spacing);
  font-weight: 500;
}
```

### 4. Export & Ship

Click **Export** → **Copy CSS** → Paste into your `globals.css`. Done.

---

## Architecture

```mermaid
flowchart LR
  Document[Demo or imported tokens] --> Studio[React Studio]
  Studio --> WASM[Rust engine via WebAssembly]
  WASM --> Output[CSS or JSON]
  CLI[Native CLI] --> Engine[Native Rust engine]
  Engine --> Output
  Files[Local project] --> Index[Static analysis and graph]
  Index --> Launcher[Loopback Studio launcher]
  Launcher --> Studio
  Index --> MCP[Local MCP tools]
```

The portable editor works without the launcher. [Local Studio](#launch-local-studio)
adds repository analysis and reviewed source edits. [MCP](#serve-local-design-context-over-mcp)
uses the same analysis and defaults to read-only stdio.

## Export formats

| Available in this checkout | Where |
| --- | --- |
| Tailwind v4 CSS, Tailwind v3 preset and Alloy JSON | Studio |
| CSS, Tailwind v4, Tailwind v3, JSON, SCSS, JS, TS and Style Dictionary | [CLI compiler](#compile-tokens) |

Bidirectional Figma Variables sync is an idea and does not ship in this
checkout. Alloy is not published to a package registry yet.

---

## 🧩 Built With

- [React](https://react.dev) — UI framework
- [Tailwind CSS](https://tailwindcss.com) — The target system
- [Lucide React](https://lucide.dev) — Iconography
- [Inter](https://rsms.me/inter/) — Bundled studio font

---

## 🤝 Contributing

See the [contribution guide](CONTRIBUTING.md) for branch, commit, review and changelog conventions.

---

## 📜 License

Alloy is licensed under either the [MIT License](LICENSE-MIT) or the
[Apache License 2.0](LICENSE-APACHE), at your option. Third-party material keeps
its own terms. See the [third-party notices](THIRD_PARTY_NOTICES.md), the
[license texts](https://giovannicaiazzo01.github.io/Alloy/licenses.txt) included
in web builds and the [distribution notes](DISTRIBUTION.md).

---

<div align="center">

**Made with 🔥 by the Alloy community**

[⬆ Back to Top](#alloy)

</div>
