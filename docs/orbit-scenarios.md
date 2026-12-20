# Orbit scenario stress checks

Open Orbit in Interact mode with `npm run dev`. The development-only
switch in [ReportData.tsx](../src/ReportData.tsx) offers Demo data, Worst
case, Empty, One and 1,000 rows. The URL keeps the selection on reload.
Use Success in the report fixture selector to see the development rows.

## What broke

| # | Severity | Field | Worst case | Result | Fix |
| --- | --- | --- | --- | --- | --- |
| 1 | Broken | Report entry | 李 · −$1 | The guest Chromium screenshot at 1920px shows a missing glyph for 李. | Provide a CJK fallback font in the browser environment. The development fixture is in [Reports.tsx](../src/Reports.tsx#L8). |
| 2 | Ugly | Report entry | Aleksandra Wiśniewska-Kowalczyk · $1,284,500.99 | At 320px with 200% root text, 32px letters crowded into 25px lines. | Use proportional line height and an em-based scroll area in [orbit.css](../src/orbit.css#L83). The Chromium regression checks scaling. |

## Decisions

Keep full entries readable by wrapping long words and scrolling vertically.
Only the development switch produces large lists. The standalone scenario
uses 24 fixed rows per successful report.

## What held up

Chromium rendered all five datasets at 320, 1440 and 1920px. The comparison
covered light and dark frames, 360 and 1280px frame widths, and enlarged text
at 320px. The long email, accented names, CJK, emoji and negative and
seven-digit amounts stayed inside the column. Empty reports showed a message.
The 1,000-row selection survived reload. No RTL mode is offered by Orbit.

## Data boundaries

| Rendered value | Source and type | Limits |
| --- | --- | --- |
| Frame inclusion count and recording position | Orbit frame list, integers | 0–24 included, 1–24 when recording |
| Frame theme and target width | Frame settings, string and integer | Light, Dark or Current and 360, 768 or 1280px |
| Report heading, menu buttons and expansion | Dashboard state, enum and boolean | Revenue or Expenses, open or closed |
| Fixture selector and status | Fixture enum and fixed strings | Loading, Empty, Error or Success |
| Entry text and amount | Local row generator, string | 24 rows, $120–143 revenue or $40–63 expenses. No text limit found for development rows |
| Focus outline and scroll offset | Optional named control and integer pixels | Five controls, offset bounded by the scroll area |
| Step count and progress | In-memory list length and latest typed step | No limit found. Consecutive scroll events share one step |
