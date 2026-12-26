# Distribution names

The public lookups below showed no existing package at any of the seven endpoints. The one known naming conflict is local. The proposed npm name `@alloy/studio` differs from the private package `alloy` at `1.0.0` in the [application manifest](package.json) and [lockfile](package-lock.json). The [README](README.md) makes no npm release claim.

The [Cargo workspace](Cargo.toml) disables publication. The snapshot predates the current manifest review.

## Registry evidence

The local snapshot `~/.ngraph-kit/registries.json` records these responses on **2026-12-20 UTC**. The links identify the exact registry endpoints in the snapshot. No live queries were made during this review.

| Registry | Candidate | Checked (UTC) | Response |
| --- | --- | --- | --- |
| crates.io | [`alloy-studio`](https://crates.io/api/v1/crates/alloy-studio) | 12:36:45 | 404 Not Found |
| crates.io | [`alloy_studio`](https://crates.io/api/v1/crates/alloy_studio) | 12:36:46 | 404 Not Found |
| crates.io | [`alloy-engine`](https://crates.io/api/v1/crates/alloy-engine) | 12:36:46 | 404 Not Found |
| crates.io | [`alloy_engine`](https://crates.io/api/v1/crates/alloy_engine) | 12:36:47 | 404 Not Found |
| crates.io | [`alloy-cli`](https://crates.io/api/v1/crates/alloy-cli) | 12:36:47 | 404 Not Found |
| crates.io | [`alloy_cli`](https://crates.io/api/v1/crates/alloy_cli) | 12:36:47 | 404 Not Found |
| npm | [`@alloy/studio`](https://registry.npmjs.org/@alloy%2Fstudio) | 12:36:48 | 404 Not Found |

Availability, ownership and publishing rights remain unconfirmed for all seven names. These results cover no other `alloy-*` crates. The snapshot contains no npm lookup for unscoped `alloy-studio`.

## Before publishing

Keep the package private until the checks below and the [license review](THIRD_PARTY_NOTICES.md) are complete.

1. Finalize the crate list and recheck each exact name on crates.io, including hyphen and underscore variants.
2. Recheck `@alloy/studio` on npm and independently confirm the team's permission to publish under `@alloy`.
3. Record the registry, exact name, date, result and owner evidence here. For any third-party claim or ambiguous match, hold publication and document a cleared replacement before changing manifests or badges.

## Private candidates

Candidates cover Linux x86_64, macOS Apple Silicon and Windows x64. Build
each one on its own platform. The builder writes to
`target/candidates/<target>/`. Keep all artifacts private. Do not tag, publish or redistribute this rehearsal.

| Host | Target directory | Candidate status |
| --- | --- | --- |
| Linux x86_64 | `linux-x64` | Native archive, offline npm, Linux Homebrew and Arch PKGBUILD |
| Linux ARM64 | `linux-arm64` | Definition and recipe tests only. Native qualification pending |
| macOS Apple Silicon | `darwin-arm64` | Native archive and offline npm. Homebrew formula generated, installation unverified |
| Windows x64 | `win32-x64` | Native archive and offline npm |
| macOS Intel | `darwin-x64` | Definition and recipe tests only. Unverified |

Windows ARM64, WinGet and a Docker distribution image remain optional follow-ups.
Docker is used here only for the isolated Arch test. Cargo builds from
source separately from the four candidate installation channels.

### Check every platform

The [Release candidates](.github/workflows/candidates.yml) workflow builds each
candidate on a GitHub-hosted runner, installs it there and discards it. It
uploads and publishes nothing. Start it by hand, or open a pull request that
changes the CLI sources, the locked packages or the packaging scripts.

| Check, run on 2026-12-26 | Linux x64 | macOS Apple Silicon | Windows x64 |
| --- | --- | --- | --- |
| Both checksums | Passed | Passed | Passed |
| Archive, with no tools on PATH | Passed | Passed | Passed |
| npm install and `npx` from the staged tarball, offline | Passed | Passed | Passed |
| Cargo installation from source | Passed | Passed | Passed |

Each entry point runs `--help` and `--version`, opens a sample project, then
previews, applies and undoes a source edit in Chromium. `npx` checks only
`--version`. The archive and npm checks cannot reach a Rust toolchain.
Older system versions, Windows without the Visual C++ runtime, Gatekeeper, SmartScreen and antivirus prompts are
unverified. The binaries are unsigned, so expect a warning on a downloaded copy.

### What each installation needs

| Installation | Rust | Node.js | Python |
| --- | --- | --- | --- |
| Archive | No | Included | Included |
| npm or `npx` | No | 24+ on PATH for the launcher | Included |
| Cargo | 1.85+ to build | 24+ on PATH, or [CSS tokens only](README.md#open-a-project-without-nodejs) | 3.11+ on PATH |

If Node.js is missing, the npm launcher does not start. A Cargo installation
opens Studio without Node.js or Python, but it needs Python to index a
project. It also needs this checkout and its `node_modules` to stay in place.

### Clean install evidence for Linux x86_64

| Private channel | 1.0.0 install check |
| --- | --- |
| Native archive | The [rehearsal](#verify-studio-10) extracts the verified archive into a fresh directory and runs Studio without system tools on PATH. |
| Offline npm | The rehearsal installs the verified `@alloy/studio` tarball in a fresh project and exercises the launcher. Use Node.js 24+ with npm. |
| Linux Homebrew | The operator installed the matching archive from a local tap on Debian 13 with glibc 2.41, Homebrew 4.6.20 and its signed offline formula index. `brew test` (including `styles`), editor startup and indexing as a non-owner, and uninstall passed. |
| Arch Linux | The operator built `alloy-studio-bin` 1.0.0-1 with `makepkg` on base-devel. Installation with `pacman`, indexing as a non-owner and uninstall passed. |

The operator used separate clean, offline microVMs for the package managers.
On Ubuntu with glibc 2.35 the Homebrew install correctly failed the bundled
Python check. Use a matching glibc system. A successful launcher help
command alone does not establish interpreter compatibility.

### Redistribution rights

Redistribution rights remain unconfirmed for Alloy and the bundled runtimes
and dependencies. Review [third-party notices](THIRD_PARTY_NOTICES.md) and
obtain clearance for each component before any distribution. Registry
lookups and passing local tests grant no rights.

### Required macOS and Windows tools

Use the Rust, Node.js and npm versions below. On macOS, use a standalone
CPython, such as one installed by `uv python install 3.13`. The builder refuses
a Homebrew or framework interpreter, because it would not run elsewhere. On
Windows, use the python.org build, the MSVC Rust toolchain and run
`python scripts\candidate.py`.

### Required Linux checks

Use glibc Linux x86_64 with ldd. Use matching native Node, Python and Rust.
The builder selects the locked Oxc binding for the host. Run
`python3 scripts/candidate.py --targets` to list the supported bindings.

Use Rust 1.85+ with rustfmt, Clippy and the wasm32-unknown-unknown target,
standalone Node 24+ (Node 24 for [CI parity](CONTRIBUTING.md#reproduce-studio-checks)),
npm with a populated cache for that platform, tar, shasum and CPython 3.11+
outside a virtual environment. Use trusted clean toolchains because the
builder includes their runtime files. Node.js and Python must come with their
license files, or the builder stops. Full checks require matching
[Chromium](#optional-chromium-setup) already installed. From the repository
root, run all steps and stop on the first failure.

```sh
export npm_config_offline=true &&
npm ci --offline --ignore-scripts --no-audit --no-fund &&
node scripts/check-distribution.mjs &&
./node_modules/.bin/playwright install --dry-run chromium &&
python3 scripts/candidate.py &&
target=$(node -p "process.platform + '-' + process.arch") &&
(cd "target/candidates/$target" && shasum -a 256 -c SHA256SUMS) &&
python3 scripts/candidate.py --recipes "target/candidates/$target" &&
node --test scripts/test-candidate.mjs &&
npm run portable &&
cargo install --frozen --path crates/alloy-cli --features studio --bin alloy-studio --root target/cargo-smoke &&
target/cargo-smoke/bin/alloy-studio --help &&
node --test crates/alloy-cli/tests/studio.test.mjs &&
npm run check:full
```

The output directory contains a native `.tar.gz`, a private platform-specific npm
`.tgz` and `SHA256SUMS`. The test verifies both hashes, extracts the archive,
checks npm pack in dry-run mode, installs offline and exercises help, the
embedded editor and indexing from both packages. Keep generated files local.
The builder creates no tags and publishes nothing.

### Use a candidate

Copy both archives and a trusted `SHA256SUMS` into a clean directory,
separate from the builder’s staging tree. Run these commands there.
Stop on any checksum mismatch. Keep the extracted directory intact.
Use the Linux x86_64 filenames below. Select exactly one checksum per local asset, even when
the release manifest also lists other platforms. Check the digest and
separator first because `shasum` skips comments even with `--strict`.
Both filenames should report `OK` before extraction.

```sh
base=alloy-studio-1.0.0-linux-x64 &&
awk -v base="$base" '
  { file = substr($0,67) }
  file == base ".tar.gz" || file == base ".tgz" {
    if (substr($0,1,64) !~ /^[[:xdigit:]]+$/ || substr($0,65,2) !~ /^ [ *]$/) exit 1
    print
    count[file]++
  }
  END { if (count[base ".tar.gz"] != 1 || count[base ".tgz"] != 1) exit 1 }
' SHA256SUMS > selected.sha256 &&
shasum -a 256 --strict -c selected.sha256 &&
tar -xzf alloy-studio-1.0.0-linux-x64.tar.gz &&
./alloy-studio-1.0.0-linux-x64/alloy-studio --help &&
./alloy-studio-1.0.0-linux-x64/alloy-studio studio /path/to/project
```

On macOS, use the `darwin-arm64` filenames. On Windows, use the `win32-x64`
filenames in PowerShell and compare each hash with its line in `SHA256SUMS`:

```powershell
Get-FileHash alloy-studio-1.0.0-win32-x64.tar.gz -Algorithm SHA256
tar -xzf alloy-studio-1.0.0-win32-x64.tar.gz
.\alloy-studio-1.0.0-win32-x64\alloy-studio.exe studio C:\path\to\project
```

The archive includes Node, Python, the parser and the editor. Neither
package needs Rust. On Linux match the builder’s glibc and system library versions.
The tested Python library alone requires glibc 2.38 or newer. The Linux Homebrew formula checks the bundled interpreter before linking Studio.

To run the verified Linux binary in a dedicated window, use the optional
launcher from the source checkout. It needs Python 3, PyGObject, GTK 3 and
WebKitGTK 4.1 with their introspection data. From the repository root,
choose a copy of a project you trust. Studio can edit files in that folder.

```sh
python3 scripts/studio-desktop.py --binary /path/to/alloy-studio-1.0.0-linux-x64/alloy-studio /path/to/project
```

The launcher opens the local editor and stops its server when the window closes.

For the npm launcher, use Node 24+ and npm in a separate project directory
with a package.json and a copy of the verified npm tarball.

```sh
npm install --offline --ignore-scripts --no-save ./alloy-studio-1.0.0-linux-x64.tgz &&
./node_modules/.bin/alloy-studio --help &&
./node_modules/.bin/alloy-studio studio /path/to/project
```

To try the tarball without a project, run
`npx --yes --offline --package=./alloy-studio-1.0.0-linux-x64.tgz -- alloy-studio --help`.

Open the printed private loopback URL in an existing browser.
See [Cargo installation](README.md#private-release-candidates) for source builds.

### Private package recipes

The GitHub Releases convention uses `giovannicaiazzo01/Alloy` and tag
`v1.0.0`. No remote release exists for this rehearsal. Both recipes
use the native archive name and SHA-256 from the same verified candidate
set. The npm tarball has its own entry in `SHA256SUMS`. Keep both archives
with that manifest. Rebuilding can change their hashes.

To check an existing candidate, place copies of both archives and their
trusted `SHA256SUMS` in an empty `target/candidates/linux-x64/` directory.
Skip the build and rehearsal commands for this checkout. Regenerate only
the recipes with `python3 scripts/candidate.py --recipes target/candidates/linux-x64`.
The generator verifies each archive against its unique checksum
entry and writes a target-specific
`alloy-studio.rb` and, on Linux, `PKGBUILD` beside it. The Arch package
version follows the manifest, replacing any hyphen with an underscore. The download URL
retains the exact upstream version. Regenerate after every artifact change.

For a clean private install check, use a disposable matching system with
dependencies already installed and network access disabled.

- Homebrew requires a local tap. Copy the generated formula into the tap’s
  `Formula/alloy-studio.rb`. Stage the verified archive at the path printed by
  `brew --cache --build-from-source local/private/alloy-studio` for a tap named
  `local/private`. With an offline copy of Homebrew’s signed formula index for removal, `HOMEBREW_NO_AUTO_UPDATE=1`, `HOMEBREW_NO_INSTALL_FROM_API=1` and
  `HOMEBREW_NO_ANALYTICS=1`, run
  `brew install --build-from-source local/private/alloy-studio` and
  `brew test local/private/alloy-studio`.
- On Arch, place only the generated PKGBUILD and verified native archive in
  an empty directory. Run `makepkg --cleanbuild --install` as a regular user
  with local package installation privileges.

Use that same candidate directory for the Arch check in a disposable Linux x86_64
Docker environment with the pinned offline image from the test kit.

```sh
docker load -i ~/.ngraph-kit/arch-base-devel.tar.gz &&
bash scripts/test-arch.sh
```

The check regenerates the recipes, verifies both checksums and runs
`makepkg`, installation, non-owner Studio indexing and removal in an
offline container.

For each install, confirm `alloy-studio --version` prints `alloy-studio 1.0.0`.
Run `alloy-studio --help` and `alloy-studio studio .` as a non-owner in
a disposable sample project. Confirm the editor opens and indexes it before
removing the installation.

### Uninstall

Stop Studio first. Keep your project files.

- Archive — delete only the extracted `alloy-studio-<version>-<target>` directory.
- npm — run `npm uninstall @alloy/studio --offline --ignore-scripts` in the install project.
- Cargo — run `cargo uninstall alloy-cli --bin alloy-studio` with the same `--root` if specified.
- Homebrew — run `brew uninstall alloy-studio`.
- Arch — run `sudo pacman -R alloy-studio-bin`.

### Optional Chromium setup

Neither package installs a browser. Only browser automation needs the
Chromium build matching this checkout’s locked Playwright version.
After installing the root dependencies, run
`./node_modules/.bin/playwright install --dry-run chromium` to see the
expected browser versions and locations without downloading anything.
For offline tests, use a matching preinstalled browser cache. If it is
outside the default location, set `PLAYWRIGHT_BROWSERS_PATH` to that directory.
On a machine authorized for downloads, the separate opt-in command
`./node_modules/.bin/playwright install chromium` downloads the browser.

## Verify Studio 1.0

To rehearse a new build, use a fresh, untagged checkout with the
[Linux prerequisites](#required-linux-checks). Run from the repository root.
This workflow replaces both archives and their manifest. To verify existing
bytes, follow [Use a candidate](#use-a-candidate) and
[Private package recipes](#private-package-recipes) instead.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund &&
node scripts/verify-release.mjs v1.0.0 --rehearse
```

Rehearsal checks the proposed tag name against the package version without
creating a tag. An existing tag pointing elsewhere still fails. Without
`--rehearse`, the check requires a clean checkout with the matching tag
at HEAD. The workflow builds
both packages locally and never uploads them. It checks the version of each
installed launcher and runs the following exercise in Chromium after each
install.

1. Copy the [sample stylesheet](examples/studio/theme.css) into a disposable
   directory. Launch Studio on that directory and open the printed URL.
2. Press Ctrl+K, enter `--ink` and press Enter. Follow the alias to `--label`.
3. Choose **Edit source**, change `--ink` to `red` and select **Preview changes**.
   Confirm that the file still contains `blue`.
4. Choose **Apply reviewed changes**, check for `red` on disk, then choose
   **Undo source changes**. The file should match the original byte for byte.

## Upgrade and rollback

1. Keep the previous verified installation. Back up the entire project,
   including untracked files and configuration. Export **Alloy JSON** for
   each theme and branch using the [browser walkthrough](README.md#try-the-browser-demo).
   Keep these originals separate from any new exports.
2. [Install alongside the old version](#use-a-candidate). Check that
   `alloy-studio --version` prints `alloy-studio 1.0.0`. Open a project copy
   first. Indexing reads existing files without migrating them. Review
   [source edits and conflict handling](README.md#launch-local-studio)
   before writing to the original.
3. Import each theme into a fresh branch and compare aliases and rendered
   values. Alloy JSON carries a theme. It omits project files, branch
   history and undo state. CSS and flattened token exports can lose
   references. Keep the original JSON for recovery.
4. To roll back, stop Studio, preserve any newer work separately, restart
   the previous installation and restore the pre-upgrade project and theme
   backups. Compare changes before restoring individual files. Older versions
   may reject newer fields or formats.

Studio 1.0 reads saved sessions whose theme and comparison both pass
validation. Follow [session recovery](README.md#editing-and-recovering-a-studio-session)
if saving pauses. Browser storage depends on the origin, including the port,
which can change on each launch. Same-tab theme undo depends on matching
session data. Source undo covers the last verified batch while the server
retains it. Neither replaces a backup. Rebuild local indexes after changing
versions. Treat versioned JSON reports independently of the app version
and check their schema version before consuming them.

### Compatibility within 1.x

The supported installation interface covers `alloy-studio --help`,
`--version` and [local launch](README.md#launch-local-studio). Keep these
invocations and the ability to import valid 1.0 Alloy JSON themes across
1.x updates. In version 1 [component reports](README.md#search-the-component-registry),
readers should tolerate additional fields. Removing required fields or
changing their meaning requires a new schema version. Document incompatible
changes and migration steps in the [changelog](CHANGELOG.md) before a major
upgrade. Browser storage keys, private server messages, human-readable
output and index files are internal details.
