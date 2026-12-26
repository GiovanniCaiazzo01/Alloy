---
title: Quick start
description: Change a color in Alloy Studio or compile your first token file locally.
---

Choose Studio to see a change on a button, the CLI to produce CSS, or the
[JavaScript API](/api/#createengine) to compile in your own process.

## Prepare a checkout

Alloy has no public package yet, so these guides work from a checkout.
Install Node.js 24+, npm and Rust 1.85+. Repository analysis also needs
Python 3.11+. Run the examples from the checkout root.

```sh
rustup target add wasm32-unknown-unknown
npm ci
```

`npm ci` downloads the locked packages. With a populated npm cache, use
`npm ci --offline --ignore-scripts` to stay offline. If someone gave you a
private build, follow `DISTRIBUTION.md` in the checkout instead.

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
