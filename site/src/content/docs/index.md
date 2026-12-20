---
title: Quick start
description: Change a color in Alloy Studio or compile your first token file locally.
---

Choose Studio to see a change on a button, the CLI to produce CSS, or the
[JavaScript API](/api/#createengine) to compile in your own process.

## Prepare a checkout

Use a clean Alloy checkout with Node.js 24+, npm, Rust 1.85+ with
`wasm32-unknown-unknown`, and populated npm and Cargo caches. Run the
examples from the checkout root. Repository analysis also needs Python 3.11+.

```sh
npm ci --offline --ignore-scripts
```

## Edit a color in Studio

```sh
npm run portable
```

Open `portable/index.html` in a browser with WebAssembly. Choose **My project**
then **Explore demo**. Enter `#123456` in **HEX** for **primary.500** and
press Enter. The Login button turns dark blue. [Trace and export the change](/studio/).

## Compile CSS with the CLI

```sh
printf '%s\n' '{"base":{"$type":"number","$value":2},"gap":{"$value":"{base}"}}' | cargo run --quiet --frozen --bin alloy-studio -- build -
```

Look for `--number-gap: var(--number-base);` in the output.
Learn [why the link survives compilation](/concepts/) or
[compile a file for Tailwind](/cli/).

## Connect a local client

For source analysis, follow the [read-only MCP setup](/mcp/).
The browser demo works without a client or account.
