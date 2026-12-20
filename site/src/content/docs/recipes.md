---
title: Find consumers of a CSS variable
---

Use a fresh checkout after [setup](/#prepare-a-checkout). Run the following
once in a shell from the checkout root. The command stops if `project` exists.

```sh
mkdir project && printf '%s\n' ':root { --base-ink: #123456; --semantic-text: var(--base-ink); }' 'button { color: var(--semantic-text); }' > project/theme.css
cargo run --quiet --frozen --bin alloy-studio -- analyze ./project --graph
```

Search the output for `--base-ink` and `--semantic-text`. Follow the
[consumer direction](/concepts/#dependencies-and-consumers) from the primitive
to the semantic declaration. Check the button rule in `theme.css` to confirm
where that role paints text.

## Check a proposed change

[Preview a source edit](/studio/#review-a-source-edit), then repeat the graph
command after applying. For a repeatable policy check, [configure lint](/configuration/).
