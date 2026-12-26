"""Build the private native release candidates."""
import argparse
import hashlib
import json
import os
import platform
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from typing import NamedTuple

VERSION = json.loads((Path(__file__).resolve().parents[1] / "package.json").read_text())["version"]
BINARY = "alloy-studio"


class Target(NamedTuple):
    machine: str
    triple: str
    binding: str
    brew_system: str
    brew_arch: str


TARGETS = {
    "linux-x64": Target("x86_64", "x86_64-unknown-linux-gnu", "linux-x64-gnu", "linux", "x86_64"),
    "linux-arm64": Target("aarch64", "aarch64-unknown-linux-gnu", "linux-arm64-gnu", "linux", "arm64"),
    "darwin-x64": Target("x86_64", "x86_64-apple-darwin", "darwin-x64", "macos", "x86_64"),
    "darwin-arm64": Target("arm64", "aarch64-apple-darwin", "darwin-arm64", "macos", "arm64"),
    # Homebrew and Arch recipes do not apply to Windows.
    "win32-x64": Target("AMD64", "x86_64-pc-windows-msvc", "win32-x64-msvc", "", ""),
}
BINDINGS = {key: "@oxc-parser/binding-" + data.binding for key, data in TARGETS.items()}
PROJECT_TERMS = ["LICENSE-MIT", "LICENSE-APACHE", "THIRD_PARTY_NOTICES.md"]


def release_files(output):
    name = f"{BINARY}-{VERSION}-{output.name}"
    return name, output / (name + ".tar.gz"), output / (name + ".tgz")


def executable_name(target):
    return BINARY + (".exe" if target.startswith("win32") else "")


def run(*args, **env):
    subprocess.run(args, check=True, env={**os.environ, **env})


def copy_license(name, destination, *sources):
    source = next((path for path in sources if path.is_file()), None)
    if not source:
        sys.exit(f"Use a {name} distribution that includes its license file")
    shutil.copyfile(source, destination)


def bundle_runtime(stage, node, packages):
    runtime = stage / "runtime"
    windows = sys.platform == "win32"
    (runtime if windows else runtime / "bin").mkdir(parents=True)
    shutil.copy2(node["exe"], runtime / ("node.exe" if windows else "bin/node"))
    for library in node["atomic"]:
        (runtime / "lib").mkdir(exist_ok=True)
        shutil.copy2(library, runtime / "lib/libatomic.so.1")
    for script in Path("crates/alloy-cli/src").glob("*.mjs"):
        shutil.copy2(script, runtime)
    # Node cannot strip TypeScript inside an installed npm package.
    run("node", "--input-type=module", "-e", """
        import {readFileSync, writeFileSync} from 'node:fs'
        import {stripTypeScriptTypes} from 'node:module'
        for (const name of ['inspect','accessibility']) {
            const source = readFileSync('crates/alloy-cli/src/'+name+'.ts','utf8')
            const js = stripTypeScriptTypes(source)
            writeFileSync(process.argv[1]+'/'+name+'.mjs',
                js.replaceAll('./accessibility.ts','./accessibility.mjs'))
        }
    """, runtime)
    for package in packages:
        path = Path("node_modules") / package
        shutil.copytree(path, stage / path, ignore=shutil.ignore_patterns(
            "node_modules", "*.wasm", "*.d.ts", "*.d.mts"))
    licenses = stage / "licenses"
    licenses.mkdir()
    # The web build collects the texts for everything inside the executable.
    shutil.copy2("portable/licenses.txt", licenses / "studio.txt")
    home = Path(node["exe"]).resolve().parent
    copy_license("Node.js", licenses / "node.txt", home / "LICENSE", home.parent / "LICENSE")
    (licenses / "rust.txt").write_text(crate_licenses(), encoding="utf-8")
    for terms in PROJECT_TERMS:
        shutil.copy2(terms, stage)


def crate_licenses():
    """License texts of the crates compiled into the executable."""
    metadata = json.loads(subprocess.check_output(
        ["cargo", "metadata", "--locked", "--format-version", "1"], encoding="utf-8"))
    texts = []
    for crate in sorted(metadata["packages"], key=lambda crate: crate["name"]):
        if not crate["source"]:
            continue
        folder = Path(crate["manifest_path"]).parent
        found = sorted(path for path in folder.iterdir()
                       if path.is_file() and path.name.upper().startswith(("LICENSE", "UNLICENSE", "COPYING", "NOTICE")))
        if not found and crate["name"].startswith("oxc_"):
            # Oxc publishes its crates without the text that its npm package has.
            found = [Path("node_modules/oxc-parser/LICENSE")]
        if not found:
            sys.exit(f"{crate['name']} {crate['version']} has no license file")
        texts.append(f"{crate['name']} {crate['version']} ({crate['license']})\n\n"
                     + "\n\n".join(path.read_text(encoding="utf-8") for path in found))
    return f"\n\n{'-' * 72}\n\n".join(texts)


def pack_npm(stage, packages, target, package):
    system, arch = target.split("-")
    binary = executable_name(target)
    manifest = {
        "name": BINARY, "version": VERSION, "private": True, "license": "MIT OR Apache-2.0",
        "os": [system], "cpu": [arch], "engines": {"node": ">=24"},
        "bin": {BINARY: "launch.cjs"},
        "files": ["launch.cjs", binary, "runtime", "licenses", *PROJECT_TERMS],
        "dependencies": {key: json.loads((stage / "node_modules" / key / "package.json").read_text())["version"]
                         for key in packages},
        "bundleDependencies": packages,
    }
    (stage / "package.json").write_text(json.dumps(manifest, indent=2))
    shutil.copy2("scripts/launch.cjs", stage)
    npm = shutil.which("npm")
    result = subprocess.check_output([npm, "pack", "--offline", "--ignore-scripts", "--json",
                                      "--pack-destination", ".."], cwd=stage, text=True)
    (stage.parent / json.loads(result)[0]["filename"]).replace(package)


def installed_permissions(entry):
    # Package managers install as root. The build user's private umask must
    # not prevent ordinary users from reading or executing the bundled tools.
    if entry.isdir() or entry.isfile():
        entry.mode = 0o755 if entry.isdir() or entry.mode & 0o111 else 0o644
    return entry


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--targets", action="store_true", help="list supported targets and parser bindings")
    parser.add_argument("--recipes", type=Path, metavar="TARGET_DIR",
                        help="generate private recipes from verified release assets")
    args = parser.parse_args()
    if args.recipes:
        generate_recipes(args.recipes)
        return
    if args.targets:
        print(json.dumps(BINDINGS))
        return
    node = json.loads(subprocess.check_output(["node", "-p", """JSON.stringify({
      target: process.platform + '-' + process.arch, exe: process.execPath,
      atomic: process.report.getReport().sharedObjects.filter(p => p.endsWith('/libatomic.so.1'))
    })"""]))
    target = node["target"]
    if (target not in TARGETS or sys.platform != target.split("-")[0]
            or platform.machine() != TARGETS[target].machine):
        sys.exit("Private candidates require matching native host and Node.js (see --targets)")
    triple = TARGETS[target].triple
    if (subprocess.check_output(["rustc", "--print", "host-tuple"], text=True).strip() != triple
            or os.environ.get("CARGO_BUILD_TARGET", triple) != triple):
        sys.exit(f"Use native Rust for {triple}")
    packages = ["oxc-parser", BINDINGS[target],
                "@playwright/test", "playwright", "playwright-core", "axe-core"]
    output = Path("target/candidates") / target
    name, archive, package = release_files(output)
    stage = output / name
    run("node", "node_modules/vite/bin/vite.js", "build", "--outDir", "portable", SINGLE="1")
    build_env = {**os.environ, "ALLOY_BUNDLE": "1"}
    if target == "win32-x64":
        # A clean Windows may lack the Visual C++ runtime.
        build_env["RUSTFLAGS"] = "-C target-feature=+crt-static"
    artifacts = subprocess.check_output([
        "cargo", "build", "--locked", "--release", "--features", "studio",
        "--bin", BINARY, "--target-dir", "target/candidate-build", "--message-format=json",
    ], env=build_env, text=True)
    executable, = [item["executable"] for item in map(json.loads, artifacts.splitlines())
                   if item.get("executable")]
    subprocess.run([executable, "--help"], check=True, stdout=subprocess.DEVNULL)
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    shutil.copy2(executable, stage / executable_name(target))
    bundle_runtime(stage, node, packages)
    with tarfile.open(archive, "w:gz", compresslevel=3) as tar:
        tar.add(stage, arcname=name, filter=installed_permissions)
    pack_npm(stage, packages, target, package)
    (output / "SHA256SUMS").write_text("".join(
        f"{sha256(file)}  {file.name}\n" for file in (archive, package)), newline="\n")
    generate_recipes(output)


def sha256(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def native_platform(header):
    """Platform named by the header of an ELF, Mach-O or PE file."""
    if header.startswith(b"\x7fELF"):
        machine = int.from_bytes(header[18:20], "little")
        return {62: "linux-x64", 183: "linux-arm64"}.get(machine)
    if header.startswith(b"\xcf\xfa\xed\xfe"):
        machine = int.from_bytes(header[4:8], "little")
        return {0x01000007: "darwin-x64", 0x0100000C: "darwin-arm64"}.get(machine)
    if header.startswith(b"MZ"):
        start = int.from_bytes(header[60:64], "little")
        machine = int.from_bytes(header[start + 4:start + 6], "little")
        return {0x8664: "win32-x64"}.get(machine)
    return None


def check_architecture(file, root, target):
    """A checksum proves which bytes were staged, not which platform they run on."""
    binding = TARGETS[target].binding
    expected = {f"{root}/{path}" for path in (
        executable_name(target),
        "runtime/node.exe" if target.startswith("win32") else "runtime/bin/node",
        f"node_modules/{BINDINGS[target]}/parser.{binding}.node")}
    with tarfile.open(file) as tar:
        for entry in tar:
            if entry.name not in expected or not entry.isfile():
                continue
            found = native_platform(tar.extractfile(entry).read(4096))
            if found != target:
                sys.exit(f"{entry.name} in {file.name} is built for {found or 'an unknown platform'}, not {target}")
            expected.remove(entry.name)
    if expected:
        sys.exit(f"{file.name} is missing {', '.join(sorted(expected))}")


def generate_recipes(output):
    target = output.name
    if target not in TARGETS:
        sys.exit("Expected a candidate directory named for a supported target")
    name, archive, package = release_files(output)
    sums = (output / "SHA256SUMS").read_text().splitlines()
    verified = {}
    for file in (archive, package):
        hashes = [line[:64] for line in sums
                  if line[64:66] in ("  ", " *") and line[66:] == file.name]
        if len(hashes) != 1:
            sys.exit(f"Missing or duplicate checksum for {file.name}")
        if sha256(file) != hashes[0]:
            sys.exit(f"Release checksum mismatch for {file.name}")
        verified[file] = hashes[0]
    check_architecture(archive, name, target)
    check_architecture(package, "package", target)
    host = TARGETS[target]
    if not host.brew_system:
        return
    homepage = "https://github.com/giovannicaiazzo01/Alloy"
    data = dict(homepage=homepage, version=VERSION, digest=verified[archive],
                url=f"{homepage}/releases/download/v{VERSION}/{archive.name}",
                system=host.brew_system, arch=host.brew_arch)
    recipes = ["alloy-studio.rb"]
    if data["system"] == "linux":
        recipes.append("PKGBUILD")
        data.update(pkgver=VERSION.replace("-", "_"), machine=host.machine, name=name)
    for recipe in recipes:
        template = Path(__file__).with_name(recipe + ".in")
        (output / recipe).write_text(template.read_text().format(**data))


if __name__ == "__main__":
    main()
