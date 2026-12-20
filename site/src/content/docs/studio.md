---
title: Trace and export a Studio edit
---

After [changing the demo color](/#edit-a-color-in-studio), open **Graph**.
Find **primary.500 → background-brand-primary**. This [alias](/concepts/#tokens-and-aliases)
explains why the Login button changed.

1. Return to **Studio**, open **Export** and choose **Alloy JSON**.
2. Select **Download**. Keep the file even if the browser remembers your edits.
3. Open the portable editor in a fresh browser profile. Choose **Import**
   and select the file. **Replace** overwrites the open document, so save
   anything you need first.
4. Choose **Apply import**. Check **HEX** for `#123456` and open **Export**
   to find `--color-primary-500: #123456` in the Tailwind output.

## Review a source edit

For a disposable local workspace, run the [recipe](/recipes/) first, then run

```sh
npm run build:studio
cargo run --frozen --features studio --bin alloy-studio -- studio ./project
```

Keep the printed loopback URL private. Open it and wait for indexing.
In **Edit source**, change `--base-ink` and choose **Preview changes**.
Check the file, selector and old value before **Apply reviewed changes**.
Use **Undo source changes** in the same session while the file still matches.
If another editor saved the file, reindex and review the draft again.
Stop the launcher with Ctrl+C.
