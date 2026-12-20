# GH-63 offline token exchange and native definitions

## What the offline prototype establishes

The [adapter script](../scripts/exchange.mjs) reads a file or stdin, writes the artifact to stdout and reports losses on stderr. It uses no credentials or network calls. Its `restore` function decodes a snapshot and requires re-export to reproduce the input structure. This checks internal consistency only. A rename changes the dotted path used for identity, and there is no remote ID lookup.

The [two-theme example](../examples/exchange/themes.json) makes identity observable. The [exchange tests](../scripts/exchange.test.mjs) compare the restored trees and generated source, including the switch from `{brand.ink}` in light to `{brand-ink}` in dark. All four exports report dropping the description on `light.action`. Omitted alpha becomes 1 without a warning.

| Target | What the tests check |
| --- | --- |
| Figma Variables | One collection uses path IDs and per-mode alias IDs. The display name `brand/ink` differs from the ID `brand.ink`. Both px spacing values return as numbers, with one FLOAT warning for the path. |
| Penpot | Each theme selects its own flat set. Brace aliases and px units survive. Eight-bit color encoding rounds alpha 0.5 to 128/255 and reports the affected path in each theme. |
| Swift and Kotlin | Swift enum properties and Kotlin object getters retain sibling references in both themes. The encoded names `t_brand_dink` and `t_brand_hink` remain distinct. Both exports retain pixels and provide no reverse conversion. |

## Which representation should each target use?

For Figma Variables and Penpot exchange, keep the authored token tree alongside any resolved values. The [resolver](../crates/alloy-engine/src/dtcg.rs) exports the source tree, while `resolve(context, path)` returns a type and value for one selection. Two aliases can resolve to the same color and still need distinct targets on reimport. Compare paths, references, metadata and context choices on round trips, then resolve each tested choice to check its value.

For Swift and Kotlin definitions, start with a selected context and preserve the original path for diagnostics. Define identifier escaping and collision handling per language. The [compiler](../crates/alloy-engine/src/dtcg/compiler.rs) currently emits CSS, Tailwind or JSON. Its stylesheet naming collapses dots to hyphens, and its DTCG build selects the default context and evaluates expressions at 1280 px. Record any such choices explicitly in generated output or diagnostics. Keep units until a conversion policy is specified.

## Reusable local cases

| Source | Check to carry forward |
| --- | --- |
| [Resolver tests](../crates/alloy-engine/tests/dtcg.rs) | Preserve opaque extensions and alias chains. After exchange, resolve `action` in dark mode for both brands. Sun gives sRGB `[0.5,0,0]` and sea gives `[0,0,1]`. |
| [Composite fixture](../crates/alloy-cli/tests/fixtures/composites.json) | Distinguish omitted alpha from explicit zero. Check nested references, layered shadows, gradient stops, the Japanese font name and the typography alias. Report unsupported values by path. |
| [Build tests](../crates/alloy-cli/tests/build.rs) | Exercise fractional alpha, px and rem, zero opacity, property pointers and sampled expressions. Reuse `a.b` and `a-b` to test for collisions. Reject cycles and missing targets before writing output. |

## Evidence still needed

The [type checker](../crates/alloy-engine/src/dtcg.rs) rejects standalone `string` and `boolean` token types. A font name or an inset flag inside a composite does not exercise those types. Add explicit cases for any proposed mapping or rejection.

These fixtures establish Alloy behavior only. Verify each exchange direction against versioned Figma Variables and Penpot samples, including identity and mode or theme mappings. For Swift and Kotlin, extend the source comparisons to reserved words, leading digits and literal underscores, then compile the output against the chosen toolchains. External compatibility remains unverified.
