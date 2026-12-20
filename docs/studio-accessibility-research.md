# GH-41 · Studio inspector keyboard access and reflow

This offline review cites the installed [axe-core 4.14.1](../node_modules/axe-core/package.json#L3). Line numbers below refer to `node_modules/axe-core/axe.js` in that release.

## Pointer targets

The [Studio accessibility test](../e2e/studio.spec.ts#L86-L99) runs the default scan at 1440 and 390 CSS pixels and reports only serious and critical violations. The [target-size rule](../node_modules/axe-core/axe.js#L38106-L38123) for WCAG 2.2 AA 2.5.8 is serious but disabled by default. Enable it explicitly and review incomplete results.

A target can pass by size **or** spacing. Aim for a clickable area at least 24 × 24 CSS pixels, even for a smaller icon. For an undersized target, check that a 24 CSS pixel diameter circle centered on its bounding box clears other targets and the corresponding circles of other undersized targets. This does not require a 24 pixel gap between controls. See [distance calculation](../node_modules/axe-core/axe.js#L19446-L19484) and [spacing check](../node_modules/axe-core/axe.js#L30209-L30260).

The [matcher](../node_modules/axe-core/axe.js#L32855-L32880) looks for focusable widgets and skips targets in text blocks, SVG elements and image map areas. The [size check](../node_modules/axe-core/axe.js#L30052-L30112) can ignore fully obscured controls or return incomplete for overflow. A skipped control still needs review. For any claimed exception, document the reason, such as a same-page equivalent control, inline text, unmodified browser sizing or an essential presentation.

## Keyboard and layout checks

[Button naming](../node_modules/axe-core/axe.js#L37182-L37191) checks name sources. A [scrollable region](../node_modules/axe-core/axe.js#L38011-L38019) can pass through focusable content alone. [Focus order semantics](../node_modules/axe-core/axe.js#L37393-L37404) checks roles on selected elements and has minor impact. These checks cannot demonstrate the editing workflow.

- Use Tab and Shift+Tab to reach and leave the inspector. Verify visible focus, meaningful names and normal activation keys. Change a value with the keyboard and verify the preview updates. Check where focus returns after closing a panel.
- Repeat at 320 CSS pixels wide with long labels and expanded sections. Check for clipped controls, hidden focus and page-level horizontal scrolling. Verify the inspector remains usable independently of any two-dimensional canvas.

## Orbit evidence and limits

The [frame UI](../src/LocalFrame.tsx) keeps findings in memory until the next preview update. The [browser checks](../crates/alloy-cli/src/accessibility.ts) use the following inputs.

| Display | Source | Limit |
| --- | --- | --- |
| Numbers and focus warnings | Chromium Tab presses and center hit tests | Up to 80 presses, current main document. Markers outside the screenshot are clipped. |
| Role, name, state, relationship | Chromium accessibility tree and authored DOM attributes | No name length limit found. Optional states and relationships depend on the element. |
| Violations and review items | axe rule ID, target selector and help | No count or selector length limit found. Incomplete results and target-size exceptions need judgment. |
| Reflow | Document width and element overflow under each layout | Text excerpts up to 100 UTF-16 code units. Long text is a simulation. |
| Focus restoration | [Session click target and focused element after Escape](../crates/alloy-cli/src/inspect.ts) | One observed opener. Delayed changes and nested dialogs need manual checks. |

The [Studio fixtures](../crates/alloy-cli/tests/studio.test.mjs) contrast separated and crowded small buttons, restored and misplaced focus, and fitting and clipped labels. A clean automated result leaves the manual checks above pending.
