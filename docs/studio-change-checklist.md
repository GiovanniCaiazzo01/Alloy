# Studio change workflow

## Manual accessibility checklist

Use disposable data. Keep the local Studio link private.

- [ ] With the mouse set aside, use Tab and Shift+Tab to reach the workspace controls. Check the focus ring on each stop. Open the palette with Ctrl+K or Cmd+K, move with arrows and press Escape. Focus should return to the opener.
- [ ] With a screen reader, find `primary.500` in the palette. Check the selected option, Graph start node, List nodes and panel width labels. Use arrow keys on a divider and the HEX field instead of dragging.
- [ ] Set HEX to `#123456` and press Enter. Check the Login background in Preview and button contrast in Audit. Approve the token in Changes. Reload, undo, reload and redo. Check that the approval follows the reviewed value.
- [ ] At 400% browser zoom on a 1280 × 720 window, tab through Inspector and Preview. Check that focus stays visible and text controls need no horizontal page scroll. Enable reduced motion and switch preview widths.
- [ ] On a phone, use View to open Changes. Check the old and new values, tap Approve, reload and tap Reopen. Confirm that Undo removes the change.
- [ ] In a local project with `:root { --ink: blue; --label: var(--ink); }`, trace `--ink` in List with the arrow keys. Preview red and check the diff before applying. Listen for verification, reopen the private link in the same tab and undo. Cancel a rescan and check the stale status before retrying.

## Scope of automated checks

[Browser journeys](../e2e/journey.spec.ts) use Chromium touch emulation and a 320 × 180 CSS viewport for the 400% reflow check. The [local Studio journey](../crates/alloy-cli/tests/studio.test.mjs) verifies file contents through apply and undo. Browser checks cover accessible names, focus and status text. Actual speech output, physical touch and browser zoom controls need manual checks.

Theme history keeps up to 50 steps per branch in tab storage when available. It restores only against the matching saved document. Source undo covers the last verified batch in the running workspace. Studio retains the undo ID in the tab and requires the original private link to reconnect. Unapplied source drafts survive a disconnect while the editor stays mounted. Reloading discards them.
