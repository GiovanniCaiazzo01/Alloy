//! Read-only workspace discovery. It lists files and reads metadata, but never
//! runs project code or follows a link.
use crate::{quote, workspace_file};
use alloy_engine::{parse_config, JsonNode as Json};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

mod glob;
mod toml;

type Result<T, E = String> = std::result::Result<T, E>;

const FRAMEWORKS: [&str; 11] = [
    "next",
    "nuxt",
    "@angular/core",
    "astro",
    "@sveltejs/kit",
    "svelte",
    "vue",
    "react",
    "preact",
    "solid-js",
    "vite",
];
const STYLED: [&str; 11] = [
    "css", "scss", "html", "jsx", "tsx", "vue", "svelte", "astro", "mdx", "js", "ts",
];
/// Dependencies, build output and caches.
const SKIP: [&str; 26] = [
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "bower_components",
    ".pnpm-store",
    ".yarn",
    "dist",
    "dist-ssr",
    "build",
    "target",
    "coverage",
    "out",
    ".cache",
    ".next",
    ".nuxt",
    ".output",
    ".svelte-kit",
    ".turbo",
    ".vite",
    ".parcel-cache",
    "storybook-static",
    "portable",
    "test-results",
    "playwright-report",
    "__pycache__",
];

/// Which optional file lists a command needs.
#[derive(Clone, Copy, PartialEq)]
pub enum Detail {
    Summary,
    Sources,
    SourcesAndJson,
}

struct File {
    /// Path segments from the workspace root.
    parts: Vec<String>,
}

impl File {
    fn name(&self) -> &str {
        self.parts.last().map_or("", String::as_str)
    }

    fn path(&self) -> String {
        self.parts.join("/")
    }

    fn extension(&self) -> &str {
        match self.name().rsplit_once('.') {
            Some((stem, extension)) if !stem.is_empty() => extension,
            _ => "",
        }
    }
}

struct Rule {
    /// How many leading segments name the folder with the ignore file.
    depth: usize,
    pattern: String,
    negated: bool,
}

struct Package {
    parts: Vec<String>,
    manifest: Option<Json>,
    files: Vec<File>,
}

/// Text split into names, or `None` for JSON of another type.
fn texts(node: &Json) -> Option<Vec<&str>> {
    node.array().ok()?.iter().map(|n| n.text().ok()).collect()
}

fn list(items: impl IntoIterator<Item = String>) -> String {
    let items: Vec<_> = items.into_iter().map(|item| quote(&item)).collect();
    format!("[{}]", items.join(","))
}

fn extension(name: &str, stem: &str, more: &[&str]) -> bool {
    let Some(kind) = name.strip_prefix(stem).and_then(|n| n.strip_prefix('.')) else {
        return false;
    };
    let script = kind.strip_prefix(['c', 'm']).unwrap_or(kind);
    matches!(script, "js" | "ts" | "jsx" | "tsx") || more.contains(&kind)
}

fn is_entry(path: &str) -> bool {
    const OTHER: [&str; 3] = ["vue", "svelte", "astro"];
    let local = path.strip_prefix("src/").unwrap_or(path);
    [
        "index",
        "main",
        "App",
        "app",
        "app/page",
        "app/layout",
        "pages/index",
        "pages/_app",
    ]
    .iter()
    .any(|stem| extension(local, stem, &OTHER))
        || ["next", "nuxt", "vite", "svelte", "astro", "remix"]
            .iter()
            .any(|tool| extension(path, &format!("{tool}.config"), &OTHER))
}

fn is_story(path: &str) -> bool {
    if ["main", "preview", "manager"]
        .iter()
        .any(|name| extension(path, &format!(".storybook/{name}"), &["mdx"]))
    {
        return true;
    }
    [".stories", ".story"].iter().any(|marker| {
        path.rfind(&format!("{marker}."))
            .is_some_and(|at| at > 0 && extension(&path[at..], marker, &["mdx"]))
    })
}

/// Remove comments and trailing commas from a TypeScript configuration, but
/// keep quoted text such as URLs and wildcards.
fn plain_json(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    // Where the last comma was written, while only space follows it.
    let mut comma = None;
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let mut size = c.len_utf8();
        match c {
            '"' => {
                let mut escaped = false;
                let end = rest[1..].find(|c| {
                    let closes = c == '"' && !escaped;
                    escaped = c == '\\' && !escaped;
                    closes
                });
                size = end.map_or(rest.len(), |end| end + 2);
                out += &rest[..size];
                comma = None;
            }
            '/' if rest.starts_with("//") => {
                size = rest.find('\n').unwrap_or(rest.len());
                out.push(' ');
            }
            '/' if rest.starts_with("/*") && rest[2..].contains("*/") => {
                size = rest[2..].find("*/").unwrap() + 4;
                out.push(' ');
            }
            _ => {
                if let (']' | '}', Some(at)) = (c, comma) {
                    out.remove(at);
                }
                if c == ',' {
                    comma = Some(out.len());
                } else if !c.is_whitespace() {
                    comma = None;
                }
                out.push(c);
            }
        }
        rest = &rest[size..];
    }
    out
}

/// Read the `packages` list only, without resolving YAML tags or references.
fn pnpm_members(text: &str) -> Result<Option<Vec<String>>> {
    let mut members = None;
    for line in text.lines() {
        let comment = line
            .char_indices()
            .find(|(i, c)| *c == '#' && (*i == 0 || line[..*i].ends_with(char::is_whitespace)));
        let line = line[..comment.map_or(line.len(), |(i, _)| i)].trim_end();
        if line.is_empty() {
            continue;
        }
        if let Some(value) = line.strip_prefix("packages:") {
            let value = value.trim();
            if let Some(items) = value.strip_prefix('[').and_then(|v| v.strip_suffix(']')) {
                return flow_list(items).map(Some);
            }
            if !value.is_empty() {
                return Err("expected a pnpm packages list".into());
            }
            members = Some(Vec::new());
        } else if let Some(members) = &mut members {
            if let Some(item) = line.trim_start().strip_prefix("- ") {
                members.push(item.trim().trim_matches(['"', '\'']).into());
            } else if !line.starts_with(char::is_whitespace) {
                break;
            } else {
                return Err("unsupported pnpm packages list".into());
            }
        }
    }
    Ok(members)
}

fn flow_list(text: &str) -> Result<Vec<String>> {
    let mut items = Vec::new();
    let mut rest = text.trim();
    while !rest.is_empty() {
        let end = match rest.chars().next() {
            Some(quote @ ('"' | '\'')) => {
                let end = rest[1..].find(quote).ok_or("unclosed pnpm package name")?;
                items.push(rest[1..=end].to_string());
                rest = rest[end + 2..].trim_start();
                rest.find(',').unwrap_or(rest.len())
            }
            _ => {
                let end = rest.find(',').unwrap_or(rest.len());
                items.push(rest[..end].trim().to_string());
                end
            }
        };
        rest = rest[end..].trim_start_matches(',').trim_start();
    }
    Ok(items)
}

fn manager(manifest: Option<&Json>, names: &[&str]) -> Option<String> {
    let declared = manifest.and_then(|m| m.find("packageManager")?.text().ok());
    if let Some(declared) = declared.filter(|name| !name.is_empty()) {
        return declared.split('@').next().map(Into::into);
    }
    [
        ("pnpm", "pnpm-lock.yaml"),
        ("pnpm", "pnpm-workspace.yaml"),
        ("yarn", "yarn.lock"),
        ("bun", "bun.lock"),
        ("bun", "bun.lockb"),
        ("npm", "package-lock.json"),
        ("npm", "npm-shrinkwrap.json"),
    ]
    .iter()
    .find(|(_, file)| names.contains(file))
    .map(|(manager, _)| (*manager).into())
}

struct Walk<'a> {
    root: &'a Path,
    include: Vec<String>,
    exclude: Vec<String>,
    /// Files outside every package, such as a root configuration.
    shared: Vec<File>,
    packages: Vec<Package>,
}

#[derive(Clone, Copy)]
enum Owner {
    None,
    Shared,
    Package(usize),
}

struct Child {
    name: String,
    directory: bool,
}

fn join(root: &Path, parts: &[String]) -> PathBuf {
    let mut path = root.to_path_buf();
    path.extend(parts);
    path
}

fn borrow(parts: &[String]) -> Vec<&str> {
    parts.iter().map(String::as_str).collect()
}

fn read(root: &Path, parts: &[String]) -> Result<String> {
    let file = parts.join("/");
    let data = workspace_file(root, &file).map_err(|e| format!("{file}: {e}"))?;
    let text = String::from_utf8(data).map_err(|_| format!("{file}: expected UTF-8 text"))?;
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).into())
}

fn read_json(root: &Path, parts: &[String], clean: impl Fn(&str) -> String) -> Result<Json> {
    let text = clean(&read(root, parts)?);
    let node = parse_config(&text).map_err(|error| {
        let line = text[..error.span.start.min(text.len())]
            .matches('\n')
            .count()
            + 1;
        format!("{}:{line}: {}", parts.join("/"), error.message)
    })?;
    if node.object().is_err() {
        return Err(format!("{}: expected an object", parts.join("/")));
    }
    Ok(node)
}

fn rules(root: &Path, folder: &[String], inherited: &[Rule]) -> Result<Vec<Rule>> {
    let mut rules: Vec<_> = inherited
        .iter()
        .map(|rule| Rule {
            depth: rule.depth,
            pattern: rule.pattern.clone(),
            negated: rule.negated,
        })
        .collect();
    for name in [".gitignore", ".ignore", ".alloyignore"] {
        let mut parts = folder.to_vec();
        parts.push(name.into());
        if !fs::symlink_metadata(join(root, &parts)).is_ok_and(|m| m.is_file()) {
            continue;
        }
        for line in read(root, &parts)?.lines() {
            let line = line.trim_end();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let negated = line.starts_with('!');
            let pattern = line.strip_prefix('!').unwrap_or(line);
            let mut pattern = pattern.strip_prefix('\\').unwrap_or(pattern).to_string();
            // Git's trailing /** excludes descendants, leaving the directory
            // traversable for later exceptions such as !docs/example.ts.
            if pattern.ends_with("/**") {
                pattern += "/*";
            }
            rules.push(Rule {
                depth: folder.len(),
                pattern,
                negated,
            });
        }
    }
    Ok(rules)
}

fn ignored(parts: &[String], directory: bool, rules: &[Rule]) -> bool {
    let name = parts.last().map_or("", String::as_str);
    for rule in rules.iter().rev() {
        let bare = rule.pattern.trim_end_matches('/');
        if rule.pattern.ends_with('/') && !directory {
            continue;
        }
        let hit = if bare.contains('/') {
            glob::path(&borrow(&parts[rule.depth..]), &rule.pattern, false)
        } else {
            glob::segment(name, bare)
        };
        if hit {
            return !rule.negated;
        }
    }
    false
}

/// Visible files and folders in name order. Links are never followed.
fn children(root: &Path, folder: &[String], rules: &[Rule]) -> Result<Vec<Child>> {
    let path = join(root, folder);
    let failed = |error: io::Error| format!("{}: {error}", path.display());
    let mut found = Vec::new();
    for entry in fs::read_dir(&path).map_err(failed)? {
        let entry = entry.map_err(failed)?;
        let kind = entry.file_type().map_err(failed)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !(kind.is_dir() || kind.is_file()) || SKIP.contains(&name.as_str()) {
            continue;
        }
        let mut parts = folder.to_vec();
        parts.push(name);
        if !ignored(&parts, kind.is_dir(), rules) {
            found.push(Child {
                name: parts.pop().unwrap(),
                directory: kind.is_dir(),
            });
        }
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(found)
}

impl Walk<'_> {
    fn included(&self, parts: &[&str], prefix: bool) -> bool {
        self.include.iter().any(|p| glob::path(parts, p, prefix))
    }

    fn visit(&mut self, folder: &[String], rules: &[Rule], owner: Owner) -> Result<()> {
        let top = folder.is_empty();
        let items = children(self.root, folder, rules)?;
        // A manifest starts a new ownership boundary even when it isn't a member.
        let has_manifest = items
            .iter()
            .any(|i| i.name == "package.json" && !i.directory);
        let selected = if top {
            self.include.iter().any(|p| p == ".")
        } else {
            self.included(&borrow(folder), false)
        };
        let mut owner = if has_manifest { Owner::None } else { owner };
        if selected && (has_manifest || top) {
            let mut manifest = folder.to_vec();
            manifest.push("package.json".into());
            self.packages.push(Package {
                parts: folder.to_vec(),
                manifest: has_manifest
                    .then(|| read_json(self.root, &manifest, str::to_string))
                    .transpose()?,
                files: Vec::new(),
            });
            owner = Owner::Package(self.packages.len() - 1);
        }
        for item in items {
            let mut parts = folder.to_vec();
            parts.push(item.name);
            let names = borrow(&parts);
            if self.exclude.iter().any(|p| glob::path(&names, p, false)) {
                continue;
            }
            if !item.directory {
                match owner {
                    Owner::Package(index) => self.packages[index].files.push(File { parts }),
                    Owner::Shared => self.shared.push(File { parts }),
                    Owner::None if top => self.shared.push(File { parts }),
                    Owner::None => {}
                }
                continue;
            }
            let shared = top && names[0] == ".storybook";
            let next = match owner {
                Owner::None if shared => Owner::Shared,
                Owner::None if !self.included(&names, true) => continue,
                owner => owner,
            };
            // A nested repository is a different project.
            if fs::symlink_metadata(join(self.root, &parts).join(".git")).is_ok() {
                continue;
            }
            let rules = self::rules(self.root, &parts, rules)?;
            self.visit(&parts, &rules, next)?;
        }
        Ok(())
    }
}

/// Describe one package, or the shared files, as JSON members.
fn describe(
    root: &Path,
    package: &mut Package,
    settings: Option<&toml::Table>,
    detail: Detail,
) -> Result<String> {
    package.files.sort_by(|a, b| a.parts.cmp(&b.parts));
    let depth = package.parts.len();
    let files = &package.files;
    let select =
        |test: &dyn Fn(&File) -> bool| list(files.iter().filter(|file| test(file)).map(File::path));
    let chosen = |key| settings.and_then(|table| toml::find(table, key));
    let matching = |key, default: fn(&str) -> bool| -> Result<String> {
        let patterns = chosen(key).map(toml::Value::strings).transpose()?;
        Ok(select(&|file| {
            let local = &file.parts[depth..];
            match &patterns {
                Some(patterns) => patterns
                    .iter()
                    .any(|p| glob::path(&borrow(local), p, false)),
                None => default(&local.join("/")),
            }
        }))
    };
    let mut out = String::new();
    if detail == Detail::SourcesAndJson {
        out += &format!(
            r#""jsonFiles":{},"#,
            select(&|file| file.extension() == "json")
        );
    }
    if detail != Detail::Summary {
        let source = |file: &File| {
            let name = file.name();
            [".js", ".jsx", ".ts", ".tsx"]
                .iter()
                .any(|end| name.ends_with(end))
                && !name.ends_with(".d.ts")
        };
        out += &format!(r#""sources":{},"#, select(&source));
    }
    let frameworks = match chosen("frameworks") {
        Some(names) => list(names.strings()?.into_iter().map(Into::into)),
        None => list(
            FRAMEWORKS
                .iter()
                .filter(|name| {
                    [
                        "dependencies",
                        "devDependencies",
                        "peerDependencies",
                        "optionalDependencies",
                    ]
                    .iter()
                    .any(|key| {
                        let group = package.manifest.as_ref().and_then(|m| m.find(key));
                        group.is_some_and(|group| group.find(name).is_some())
                    })
                })
                .map(|name| (*name).into()),
        ),
    };
    let mut aliases = Vec::new();
    for file in files {
        if !glob::segment(file.name(), "tsconfig*.json") {
            continue;
        }
        let config = read_json(root, &file.parts, plain_json)?;
        let Some(options) = config.find("compilerOptions") else {
            continue;
        };
        let Some(paths) = options.find("paths") else {
            continue;
        };
        if paths.object().is_ok_and(|paths| !paths.is_empty()) {
            let mut map = String::new();
            paths.write(&mut map);
            let base = options.find("baseUrl").and_then(|url| url.text().ok());
            aliases.push(format!(
                r#"{{"config":{},"baseUrl":{},"paths":{map}}}"#,
                quote(&file.path()),
                quote(base.unwrap_or("."))
            ));
        }
    }
    out += &format!(
        r#""frameworks":{frameworks},"aliases":[{}],"entries":{},"storybook":{},"styleSources":{}"#,
        aliases.join(","),
        matching("entries", is_entry)?,
        matching("storybook", is_story)?,
        select(&|file| STYLED.contains(&file.extension())),
    );
    Ok(out)
}

/// List the packages in a workspace as compact JSON.
pub fn discover(root: &Path, detail: Detail) -> Result<String> {
    if !fs::symlink_metadata(root).is_ok_and(|m| m.is_dir()) {
        return Err("expected a workspace directory, not a symlink".into());
    }
    let ignore = rules(root, &[], &[])?;
    let visible = children(root, &[], &ignore)?;
    let names: Vec<_> = visible
        .iter()
        .filter(|item| !item.directory)
        .map(|item| item.name.as_str())
        .collect();
    let open = |name: &str| names.contains(&name).then(|| [name.to_string()]);
    let manifest = open("package.json")
        .map(|parts| read_json(root, &parts, str::to_string))
        .transpose()?;
    let settings = match open("alloy.toml") {
        Some(parts) => toml::parse(&read(root, &parts)?)?,
        None => toml::Table::new(),
    };
    let own = |items: Vec<&str>| items.into_iter().map(String::from).collect::<Vec<_>>();
    let mut members = None;
    if let Some(roots) = toml::find(&settings, "roots") {
        members = Some(own(roots.strings()?));
    } else {
        if let Some(parts) = open("pnpm-workspace.yaml") {
            members = pnpm_members(&read(root, &parts)?)?;
        }
        let declared = manifest.as_ref().and_then(|m| m.find("workspaces"));
        if let (None, Some(declared)) = (&members, declared.filter(|d| d.raw != "null")) {
            let list = declared.find("packages").unwrap_or(declared);
            let names = texts(list).ok_or("package.json: expected a list of workspaces")?;
            members = Some(own(names));
        }
    }
    let members = members.unwrap_or_else(|| vec![".".into()]);
    let relative = |pattern: &str| pattern.strip_prefix("./").unwrap_or(pattern).to_string();
    let excluded = members.iter().filter_map(|p| p.strip_prefix('!'));
    let mut exclude: Vec<_> = excluded.map(relative).collect();
    if let Some(patterns) = toml::find(&settings, "exclude") {
        exclude.extend(patterns.strings()?.into_iter().map(relative));
    }
    let mut walk = Walk {
        root,
        include: members
            .iter()
            .filter(|p| !p.starts_with('!'))
            .map(|p| relative(p))
            .collect(),
        exclude,
        shared: Vec::new(),
        packages: Vec::new(),
    };
    walk.visit(&[], &ignore, Owner::None)?;

    let overrides = toml::find(&settings, "overrides").and_then(toml::Value::table);
    let settings_for = |key: &str| overrides.and_then(|all| toml::find(all, key)?.table());
    let mut packages = Vec::new();
    for package in &mut walk.packages {
        let key = match package.parts.as_slice() {
            [] => ".".to_string(),
            parts => parts.join("/"),
        };
        let name = package.manifest.as_ref().and_then(|m| m.find("name"));
        let name = name.map_or("null".into(), |name| name.raw.clone());
        let details = describe(root, package, settings_for(&key), detail)?;
        packages.push(format!(
            r#"{{"root":{},"name":{name},{details}}}"#,
            quote(&key)
        ));
    }
    let manager = match toml::find(&settings, "package_manager") {
        Some(toml::Value::Text(name)) if !name.is_empty() => Some(name.clone()),
        _ => manager(manifest.as_ref(), &names),
    };
    let manager = manager.map_or("null".into(), |name| quote(&name));
    let mut out = format!(
        r#"{{"packageManager":{manager},"packages":[{}]"#,
        packages.join(",")
    );
    if !walk.include.iter().any(|p| p == ".") {
        let mut shared = Package {
            parts: Vec::new(),
            manifest,
            files: walk.shared,
        };
        let details = describe(root, &mut shared, settings_for("."), detail)?;
        out += &format!(r#","workspace":{{{details}}}"#);
    }
    Ok(out + "}")
}

/// Indent JSON text for people.
pub fn reprint(json: &str) -> Result<String> {
    let node = alloy_engine::parse_json(json, 0).map_err(|e| e.message.to_string())?;
    Ok(pretty(&node, 0))
}

/// Indent JSON for people.
pub fn pretty(node: &Json, depth: usize) -> String {
    let lines = |open: char, close: char, items: Vec<String>| {
        if items.is_empty() {
            return format!("{open}{close}");
        }
        let gap = format!("\n{}", "  ".repeat(depth + 1));
        let end = "  ".repeat(depth);
        format!(
            "{open}{gap}{}\n{end}{close}",
            items.join(&format!(",{gap}"))
        )
    };
    if let Ok(fields) = node.object() {
        let field =
            |(key, value): &(Json, Json)| format!("{}: {}", key.raw, pretty(value, depth + 1));
        return lines('{', '}', fields.iter().map(field).collect());
    }
    if let Ok(items) = node.array() {
        return lines(
            '[',
            ']',
            items.iter().map(|n| pretty(n, depth + 1)).collect(),
        );
    }
    node.raw.clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typescript_configuration_becomes_json() {
        for (text, expected) in [
            (r#"{"a":"//x",}"#, r#"{"a":"//x"}"#),
            (r#"{"a":[1,/* , */ ],}"#, r#"{"a":[1  ]}"#),
            ("{// one\n\"b\":\"\\\"/*\"}", "{ \n\"b\":\"\\\"/*\"}"),
            (r#"{"c":",]"}"#, r#"{"c":",]"}"#),
        ] {
            assert_eq!(plain_json(text), expected);
        }
    }

    #[test]
    fn pnpm_lists_have_two_forms() {
        let read = |text| pnpm_members(text).unwrap().unwrap();
        assert_eq!(read("packages: ['a/*', \"b,c\", d]"), ["a/*", "b,c", "d"]);
        assert_eq!(
            read("x: 1\npackages:\n- 'a#b' # c\n\n  - d\ny: 2"),
            ["a#b", "d"]
        );
        assert_eq!(pnpm_members("catalog:\n  - a").unwrap(), None);
        assert!(pnpm_members("packages: apps").is_err());
        assert!(pnpm_members("packages:\n  a: b").is_err());
    }

    #[test]
    fn entry_points_and_stories_are_recognized_by_path() {
        for path in [
            "src/main.tsx",
            "index.mjs",
            "pages/_app.vue",
            "vite.config.cts",
        ] {
            assert!(is_entry(path), "{path}");
        }
        for path in [
            "lib/main.ts",
            "src/vite.config.ts",
            "main.css",
            "index.mvue",
        ] {
            assert!(!is_entry(path), "{path}");
        }
        for path in ["a.stories.tsx", "x/b.story.mdx", ".storybook/main.cjs"] {
            assert!(is_story(path), "{path}");
        }
        for path in [".stories.ts", "x/.storybook/main.js", "a.stories.md"] {
            assert!(!is_story(path), "{path}");
        }
    }
}
