# Incremental index

Measured on 2026-12-26 with a release build from Rust 1.85 on Linux. The
generated project has 600 copies of `src/Orbit.tsx` (about 10 MB) and 100
stylesheets. Other programs were running, so compare the ratios only.

| Step | Time |
| --- | --- |
| Clean graph | 4.9 s |
| Same query again with `--incremental` | 0.3 s |
| From saving one file to the next `--watch` line | 2.5 s |

For one 16 KB source file:

| Step | Time |
| --- | --- |
| Parse with Oxc | 0.9 ms |
| Write the syntax tree as JSON | 1.1 ms |
| Read that JSON into Alloy's tree | 4.9 ms |
| Copy the finished tree in memory | 1.1 ms |

## Decisions

- **No syntax trees on disk.** Reading a stored tree costs more than parsing the
  file, so a record per file saves almost nothing.
- **Trees stay in memory while watching.** Copying one is several times
  faster than building it.
- **One graph on disk.** An unchanged project then needs only hashing.
- **No SQLite.** It would help to look up or update parts of a large graph.
  Links depend on every file, so a change rebuilds the whole graph, and a query
  reads one small file. A database would add a C library, migrations and locks,
  while renaming a finished file already prevents partial records.

Reconsider this if links can be updated one file at a time, or if a query
only needs part of a graph too large to read at once.
