# Offline exchange prototype

Use Node 24.2+ from the repository root. The [public example](themes.json)
contains invented values and no account data. Each theme is a standalone
DTCG group accepted by Alloy's JSON builder. The wrapper belongs to this
experiment. See the [local source notes](../../docs/exchange-research.md).

```sh
node scripts/exchange.mjs figma examples/exchange/themes.json > variables.json
node scripts/exchange.mjs from-figma variables.json
node scripts/exchange.mjs penpot examples/exchange/themes.json > sets.json
node scripts/exchange.mjs from-penpot sets.json
node scripts/exchange.mjs swift examples/exchange/themes.json > Tokens.swift
node scripts/exchange.mjs kotlin examples/exchange/themes.json > Tokens.kt
```

Pass `-` instead of a file for stdin. Only the selected adapter runs.
There is no network mode, credential lookup, remote ID allocation or sync.
The two tool formats model local snapshots. Only snapshots matching this
prototype's shape and conventions can be read back. Live API and editor
compatibility are unverified. Keep the original file for future edits.

## What survives

Both light and dark must define the same paths and explicit leaf types.
Use nonempty groups with ASCII letters, digits, hyphens and underscores
in each key. Dots separate segments. A rename changes identity.
Whole-value aliases such as `{brand.ink}` must target the same type
within the current theme. Chains work even when targets sort after aliases.

| Adapter | Mapping and identity | Losses in the example |
| --- | --- | --- |
| Figma Variables | One Alloy collection with two modes. Each dotted path is a local variable ID and the display name uses slashes. Mode values are sRGB COLOR objects, FLOAT numbers or VARIABLE_ALIAS IDs. | Both spacing values return as numbers because FLOAT loses px. The report lists spacing once for the collection. |
| Penpot | One flat token set per theme, selected by name in `$themes`. Paths and brace aliases stay dotted. Legacy type/value pairs carry #rrggbbaa colors, numbers or px strings. | Each brand-ink alpha rounds from 0.5 to 128/255. Each affected theme and path gets a warning. |
| Swift | Tokens.Light and Tokens.Dark enums expose computed static properties. Values use RGBA and Pixels structs or Double. Aliases refer to sibling properties. | Export only. No value conversion beyond binary64 parsing. |
| Kotlin | Tokens.Light and Tokens.Dark objects expose getters. Values use RGBA and Pixels data classes or Double. Aliases refer to sibling properties. | Export only. No value conversion beyond binary64 parsing. |

Both languages prefix paths with `t_` and encode underscore as `_u`,
dot as `_d` and hyphen as `_h`. The two distinct names `brand.ink` and
`brand-ink` therefore survive as `t_brand_dink` and `t_brand_hink`.
The action getter points to the first in light and the second in dark.
Pixels stay in source units. Callers choose any conversion to points or dp.

All four exports drop extra leaf fields and report each one, including
`light.action`'s `$description`. Successful commands write the artifact to
stdout and one JSON report to stderr. Each loss gives adapter, path and
reason. Imports report an empty list because export losses already occurred.
Missing alpha becomes 1. JSON parsing assumes unique keys and finite
binary64 values. Formatting, signed zero and numeric spelling are not
preserved. Unsupported types, group metadata, invalid aliases and
inconsistent snapshots fail with a diagnostic and nonzero status.

Run `node --test scripts/exchange.test.mjs` with the workspace Rust toolchain.
It validates the original and restored groups with Alloy, compares both
round trips and checks the full generated source for both languages.
The source checks do not compile the definitions.
