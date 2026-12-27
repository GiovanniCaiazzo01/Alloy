# Visual testing

How to record baselines, compare revisions and review what changed.

## Capture visual baselines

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
[local inspector's network restrictions](studio.md#inspect-a-local-page). Requests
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

## Select affected stories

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

## Compare Git revisions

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

### Optional GitHub Action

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

## Review visual changes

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
