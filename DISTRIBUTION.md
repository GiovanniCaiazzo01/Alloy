# Distribution names

The npm package will be named `alloy-studio`, like the command it installs. Version 1.0 will not be published to crates.io. Nothing has been published yet: the [application manifest](package.json) is private and the [Cargo workspace](Cargo.toml) disables publication. The repository's own package keeps the local name `alloy`, which is taken on npm.

## Registry evidence

Looked up on **2026-12-26 UTC**.

| Registry | Name | Response |
| --- | --- | --- |
| npm | [`alloy-studio`](https://registry.npmjs.org/alloy-studio) | 404 Not Found |
| crates.io | [`alloy-studio`](https://crates.io/api/v1/crates/alloy-studio) | 404 Not Found |
| crates.io | [`alloy_studio`](https://crates.io/api/v1/crates/alloy_studio) | 404 Not Found |
| crates.io | [`alloy-engine`](https://crates.io/api/v1/crates/alloy-engine) | 404 Not Found |
| crates.io | [`alloy_engine`](https://crates.io/api/v1/crates/alloy_engine) | 404 Not Found |
| crates.io | [`alloy-cli`](https://crates.io/api/v1/crates/alloy-cli) | 404 Not Found |
| crates.io | [`alloy_cli`](https://crates.io/api/v1/crates/alloy_cli) | 404 Not Found |
| crates.io | [`alloy-wasm`](https://crates.io/api/v1/crates/alloy-wasm) | 404 Not Found |
| crates.io | [`alloy_wasm`](https://crates.io/api/v1/crates/alloy_wasm) | 404 Not Found |

No name is reserved, and a missing package does not guarantee that a registry will accept the name. The `@alloy` npm scope belongs to another organization. Many existing `alloy-*` crates belong to a blockchain ecosystem. No trademark search was made.

## Before publishing

1. Clear the bundled runtimes in the [license review](THIRD_PARTY_NOTICES.md).
2. Recheck `alloy-studio` on npm and record the date and result here. If the name is taken, stop and choose another before changing manifests.
3. Get the maintainer's approval for the release.

## Private candidates

Candidates cover Linux, macOS and Windows on the five targets below. Build
each one on its own platform. The builder writes to
`target/candidates/<target>/`. Keep all artifacts private. Do not tag, publish or redistribute this rehearsal.

| Host | Target directory | Candidate status |
| --- | --- | --- |
| Linux x86_64 | `linux-x64` | Native archive, offline npm, Homebrew and Arch PKGBUILD |
| Linux ARM64 | `linux-arm64` | Native archive, offline npm, Homebrew and Arch Linux ARM PKGBUILD |
| macOS Apple Silicon | `darwin-arm64` | Native archive, offline npm and Homebrew |
| macOS Intel | `darwin-x64` | Native archive, offline npm and Homebrew |
| Windows x64 | `win32-x64` | Native archive and offline npm |

Windows ARM64, WinGet and a Docker distribution image remain optional follow-ups.
Docker is used here only to install the recipes in isolation. Cargo builds from
source separately from the four candidate installation channels.

### Check every platform

The [Release candidates](.github/workflows/candidates.yml) workflow builds the two
Linux candidates on GitHub-hosted runners, installs them there and discards them.
macOS and Windows are no longer checked automatically. Their results below come from the last
run that included them, so check those candidates by hand before a release. The workflow
uploads and publishes nothing. Start it by hand, or open a pull request that
changes the CLI sources, the locked packages or the packaging scripts.

| Check, run on 2026-12-26 | Linux x64 | Linux ARM64 | macOS Apple Silicon | macOS Intel | Windows x64 |
| --- | --- | --- | --- | --- | --- |
| Both checksums | Passed | Passed | Passed | Passed | Passed |
| Archive, with no tools on PATH | Passed | Passed | Passed | Passed | Passed |
| npm install and `npx` from the staged tarball, offline | Passed | Passed | Passed | Passed | Passed |
| Cargo installation from source | Passed | Passed | Passed | Passed | Passed |
| Homebrew install, `--help`, `brew test` and removal | Passed | Passed | Passed | Passed | Not applicable |
| Arch install, `--help` and removal | Passed | Passed | Not applicable | Not applicable | Not applicable |

Each entry point runs `--help` and `--version`, opens a sample project, then
previews, applies and undoes a source edit in Chromium. `npx` checks only
`--version`. The Homebrew and Arch checks open and index the project without a
browser, so they skip the edit. The archive and npm checks cannot reach a Rust toolchain.
The runners were Ubuntu 26.04 x86_64, Ubuntu 24.04 ARM64,
macOS 15 Intel, the current GitHub macOS image for Apple Silicon and the current
Windows image.
Both Arch systems ran in containers on Ubuntu. Homebrew ran in the Ubuntu 24.04
container of Homebrew 7.0.22 on Linux and on the runner itself on macOS.
Homebrew warns that it no longer supports macOS Intel.

These combinations are untested: other system versions, musl Linux such as
Alpine, Homebrew on other Linux distributions or for a user who does not own the
installation, a desktop installation of Arch on
ARM64, and a recipe that downloads its archive, because no release exists.
Windows without the Visual C++ runtime, Gatekeeper, SmartScreen and antivirus prompts are
unverified. The binaries are unsigned, so expect a warning on a downloaded copy.

### What each installation needs

| Installation | Rust | Node.js |
| --- | --- | --- |
| Archive | No | Included |
| npm or `npx` | No | 24+ on PATH for the launcher |
| Cargo | 1.85+ to build | 24+ on PATH, or [CSS tokens only](docs/studio.md#open-a-project-without-nodejs) |

If Node.js is missing, the npm launcher does not start. A Cargo installation
opens Studio and indexes CSS tokens without Node.js. The full analysis needs
Node.js, this checkout and its `node_modules`.

### Clean install evidence for Linux x86_64

| Private channel | 1.0.0 install check |
| --- | --- |
| Native archive | The [rehearsal](#verify-studio-10) extracts the verified archive into a fresh directory and runs Studio without system tools on PATH. |
| Offline npm | The rehearsal installs the verified `alloy-studio` tarball in a fresh project and exercises the launcher. Use Node.js 24+ with npm. |
| Linux Homebrew | The operator installed the matching archive from a local tap on Debian 13 with glibc 2.41, Homebrew 4.6.20 and its signed offline formula index. `brew test` (including `styles`), editor startup and indexing as a non-owner, and uninstall passed. |
| Arch Linux | The operator built `alloy-studio-bin` 1.0.0-1 with `makepkg` on base-devel. Installation with `pacman`, indexing as a non-owner and uninstall passed. |

The operator used separate clean, offline microVMs for the package managers.
Those runs included a bundled Python, which candidates no longer contain.
On Ubuntu with glibc 2.35 the Homebrew install correctly failed its check.
The formula now checks the bundled Node.js instead. It has been rerun only
where the system is new enough, [as listed above](#check-every-platform).

### Redistribution rights

Alloy's own code is licensed under **MIT OR Apache-2.0**. The runtimes and dependencies
inside the candidates are not cleared for redistribution. Review
[third-party notices](THIRD_PARTY_NOTICES.md) and clear each component before
any distribution. Registry lookups and passing local tests grant no rights.

### Required macOS and Windows tools

Use the Rust, Node.js and npm versions below. The builder itself
needs Python 3.11+, which it does not include in the candidate. On Windows, use
the MSVC Rust toolchain and run `python scripts\candidate.py`.

### Required Linux checks

Use glibc Linux x86_64 with ldd. Use matching native Node and Rust.
The builder selects the locked Oxc binding for the host. Run
`python3 scripts/candidate.py --targets` to list the supported bindings.

Use Rust 1.85+ with rustfmt, Clippy and the wasm32-unknown-unknown target,
standalone Node 24+ (Node 24 for [CI parity](CONTRIBUTING.md#reproduce-studio-checks)),
npm with a populated cache for that platform, tar, shasum and Python 3.11+
for the builder. Use trusted clean toolchains because the builder includes the
Node.js runtime. Node.js must come with its license file, or the builder stops. Full checks require matching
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
cargo install --locked --path crates/alloy-cli --features studio --bin alloy-studio --root target/cargo-smoke &&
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

The archive includes Node, the parser and the editor. Neither
package needs Rust. On Linux match the builder’s glibc and system library versions.
The Linux Homebrew formula checks the bundled Node.js before linking Studio.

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
See [Cargo installation](docs/cli.md#private-release-candidates) for source builds.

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
entry. It also reads the headers of the launcher, Node.js and the parser, and
stops if any was built for another platform. It then writes a target-specific
`alloy-studio.rb` and, on Linux, `PKGBUILD` beside it. The Arch package
version follows the manifest, replacing any hyphen with an underscore. The download URL
retains the exact upstream version. Regenerate after every artifact change.

For a clean private install check, use a disposable matching system with
dependencies already installed and network access disabled.

- Homebrew requires a local tap. Copy the generated formula into the tap’s
  `Formula/alloy-studio.rb` and run
  `brew trust --formula local/private/alloy-studio`. Stage the verified archive at the path printed by
  `brew --cache --build-from-source local/private/alloy-studio` for a tap named
  `local/private`. With an offline copy of Homebrew’s signed formula index for removal, `HOMEBREW_NO_AUTO_UPDATE=1`, `HOMEBREW_NO_INSTALL_FROM_API=1` and
  `HOMEBREW_NO_ANALYTICS=1`, run
  `brew install --build-from-source local/private/alloy-studio` and
  `brew test local/private/alloy-studio`.
- On Arch, place only the generated PKGBUILD and verified native archive in
  an empty directory. Run `makepkg --cleanbuild --install` as a regular user
  with local package installation privileges.

Two scripts run these checks on the candidate built for the current machine.
They need Docker on Linux, with a Homebrew image and an Arch base-devel image
already pulled. The containers have no network.

```sh
bash scripts/test-homebrew.sh ghcr.io/homebrew/brew:latest &&
bash scripts/test-arch.sh archlinux:base-devel
```

Both regenerate the recipes, verify both checksums, install, run `--help`, index a
project, remove the package and check that nothing is left. The Arch script runs
Studio as a user who does not own the installation. The `archlinux` image covers x86_64 only. For ARM64 the
[Release candidates](.github/workflows/candidates.yml) workflow imports the
signed Arch Linux ARM system. On macOS the Homebrew script changes the machine
it runs on, so it starts only when `CI` is set.

For each install, confirm `alloy-studio --version` prints `alloy-studio 1.0.0`.
Run `alloy-studio --help` and `alloy-studio studio .` as a non-owner in
a disposable sample project. Confirm the editor opens and indexes it before
removing the installation.

### Uninstall

Stop Studio first. Keep your project files.

- Archive — delete only the extracted `alloy-studio-<version>-<target>` directory.
- npm — run `npm uninstall alloy-studio --offline --ignore-scripts` in the install project.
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
   each theme and branch using the [browser walkthrough](docs/studio.md#try-the-browser-demo).
   Keep these originals separate from any new exports.
2. [Install alongside the old version](#use-a-candidate). Check that
   `alloy-studio --version` prints `alloy-studio 1.0.0`. Open a project copy
   first. Indexing reads existing files without migrating them. Review
   [source edits and conflict handling](docs/studio.md#launch-local-studio)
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
validation. Follow [session recovery](docs/studio.md#editing-and-recovering-a-studio-session)
if saving pauses. Browser storage depends on the origin, including the port,
which can change on each launch. Same-tab theme undo depends on matching
session data. Source undo covers the last verified batch while the server
retains it. Neither replaces a backup. Rebuild local indexes after changing
versions. Treat versioned JSON reports independently of the app version
and check their schema version before consuming them.

### Compatibility within 1.x

The supported installation interface covers `alloy-studio --help`,
`--version` and [local launch](docs/studio.md#launch-local-studio). Keep these
invocations and the ability to import valid 1.0 Alloy JSON themes across
1.x updates. In version 1 [component reports](docs/cli.md#search-the-component-registry),
readers should tolerate additional fields. Removing required fields or
changing their meaning requires a new schema version. Document incompatible
changes and migration steps in the [changelog](CHANGELOG.md) before a major
upgrade. Browser storage keys, private server messages, human-readable
output and index files are internal details.
