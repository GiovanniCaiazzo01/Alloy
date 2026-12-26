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
import sysconfig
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


def bundle_python(runtime):
    lib = runtime / "lib"
    stdlib = Path(sysconfig.get_path("stdlib"))
    ignore = shutil.ignore_patterns(
        "__pycache__", "site-packages", "dist-packages", "test", "tests",
        "ensurepip", "idlelib", "tkinter", "turtledemo", "config-*", "*.pyc")
    if sys.platform == "win32":
        # Windows finds Lib and DLLs beside python.exe.
        base = Path(sys.base_prefix)
        shutil.copytree(stdlib, runtime / "Lib", ignore=ignore)
        shutil.copytree(base / "DLLs", runtime / "DLLs", ignore=shutil.ignore_patterns(
            "tcl*", "tk*", "_tkinter*", "_test*", "*.pdb", "*.ico"))
        for file in (base / "python.exe", *base.glob("*.dll")):
            shutil.copy2(file, runtime)
        return
    shutil.copytree(stdlib, lib / stdlib.name, ignore=ignore)
    shutil.copy2(sys.executable, runtime / "bin/python3")
    if sys.platform == "darwin":
        # Libraries outside the system must travel with the interpreter.
        for line in subprocess.check_output(["otool", "-L", sys.executable], text=True).splitlines()[1:]:
            library = line.split()[0]
            if library.startswith(("/usr/lib/", "/System/")):
                continue
            if not library.startswith("@executable_path/../lib/"):
                sys.exit(f"Use a standalone CPython for macOS candidates, not one linked to {library}")
            shutil.copy2(Path(sys.base_prefix) / "lib" / Path(library).name, lib)
        return
    # Use the actual resolved library on multiarch distributions.
    for line in subprocess.check_output(["ldd", sys.executable], text=True).splitlines():
        if line.strip().startswith("libpython"):
            shutil.copy2(line.split()[2], lib / line.split()[0])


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
    bundle_python(runtime)
    for library in node["atomic"]:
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
    copy_license("Python", licenses / "python.txt", Path(sysconfig.get_path("stdlib")) / "LICENSE.txt",
                 Path(sys.base_prefix) / "LICENSE.txt")
    for terms in PROJECT_TERMS:
        shutil.copy2(terms, stage)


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
        "cargo", "build", "--frozen", "--release", "--features", "studio",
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
