"""Build the private native release candidates."""
import argparse
import hashlib
import json
import os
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
}
BINDINGS = {key: "@oxc-parser/binding-" + data.binding for key, data in TARGETS.items()}


def release_files(output):
    name = f"{BINARY}-{VERSION}-{output.name}"
    return name, output / (name + ".tar.gz"), output / (name + ".tgz")


def run(*args, **env):
    subprocess.run(args, check=True, env={**os.environ, **env})


def bundle_python(runtime):
    lib = runtime / "lib"
    stdlib = Path(sysconfig.get_path("stdlib"))
    destination = lib / stdlib.name
    shutil.copytree(stdlib, destination, ignore=shutil.ignore_patterns(
        "__pycache__", "site-packages", "dist-packages", "test", "tests",
        "ensurepip", "idlelib", "tkinter", "turtledemo", "config-*", "*.pyc"))
    shutil.copy2(sys.executable, runtime / "bin/python3")
    if sys.platform == "darwin":
        # Require a standalone static CPython, without a system framework.
        if sysconfig.get_config_var("PYTHONFRAMEWORK") or sysconfig.get_config_var("Py_ENABLE_SHARED"):
            sys.exit("Use a standalone static CPython for macOS candidates")
        return
    # Use the actual resolved library on multiarch distributions.
    for line in subprocess.check_output(["ldd", sys.executable], text=True).splitlines():
        if line.strip().startswith("libpython"):
            shutil.copy2(line.split()[2], lib / line.split()[0])


def bundle_runtime(stage, node, packages):
    runtime = stage / "runtime"
    (runtime / "bin").mkdir(parents=True)
    shutil.copy2(node["exe"], runtime / "bin/node")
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
    for package in json.loads(Path("package.json").read_text())["dependencies"]:
        shutil.copy2(Path("node_modules") / package / "LICENSE", licenses / package.replace("/", "-"))
    shutil.copy2("THIRD_PARTY_NOTICES.md", stage)


def pack_npm(stage, packages, target, package):
    system, arch = target.split("-")
    manifest = {
        "name": "@alloy/studio", "version": VERSION, "private": True,
        "os": [system], "cpu": [arch], "engines": {"node": ">=24"},
        "bin": {BINARY: "launch.cjs"},
        "files": ["launch.cjs", BINARY, "runtime", "licenses", "THIRD_PARTY_NOTICES.md"],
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
            or os.uname().machine != TARGETS[target].machine):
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
    artifacts = subprocess.check_output([
        "cargo", "build", "--frozen", "--release", "--features", "studio",
        "--bin", BINARY, "--target-dir", "target/candidate-build", "--message-format=json",
    ], env={**os.environ, "ALLOY_BUNDLE": "1"}, text=True)
    executable, = [item["executable"] for item in map(json.loads, artifacts.splitlines())
                   if item.get("executable")]
    subprocess.run([executable, "--help"], check=True, stdout=subprocess.DEVNULL)
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    shutil.copy2(executable, stage / BINARY)
    bundle_runtime(stage, node, packages)
    with tarfile.open(archive, "w:gz", compresslevel=3) as tar:
        tar.add(stage, arcname=name, filter=installed_permissions)
    pack_npm(stage, packages, target, package)
    (output / "SHA256SUMS").write_text("".join(
        f"{sha256(file)}  {file.name}\n" for file in (archive, package)))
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
    platform = TARGETS[target]
    homepage = "https://github.com/giovannicaiazzo01/Alloy"
    data = dict(homepage=homepage, version=VERSION, digest=verified[archive],
                url=f"{homepage}/releases/download/v{VERSION}/{archive.name}",
                system=platform.brew_system, arch=platform.brew_arch)
    recipes = ["alloy-studio.rb"]
    if data["system"] == "linux":
        recipes.append("PKGBUILD")
        data.update(pkgver=VERSION.replace("-", "_"), machine=platform.machine, name=name)
    for recipe in recipes:
        template = Path(__file__).with_name(recipe + ".in")
        (output / recipe).write_text(template.read_text().format(**data))


if __name__ == "__main__":
    main()
