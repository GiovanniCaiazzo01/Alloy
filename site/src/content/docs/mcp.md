---
title: Connect a local MCP client
---

Start with the [synthetic workspace](/recipes/). Use a trusted local Model
Context Protocol client. It can read project metadata, CSS values and paths.
Set its working directory to the checkout root and configure this stdio command.

```sh
cargo run --quiet --frozen --bin alloy-studio -- mcp ./project
```

Set the executable to `cargo` and supply each following word as a separate
argument, including `--`. Leave `ALLOY_MCP_VERIFY` unset. The server waits for
protocol messages on standard input. No provider key or listening port is needed.

1. After initialization, request `tools/list`. Inspect the schema for `tokens`.
2. Call `project_summary` with empty arguments, then `tokens`. Find
   `--base-ink` and copy its exact ID.
3. Call `impact` with that ID to inspect downstream [consumers](/concepts/#dependencies-and-consumers).
   Each call scans again. Restart pagination if files change.

Close the client session to stop the server. Optional fixture verification
requires explicit configuration. Write and browser execution permissions
are separate from ordinary read access.
