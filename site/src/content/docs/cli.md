---
title: Compile tokens for Tailwind
---

After [setup](/#prepare-a-checkout), compile the synthetic composite fixture.

```sh
cargo run --quiet --locked --bin alloy-studio -- build crates/alloy-cli/tests/fixtures/composites.json --format tailwind
```

Inspect the `@theme` output before adding it to a Tailwind v4 project.
The artifact goes to standard output and diagnostics go to standard error.
Check the exit status before replacing a working stylesheet. Errors end with
the UTF-8 byte range of the declaration to fix.

For Tailwind 3.3+, use `--format tailwind-v3` and load the module as a preset.
Omit `--format` for plain CSS. Use `--format json` to validate and compact
input while keeping [references](/concepts/#tokens-and-aliases).
For a project with existing CSS, [inspect the source graph](/recipes/) first.
