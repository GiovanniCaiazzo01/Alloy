---
title: How a token reaches a button
---

A designer wants to change the brand color without hunting through every
button. Alloy keeps the value, its purpose and the places that use it distinct.

## Tokens and aliases

A token gives a design decision a name. A primitive such as `primary.500`
holds a value. A semantic token such as `background-brand-primary` describes
a purpose. Its value can be an alias, a reference to another token.
Changing the primitive updates every role that follows that reference.
In the [CLI quick start](/#compile-css-with-the-cli), the CSS variable for
`gap` still points to `base`, so changing the base at runtime also changes the gap.

## Dependencies and consumers

Graph arrows point from a dependency toward its consumer. Follow consumers
to estimate the impact of a change. Follow dependencies to explain a value.
An incomplete path means evidence is missing. A runtime class can escape
static analysis even when the browser renders it.

## Documents and source files

A Studio document stores editable theme data. Keep an Alloy JSON export for
another session. A local index describes files on disk. A document edit
does not rewrite those files. [Local Studio](/studio/#review-a-source-edit)
has a separate review step for writes.

## Engine

The compiler can preserve an alias in CSS or resolve it to a value for
inspection. The CLI runs native Rust. The [JavaScript interface](/api/#createengine)
loads the engine as WebAssembly for repeated requests without a server.
