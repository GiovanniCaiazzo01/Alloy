---
title: JavaScript API
description: Compile tokens in Node using Alloy’s local WebAssembly engine.
---

## createEngine

After [setup](/#prepare-a-checkout), run `npm run build:library`. From the
checkout root, run this example with `node --input-type=module` on standard input.

```js
import { readFile } from 'node:fs/promises'
import { createEngine } from './target/library/index.js'

const bytes = await readFile('target/wasm32-unknown-unknown/release/alloy_wasm.wasm')
const run = await createEngine(bytes)
const source = '{"base":{"$type":"number","$value":2},"gap":{"$value":"{base}"}}'
const result = run({ op: 'compile', source, format: 'css' })
if (!result.ok) throw new Error(result.message)
console.log(result.content)
```

Expect `--number-gap: var(--number-base);`. Pass a WebAssembly
`BufferSource` to `createEngine`. Instantiation returns a promise for an
[Engine](#engine) and can reject on invalid bytes. See [how the engine runs](/concepts/#engine).

## Engine

Reuse this synchronous function for repeated [requests](#request).
It returns a [Result](#result) without file access. Pass document text
directly, including any [aliases](/concepts/#tokens-and-aliases).

## Request

Every operation accepts a `source` string. Select an operation with `op`.

| Operation | Additional fields | Purpose |
| --- | --- | --- |
| `compile` | `format` of `css`, `tailwind`, `tailwind-v3` or `json` | Generate an artifact |
| `import` | None | Validate and compact a document |
| `resolve` | `path`, optional `context` and `viewportPx` | Follow a [reference](/concepts/#tokens-and-aliases) |
| `inspect` | Optional `context` and `viewportPx` | List every token of one context with its value or problem |
| `merge` | `patch` string | Update a portable document |
| `palette` | Numeric `hue` and `chroma`, optional `anchor`, `light`, `dark` and `lock` | Generate eleven shades from a JSON-encoded color |
| `contrast` | `sizePx`, `weight`, `level` and `locks` string | Check text contrast |

## Result

Check `ok` first. Success includes string `content`, an array of
`warnings` and optionally `tokenType`. Failure includes `message`,
a [Span](#span) and a nullable `previous` span for the earlier location.
A failed [compilation](/concepts/#engine) has no content to save.

## Span

`source` identifies the input (0 for the original [document](/concepts/#documents-and-source-files),
1 for a merge patch). `start` and `end` delimit a half-open UTF-8 byte range.
Convert offsets before slicing JavaScript text containing non-ASCII characters.
