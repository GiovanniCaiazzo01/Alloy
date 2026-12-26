# GH-14 compatibility notes for DTCG 2025.10

These findings describe the existing Alloy implementation. The local sources do not establish the six context axes or their precedence.

- The [engine](../crates/alloy-engine/src/lib.rs) uses `no_std` with `alloc`. Its [ordered JSON tree](../crates/alloy-engine/src/json.rs) retains scalar spelling and half-open UTF-8 byte ranges per source. Reuse those ranges for diagnostics and keep authored values available after resolution.
- The [Alloy document reader](../crates/alloy-engine/src/document.rs) checks `alloy/1` and distinguishes primitive, role, typography and breakpoint identities. A role, typography style and breakpoint can all be named `link` in the same [test fixture](../crates/alloy-engine/tests/document.rs). Preserve the full path of a DTCG token and keep its inherited type separate from its identity.
- The [studio reference parser](../src/utils/tokens.ts) joins scale segments with hyphens and requires an integer step. That would collapse distinct paths such as `a.b.500` and `a-b.500`. Resolve DTCG aliases against the selected context by path, including references inside composite values. Keep the existing primitive shorthand for Alloy imports.
- The [compatibility suite](../crates/alloy-engine/tests/compatibility.mjs) compares Rust round trips and partial merges with the studio model. Preserve this coverage for presets, custom steps, unknown fields and imported aliases when adding the resolver.

## Supported DTCG 2025.10 subset

Use `alloy_engine::Resolver::from_tokens(json)` for a Format group or
`Resolver::parse(json)` for a Resolver document with `"version":"2025.10"`.
Call `resolver.resolve(&[("brand", "sun"), ("mode", "dark")], "action")`
to obtain a type name in `token_type` and compact JSON in `json`. Pass
`&[]` for a standalone group or the default context. The original source
tree remains available via `export()`, including opaque `$extensions`,
authored aliases and unselected contexts. Whitespace may change.

### Precedence

1. Walk `resolutionOrder` in array order. Each entry references a set
   (`{"$ref":"#/sets/base"}`) or modifier (`{"$ref":"#/modifiers/brand"}`).
   Brand, density, mode, contrast, motion and platform are modifier names.
   The caller's argument order has no effect. An explicit choice wins over
   the modifier's `default`. Skip an omitted axis without a default.
   Duplicate choices, unknown axes and unknown selected contexts are errors.
2. Read each set's `sources` or the selected `contexts[choice]` as an array
   of inline token groups. Later sources and later layers replace whole
   tokens at equal paths. Other paths survive. Each declaration takes its
   own `$type`, then its closest enclosing group type within that source.
3. Follow references after combining the selected layers. An untyped
   whole-token alias takes its target's type. A conflicting declared or
   inherited type is an error. Use `{space.$root}` for an explicit group
   root. Composite properties and array elements can use aliases or local
   pointers such as `{"$ref":"#/edge/$value/width/value"}`.

The [integration tests](../crates/alloy-engine/tests/dtcg.rs) include two
brands sharing a palette. In dark mode the sun brand resolves to sRGB
`[0.5,0,0]` and the sea brand retains `[0,0,1]`.

### Coverage by construct

Stylesheet output adds its own limits, given in the last column. The
[integration tests](../crates/alloy-engine/tests/dtcg.rs) check the resolver
column in `every_2025_10_construct_resolves_or_names_what_is_unsupported`.

| Construct | Resolver | CSS and Tailwind v4 |
| --- | --- | --- |
| `color` | Resolves. Channel ranges and the color space name are not checked | sRGB, linear sRGB, Display P3, A98, ProPhoto, Rec. 2020, XYZ, Lab, LCH, OKLab and OKLCH. `hsl` and `hwb` fail with `unsupported color space`, and `none` channels with `expected finite number` |
| `dimension`, `number`, `fontFamily`, `border`, `shadow`, `gradient`, `typography` | Resolves | Supported |
| `fontWeight` | Resolves. Unknown names are not checked | Unknown names fail with `invalid font weight` |
| `strokeStyle` | Resolves both forms | Keywords only. The object form fails with `unsupported stroke style object` |
| `duration`, `cubicBezier`, `transition` | Resolves | Fails with `unsupported CSS type` |
| Custom `$type` | Fails with `unsupported type` | Same |
| Group `$type`, `$root` | Resolves | Supported |
| `$description`, `$deprecated`, `$extensions` | Kept by `export()` | Left out |
| Brace alias, `{"$ref":"#/path/$value"}` | Resolves | `var()` reference |
| Pointer into a value, `#/path/$value/width` | Resolves | Flattened with a warning, except typography properties |
| Group `$extends` or `$ref` | Fails with `unsupported field` | Same |
| Pointer to another file | Fails with `unsupported reference` | Same |
| Sets, modifiers, contexts, `default` | Resolves | Default context, with a warning |
| `$ref` as a source, to a file or another set | Fails with `unsupported source reference` | Same |
| Inline set or modifier in `resolutionOrder` | Fails with `unsupported inline entry` | Same |

### Inspect one context

The library request `{ op: 'inspect', source, context }` returns every token
of one context. A token that fails keeps its message and the range of the
declaration to fix (`at`), and the others keep their values. A cycle points
to the token that the loop returns to, and a missing reference to the
declaration that names it. An unsupported construct in a selected source fails
the whole request.

In Studio, choose **Import**, load a file and open **Inspect resolved tokens**.
Try [two brands with six axes](../examples/brands/tokens.json), which also
holds a cycle, a missing reference and a type conflict on purpose.

### Conformance gaps

- This is a progressive implementation. Only local references and inline
  group sources are supported. External files, group `$extends`, custom
  token types and other resolution order forms are unsupported. No fetching
  occurs. Selected groups are indexed on each lookup. Unselected sources
  and unrelated token values receive no semantic validation.
- Pointers require a token path followed by `/$value`. The target token
  resolves in full before property selection. Self-references between
  properties therefore count as cycles. A standalone property pointer
  needs a declared or inherited type. URI percent decoding is absent.
- Validation covers type compatibility, common composite fields and basic
  JSON shapes. Full schema checks, general color range validation, array
  flattening, metadata validation and cross-source group inheritance remain
  outside this subset. Unknown manifest metadata is preserved without
  interpretation.
- JSON nesting is limited by the engine parser. Each lookup allows 64
  combined value and reference levels and 4 MiB of cumulative authored
  value bytes visited, counting repeated targets.

## Opt-in Alloy calculations (GH-17)

Keep a standard fallback in `$value`. Only `export_resolved` reads the
token's `$extensions.alloy` fields. Standard `resolve` uses the fallback
and `export` retains all authored metadata. A custom category describes
purpose and leaves the DTCG type unchanged.

```json
{
  "$type": "dimension",
  "base": { "$value": { "value": 4, "unit": "px" } },
  "gap": {
    "$value": { "value": 6, "unit": "px" },
    "$extensions": {
      "alloy": {
        "category": "spacing",
        "expression": { "op": "multiply", "args": ["{base}", 3] }
      }
    }
  }
}
```

With this input, `resolver.export_resolved(&[], "gap", 800.0, "dtcg")`
returns `value.token_type` of `dimension` and `value.json` of
`{"value":12,"unit":"px"}`. Display the returned `warnings` to users.
They identify flattened expressions and omitted categories. Any format
other than `dtcg` returns the same DTCG value JSON with an explicit
unsupported-format warning. The sample viewport width is in pixels.

Expressions require a declared or inherited result type. Arguments are
literals or resolver references. Chain operations by referencing another
calculated token. They share the selected context, cycle detection and
expansion limits. The byte budget also counts visited Alloy metadata.
Invalid calculations fail even if a fallback exists. No scripts run.

- `add` and `subtract` take two numbers, dimensions or durations of the
  same type and unit. `multiply` and `divide` take one such value and a
  unitless number. Division by zero and nonfinite results fail.
- `clamp` takes two ascending dimensions with matching units followed by
  two increasing nonnegative viewport widths. The result interpolates
  linearly and stays at the nearest endpoint outside the interval.
  Use the dimension as a typography token's `fontSize`.
- `lighten` and `darken` blend three sRGB channels toward white or black
  by a fraction from zero to one. Channels and optional alpha must be
  in that range. The result keeps alpha and drops stale hex data.

Both resolution modes accept dimensions in `px` or `rem` and durations
in `ms` or `s`. A transition takes duration and delay values plus a
`cubicBezier` timing function. Its four finite coordinates follow
`[x1, y1, x2, y2]` with both x values in the inclusive range zero to one.
