---
title: Fail lint on missing references
---

Create the [sample workspace](/recipes/). Save this JSON as
`project/rules.json`. The configuration path is relative to the scanned
directory. Other rules keep their default warning severity.

```json
{"rules":{"missing-reference":"error"}}
```

```sh
cargo run --quiet --frozen --bin alloy-studio -- lint ./project --config rules.json
```

The sample defines both custom properties. In the button rule only, replace
`var(--semantic-text)` with `var(--missing)` and repeat the command.
Expect a confirmed missing reference and a nonzero exit. Restore the original
rule and rerun. Check incomplete results before relying on a clean report.
