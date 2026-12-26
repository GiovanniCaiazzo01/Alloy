"""Read-only workspace discovery. Embedded by the CLI and run with python3 -I -S."""

import csv
import hashlib
import json
import os
import stat
import re
import subprocess
import sys
import time
import tomllib
from fnmatch import fnmatchcase
from pathlib import Path

FRAMEWORKS = ("next", "nuxt", "@angular/core", "astro", "@sveltejs/kit",
              "svelte", "vue", "react", "preact", "solid-js", "vite")
ENTRY = re.compile(
    r"(?:(?:src/)?(?:index|main|App|app|app/(?:page|layout)|pages/(?:index|_app))"
    r"|(?:next|nuxt|vite|svelte|astro|remix)\.config)\.(?:[cm]?[jt]sx?|vue|svelte|astro)$"
)
STORY = re.compile(r"(?:\.storybook/(?:main|preview|manager)|.+\.(?:stories|story))\.(?:[cm]?[jt]sx?|mdx)$")


def read_metadata(path, encoding="utf-8-sig"):
    if os.environ.get("ALLOY_STUDIO_SCAN") != "1":
        return path.read_text(encoding=encoding)

    def opener(name, flags):
        return os.open(name, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))

    with open(path, encoding=encoding, opener=opener) as stream:
        opened = os.fstat(stream.fileno())
        if (not stat.S_ISREG(opened.st_mode) or not os.path.samestat(opened, path.stat())
                or path.resolve(strict=True) != path):
            raise ValueError("metadata changed during indexing")
        return stream.read()


def ts_config(path):
    # Preserve quoted strings (including URL and wildcard fragments) in JSONC.
    text = re.sub(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*.*?\*/',
                  lambda m: m[0] if m[0].startswith('"') else ' ',
                  read_metadata(path), flags=re.S)
    text = re.sub(r'"(?:\\.|[^"\\])*"|,(?=\s*[}\]])',
                  lambda m: m[0] if m[0] != ',' else '', text)
    return json.loads(text).get("compilerOptions", {})


def inspect_files(root, folder, manifest, files, override):
    def entry(local, key, default):
        if key in override:
            return any(matches(local.parts, pattern) for pattern in override[key])
        return default.fullmatch(local.as_posix())

    deps = set()
    for key in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
        deps.update(manifest.get(key, {}))
    aliases, entries, storybook = [], [], []
    style_sources = []
    for path in sorted(files):
        local = path.relative_to(folder)
        relative = path.relative_to(root).as_posix()
        if path.suffix in {".css", ".scss", ".html", ".jsx", ".tsx", ".vue", ".svelte", ".astro", ".mdx", ".js", ".ts"}:
            style_sources.append(relative)
        if fnmatchcase(path.name, "tsconfig*.json"):
            options = ts_config(path)
            if options.get("paths"):
                aliases.append(dict(config=relative, baseUrl=options.get("baseUrl", "."),
                                    paths=options["paths"]))
        if entry(local, "entries", ENTRY):
            entries.append(relative)
        if entry(local, "storybook", STORY):
            storybook.append(relative)
    sources = {}
    if len(sys.argv) > 2:
        if Path(sys.argv[2]).name == "analyze.mjs":
            sources["jsonFiles"] = [p.relative_to(root).as_posix() for p in sorted(files)
                                    if p.suffix == ".json"]
        sources["sources"] = [p.relative_to(root).as_posix() for p in sorted(files)
                              if re.search(r"\.[jt]sx?$", p.name) and not p.name.endswith(".d.ts")]
    return dict(**sources, frameworks=override.get("frameworks", [key for key in FRAMEWORKS if key in deps]),
                aliases=aliases, entries=entries, storybook=storybook, styleSources=style_sources)


SKIP = {
    ".git", ".hg", ".svn", "node_modules", "bower_components", ".pnpm-store",
    ".yarn", "dist", "dist-ssr", "build", "target", "coverage", "out", ".cache",
    ".next", ".nuxt", ".output", ".svelte-kit", ".turbo", ".vite", ".parcel-cache",
    "storybook-static", "portable", "test-results", "playwright-report", "__pycache__",
}


def matches(parts, pattern, prefix=False):
    """Match whole path segments. A ** state can consume zero or more segments."""
    tokens = pattern.strip("/").split("/")
    states = {0}
    for part in (*parts, None):
        for i, token in enumerate(tokens):
            if i in states and token == "**":
                states.add(i + 1)
        if part is None:
            return len(tokens) in states or (prefix and any(i < len(tokens) for i in states))
        states = {i if tokens[i] == "**" else i + 1 for i in states
                  if i < len(tokens) and fnmatchcase(part, tokens[i])}
    return False


def ignore_rules(folder, inherited):
    rules = list(inherited)
    for name in (".gitignore", ".ignore", ".alloyignore"):
        path = folder / name
        if path.is_symlink() or not path.is_file():
            continue
        for line in read_metadata(path).splitlines():
            line = line.rstrip()
            if not line or line.startswith("#"):
                continue
            pattern = line.removeprefix("!").removeprefix("\\")
            # Git's trailing /** excludes descendants, leaving the directory
            # traversable for later exceptions such as !docs/example.ts.
            if pattern.endswith("/**"):
                pattern += "/*"
            rules.append((folder, pattern, line.startswith("!")))
    return rules


def ignored(path, directory, rules):
    for base, pattern, negate in reversed(rules):
        if pattern.endswith("/") and not directory:
            continue
        if "/" in pattern.rstrip("/"):
            hit = matches(path.relative_to(base).parts, pattern)
        else:
            hit = fnmatchcase(path.name, pattern.rstrip("/"))
        if hit:
            return not negate
    return False


def children(folder, rules):
    for path in sorted(folder.iterdir()):
        if path.is_symlink() or path.name in SKIP:
            continue
        directory = path.is_dir()
        if (directory or path.is_file()) and not ignored(path, directory, rules):
            yield path, directory


def read_manifest(path):
    return json.loads(read_metadata(path))


def pnpm_members(path):
    """Read the packages list only, without resolving YAML tags or references."""
    patterns = []
    active = False
    for line in read_metadata(path).splitlines():
        line = re.sub(r"(^|\s)#.*", "", line).rstrip()
        if not line:
            continue
        if line.startswith("packages:"):
            active = True
            value = line.split(":", 1)[1].strip()
            if value.startswith("[") and value.endswith("]"):
                return [item.strip("'") for item in next(csv.reader([value[1:-1]], skipinitialspace=True))]
            if value:
                raise ValueError("expected a pnpm packages list")
        elif active:
            if line.lstrip().startswith("- "):
                patterns.append(line.lstrip()[2:].strip().strip("\"'"))
            elif not line[0].isspace():
                break
            else:
                raise ValueError("unsupported pnpm packages list")
    return patterns if active else None


def manager_for(manifest, metadata):
    declared = manifest.get("packageManager")
    if declared:
        return declared.split("@")[0]
    for manager, markers in (
        ("pnpm", ("pnpm-lock.yaml", "pnpm-workspace.yaml")),
        ("yarn", ("yarn.lock",)),
        ("bun", ("bun.lock", "bun.lockb")),
        ("npm", ("package-lock.json", "npm-shrinkwrap.json")),
    ):
        if any(name in metadata for name in markers):
            return manager
    return None


def discover(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("expected a workspace directory, not a symlink")
    rules = ignore_rules(root, [])
    metadata = {p.name: p for p, directory in children(root, rules) if not directory}
    manifest = read_manifest(metadata["package.json"]) if "package.json" in metadata else {}
    settings = {}
    if "alloy.toml" in metadata:
        settings = tomllib.loads(read_metadata(metadata["alloy.toml"], "utf-8"))
    members = settings.get("roots", manifest.get("workspaces"))
    if isinstance(members, dict):
        members = members["packages"]
    if "roots" not in settings and "pnpm-workspace.yaml" in metadata:
        patterns = pnpm_members(metadata["pnpm-workspace.yaml"])
        if patterns is not None:
            members = patterns
    if members is None:
        members = ["."]
    include = [p.removeprefix("./") for p in members if not p.startswith("!")]
    exclude = [p[1:].removeprefix("./") for p in members if p.startswith("!")]
    exclude.extend(p.removeprefix("./") for p in settings.get("exclude", []))
    overrides = settings.get("overrides", {})
    packages = []
    shared = []

    def visit(folder, rules, owner):
        # A manifest starts a new ownership boundary even when it isn't a member.
        relative = folder.relative_to(root).parts or (".",)
        items = list(children(folder, rules))
        has_manifest = (folder / "package.json", False) in items
        selected = "." in include if folder == root else any(matches(relative, p) for p in include)
        if has_manifest:
            owner = None
        if selected and (has_manifest or folder == root):
            owner = []
            data = manifest if folder == root else read_manifest(folder / "package.json")
            packages.append((folder, data, owner))
        for path, directory in items:
            parts = path.relative_to(root).parts
            if any(matches(parts, p) for p in exclude):
                continue
            if directory:
                shared_config = folder == root and path.name == ".storybook"
                if owner is None and not shared_config and not any(
                    matches(parts, p, prefix=True) for p in include
                ):
                    continue
                if (path / ".git").is_symlink() or (path / ".git").exists():
                    continue
                visit(path, ignore_rules(path, rules), shared if shared_config and owner is None else owner)
            elif owner is not None:
                owner.append(path)
            elif folder == root:
                shared.append(path)

    visit(root, rules, None)
    result = dict(packageManager=settings.get("package_manager") or manager_for(manifest, metadata),
                  packages=[])
    if "." not in include:
        result["workspace"] = inspect_files(root, root, manifest, shared, overrides.get(".", {}))
    for folder, data, files in packages:
        key = folder.relative_to(root).as_posix()
        details = inspect_files(root, folder, data, files, overrides.get(key, {}))
        result["packages"].append(dict(root=key, name=data.get("name"), **details))
    return result


def snapshot(root, tokens):
    inventory = discover(root)
    report = json.dumps(inventory)
    fingerprint = hashlib.sha256(report.encode())
    for package in [inventory.get("workspace"), *inventory["packages"]]:
        if not package:
            continue
        for file in package["styleSources"]:
            fingerprint.update(hashlib.sha256((root / file).read_bytes()).digest())
        if tokens in package["jsonFiles"]:
            data = (root / tokens).read_bytes()
            json.loads(data)
            fingerprint.update(hashlib.sha256(data).digest())
    return report, fingerprint.digest()


def run_node(report, **options):
    command = [os.environ.get("ALLOY_NODE", "node"), sys.argv[2], sys.argv[1], *sys.argv[3:]]
    return subprocess.run(command, input=report, encoding="utf-8", **options)


def stable_snapshot(root):
    # Discard an in-flight result if the workspace changed during analysis.
    for _ in range(2):
        report, key = snapshot(root, None)
        result = run_node(report, stdout=subprocess.PIPE)
        if snapshot(root, None)[1] == key:
            print(result.stdout, end="")
            return result.returncode
    if studio_scan:
        print("studio:unstable", file=sys.stderr)
    raise ValueError("workspace changed during analysis")


def watch(root):
    # Poll the discovery inventory so replacements, directory moves and
    # changes to ignore rules all follow the same path as a clean scan.
    if root.is_symlink() or not root.is_dir():
        raise ValueError("expected a workspace directory, not a symlink")
    args = sys.argv[4:]
    tokens = None
    for i, arg in enumerate(args):
        if arg == "--tokens" and i + 1 < len(args):
            tokens = args[i + 1]
        elif arg.startswith("--tokens="):
            tokens = arg.split("=", 1)[1]
    previous = published = warning = None
    while True:
        try:
            report, key = snapshot(root, tokens)
            if key == previous and key != published:
                # One worker at a time. Never publish a mixed generation.
                result = run_node(report, capture_output=True)
                if snapshot(root, tokens)[1] == key:
                    if result.returncode:
                        if published is None:
                            sys.exit(result.stderr)
                        raise ValueError(result.stderr.strip())
                    print(result.stdout, end="", flush=True)
                    published = key
            previous = key
            if key == published:
                warning = None
        except BrokenPipeError:
            return
        except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
            previous = None
            if str(error) != warning:
                warning = str(error)
                print(f"Waiting for a stable workspace: {warning}", file=sys.stderr)
        time.sleep(0.15)


studio_scan = os.environ.get("ALLOY_STUDIO_SCAN") == "1" and len(sys.argv) > 2

try:
    if sys.argv[4:5] == ["analyze"] and "--watch" in sys.argv[5:]:
        sys.exit(watch(Path(sys.argv[1])))
    if studio_scan or "--snapshot" in sys.argv[4:]:
        sys.exit(stable_snapshot(Path(sys.argv[1])))
    report = json.dumps(discover(Path(sys.argv[1])), indent=2)
    if len(sys.argv) > 2:
        sys.exit(run_node(report).returncode)
    print(report)
except KeyboardInterrupt:
    sys.exit(130)
except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
    sys.exit(f"Discovery failed: {error}")
