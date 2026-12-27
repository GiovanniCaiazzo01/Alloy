# Studio

How to edit, trace, preview and check a design in Studio.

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

![Alloy Studio showing primary.500 set to #123456 and the dark blue Login button](media/studio.png)

![Graph showing primary.500 linked to background-brand-primary](media/graph.png)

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

## Launch local Studio

Use Node.js 24+ and the [Rust toolchain](cli.md#rust-workspace). From the trusted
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

## Open a project without Node.js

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

### Turn repeated values into tokens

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

Authenticated clients can POST the [patch commands](../src/studioProtocol.ts)
to `/patch`. Use the registry range revision and value for each edit.
Preview or rebase returns the batch ID for apply, which returns an undo ID.
Apply and undo accept only the command type and ID. A conflict returns 409.
Switching branches also returns 409 until you reindex.

`GET /api` returns the workspace snapshot, and `/events` sends each update over
a WebSocket. Both use the [`StudioEvent`](../src/studioProtocol.ts) format, with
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
error. See [the shared types](../src/studioProtocol.ts) and run
`node --test crates/alloy-cli/tests/studio.test.mjs` with matching Playwright
Chromium installed to exercise both transports offline.

## Compare frames in Orbit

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

### Record an Orbit scenario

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

### Local frames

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

## Check accessibility in Orbit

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

### Compare accessibility impact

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

## Inspect a local page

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

## Editing and recovering a Studio session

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
line, and the rest keep their values. Try [two brands](../examples/brands/tokens.json).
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

### Keep the source color of a scale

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

The settings are those of the library’s [`palette` request](cli.md#javascript-library),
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

## Inspect a component

Open **Components** and search the library. **RouteCard** is a sample drawn with
your theme, in four variants on a light or dark background. The panel beside it
lists the role behind each part and marks those that follow the selected token.
Choose a role to edit it in Studio.

In [local Studio](#launch-local-studio), the library also lists project
components with their file and the variants found in source. Studio does not
render them there. Open their page in [Orbit](#local-frames) instead.
