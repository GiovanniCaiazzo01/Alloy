# License audit and third-party notices

## Alloy's own license

Alloy is licensed under **MIT OR Apache-2.0**, at your option. See
[LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE). On 2026-12-26
the maintainer confirmed that they created the code, screenshots, video and
[favicon](public/favicon.svg), and approved both licenses
([#112](../../issues/112)).

The license does not cover the third-party material listed below, including
`skills/frontend-design`. That material keeps its own terms.

## Separately sourced material

| Material | Evidence and action before redistribution |
| --- | --- |
| [Frontend design skill](skills/frontend-design/SKILL.md) | Its metadata points to its own [Apache-2.0 terms](skills/frontend-design/LICENSE.txt). Keep them with the skill, preserve attribution and any applicable upstream notices, and mark modifications. |
| [Oxc parser](https://github.com/oxc-project/oxc/tree/main/napi/parser) | The CLI uses npm `oxc-parser` 0.155.0 (MIT) from Boshen and Oxc contributors. Retain the upstream copyright and MIT permission notice with redistributed copies and check the matching native binding notices. |
| Inter | [Studio CSS](src/studio-tokens.css) loads the Latin variable font from `@fontsource-variable/inter` (OFL-1.1). Include the font copyright and OFL text with redistributed copies. |
| Google Fonts | The [CSS exporter](crates/alloy-engine/src/dtcg/compiler.rs) emits a remote import. Studio previews use local fonts. Check each family's terms before bundling or redistributing it. |

## npm dependencies

The [lockfile](package-lock.json) records MIT for `@base-ui/react`, `@tabler/icons-react`, `react`, `react-dom`,
`react-colorful`, `tailwindcss` and `@tailwindcss/vite`, and ISC for
`lucide-react`. Preserve the applicable copyright and permission notices.

The installed `node_modules/lucide-react/LICENSE` also lists Feather-derived
icons under MIT with credit to Cole Bemis. Preserve that notice alongside
the ISC notice for Lucide Icons and Contributors when shipping those icons.
The Inter package credits The Inter Project Authors in
`node_modules/@fontsource-variable/inter/LICENSE`.

Across all 346 dependency records in the lockfile, including development
and optional platform packages, the declared licenses are MIT (278),
Apache-2.0 (19), MPL-2.0 (25), ISC (12), BSD-2-Clause (5), BSD-3-Clause (2),
0BSD (1), BlueOak-1.0.0 (2), CC-BY-4.0 (1) and OFL-1.1 (1).

Every web build collects the license texts of the packages it bundles, the
Inter font, Tailwind CSS and the Rust Standard Library. The site serves them
as [licenses.txt](https://giovannicaiazzo01.github.io/Alloy/licenses.txt) and
the standalone HTML file carries them in a comment. A bundled package without
a license file fails the build.

This inventory alone cannot serve as a release notice bundle. Compare the
actual shipped files with the locked versions and collect their upstream
license texts, copyright lines and NOTICE files. Check MPL source availability
for covered files from Lightning CSS or axe-core and attribution for
caniuse-lite data if shipped.

## Rust crates

The CLI links `oxc_allocator`, `oxc_ast`, `oxc_parser` and `oxc_span` 0.75.0
(MIT), from Boshen, VoidZero and Oxc contributors, and `regress` 0.10.4 (MIT or
Apache-2.0) from its authors. These are the last releases that support Rust 1.85. With their own dependencies, the
[Cargo lockfile](Cargo.lock) adds 61 crates under MIT, Apache-2.0, BSL-1.0, Unlicense, Zlib and
Unicode-3.0 terms, most of them dual-licensed. The engine and the browser
module do not use them.

The candidate builder writes the license text of every crate to
`licenses/rust.txt` and stops if one is missing. The Oxc crates are published
without a text, so it uses the one from the npm `oxc-parser` package.

## Private candidate runtimes

The native and npm candidates include the build host's Node.js (MIT and
bundled third-party terms), Oxc and its native binding (MIT), Playwright and its test and core packages
(Apache-2.0), axe-core (MPL-2.0) and on applicable Linux hosts GCC
libatomic (GPLv3 with GCC Runtime Library Exception). The `licenses` folder
holds the web build's texts, the Node.js license file and the Rust crate licenses. The Oxc
package keeps its notice. Third-party crates inside the Rust Standard Library
and the Oxc binding, and libatomic, still need their notices. The locked npm packages from Microsoft Playwright include
`LICENSE` and `NOTICE`, with `ThirdPartyNotices.txt` in playwright and
playwright-core. Retain these and Deque axe-core’s `LICENSE` and
`LICENSE-3RD-PARTY.txt`. Make the matching unmodified axe-core source
available under MPL-2.0 when distributing the minified script. Before any
redistribution, verify provenance and redistribution rights for each exact
runtime build, standard library extension, shared library and binding.
Collect their complete notices, licenses and any required source offers.
The private test packages do not establish or complete that clearance.

The private Arch recipe also declares host packages from Arch repositories.
These supply GNU glibc (principally LGPL-2.1-or-later), GNU GCC runtime
libraries in gcc-libs (including GPLv3 with GCC Runtime Library Exception)
and upstream zlib (Zlib license). The recipe relies on the system copies
of these packages. Review the exact component licenses, retain notices
and check source obligations for any libraries copied into the archive,
including the separately bundled libatomic described above.

## Documentation assets and tooling

The PNGs and WebM in `docs/media/` were captured locally in Playwright
Chromium from this checkout's portable Studio and built-in synthetic demo.
The video sequences four still captures. No customer data or external
photographs were used. Alloy's own license covers these captures.

The installed packages from `site/package-lock.json` declare MIT for
Astro 5.18.2 and Starlight 0.34.8, and Apache-2.0 for Sharp 0.33.5.
Verify resolved licenses, copyright notices and transitive dependencies
before distributing a site build. Retain applicable license and NOTICE files.
