//! Follow names through imports, barrels and TypeScript path aliases. Only
//! discovered files are read, and nothing is executed.
use super::{
    template,
    tree::{node, Id, Name, Node, Tree, Value},
};
use crate::workspace_file;
use alloy_engine::JsonNode as Json;
use oxc_span::SourceType;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::Path,
};

type Result<T> = std::result::Result<T, String>;

pub struct Element {
    /// The opening tag. Absent in templates.
    pub node: Option<Id>,
    /// Absent for plain HTML tags in templates.
    pub name: Option<Id>,
    pub component: Option<Name>,
    /// Attribute names with their expression, or the attribute without a value.
    pub attributes: Vec<(Name, Id)>,
}

#[derive(Default)]
pub struct Module {
    pub file: String,
    pub source: String,
    pub elements: Vec<Element>,
    /// The syntax tree of a script file.
    pub program: Option<Id>,
    /// The component that a template file declares.
    pub template: Option<Id>,
    /// Style blocks of a template file.
    pub blocks: Vec<Block>,
    offsets: Offsets,
    scope: usize,
    statements: Vec<Id>,
    exports: HashMap<Name, Option<Id>>,
    stars: Vec<usize>,
}

pub struct Block {
    pub start: usize,
    pub end: usize,
    /// Attributes, where one without a value is empty.
    pub attributes: Vec<(String, String)>,
}

/// UTF-16 offset of each UTF-8 byte, when they differ.
#[derive(Default)]
pub struct Offsets(Vec<usize>);

impl Offsets {
    pub fn new(source: &str) -> Self {
        let mut offsets = Vec::new();
        if !source.is_ascii() {
            let mut units = 0;
            for c in source.chars() {
                offsets.extend(std::iter::repeat_n(units, c.len_utf8()));
                units += c.len_utf16();
            }
            offsets.push(units);
        }
        Self(offsets)
    }

    pub fn unit(&self, byte: usize) -> usize {
        self.0.get(byte).copied().unwrap_or(byte)
    }
}

#[derive(Default)]
struct Scope {
    parent: Option<usize>,
    /// A name without a known value still hides outer names.
    names: HashMap<Name, Option<Id>>,
}

/// What an expression refers to.
#[derive(Clone, PartialEq)]
pub struct Found {
    pub node: Id,
    /// The member read from an external namespace import.
    pub member: Option<Name>,
}

#[derive(Default)]
pub struct Modules {
    pub tree: Tree,
    pub list: Vec<Module>,
    /// Files that were not read completely, and why.
    pub incomplete: BTreeMap<String, String>,
    scopes: Vec<Scope>,
    files: HashMap<String, usize>,
}

struct Alias<'a> {
    folder: String,
    base: &'a str,
    paths: Vec<(&'a str, Vec<&'a str>)>,
}

/// The workspace package, if any, and the others.
pub fn packages(inventory: &Json) -> Vec<&Json> {
    let packages = inventory.find("packages").and_then(|p| p.array().ok());
    inventory
        .find("workspace")
        .into_iter()
        .chain(packages.into_iter().flatten())
        .filter(|package| package.object().is_ok())
        .collect()
}

/// Files of one kind in every package.
pub fn files<'a>(packages: &[&'a Json], key: &str) -> Vec<&'a str> {
    let lists = packages.iter().filter_map(|package| package.find(key));
    let files = lists.filter_map(|list| list.array().ok()).flatten();
    files.filter_map(|file| file.text().ok()).collect()
}

pub fn read(root: &Path, file: &str) -> Result<String> {
    let data = workspace_file(root, file).map_err(|error| format!("{file}: {error}"))?;
    Ok(String::from_utf8_lossy(&data).into_owned())
}

/// Parse and link every source file. Syntax errors stop a `strict` load, and
/// are otherwise listed as incomplete.
pub fn load(root: &Path, packages: &[&Json], strict: bool) -> Result<Modules> {
    load_with(root, packages, strict, None)
}

/// Syntax trees by file, for repeated scans in one process.
#[derive(Default)]
pub struct Parsed(HashMap<String, (String, Vec<Node>)>);

/// Like [`load`], but do not parse files again whose text is in `parsed`.
pub fn load_with(
    root: &Path,
    packages: &[&Json],
    strict: bool,
    mut parsed: Option<&mut Parsed>,
) -> Result<Modules> {
    // Files that are gone, or have new text, are not carried over.
    let mut kept = HashMap::new();
    let mut modules = Modules::default();
    for file in files(packages, "sources") {
        let source = read(root, file)?;
        // JavaScript files may contain JSX.
        let kind = if file.ends_with(".js") {
            SourceType::jsx()
        } else {
            SourceType::from_path(file).map_err(|error| format!("{file}: {error}"))?
        };
        let first = modules.tree.len();
        let known = parsed.as_mut().and_then(|parsed| parsed.0.remove(file));
        let known = known.filter(|(text, _)| *text == source);
        let program = match &known {
            Some((_, nodes)) => Ok(modules.tree.paste(nodes)),
            None => modules.tree.parse(&source, kind),
        };
        if parsed.is_some() && program.is_ok() {
            let nodes = known.map(|(_, nodes)| nodes);
            let nodes = nodes.unwrap_or_else(|| modules.tree.copy(first));
            kept.insert(file.to_string(), (source.clone(), nodes));
        }
        let program = match program {
            Ok(program) => program,
            Err(error) if strict => return Err(format!("{file}: {error}")),
            Err(error) => {
                modules.skip(file, &format!("syntax error: {error}"));
                continue;
            }
        };
        let module = modules.module(file, source);
        modules.list[module].program = Some(program);
        let scope = modules.list[module].scope;
        modules.index(program, module, scope, None, None);
        let body = modules.tree.list(program, "body");
        modules.list[module].statements = body.iter().filter_map(node).collect();
    }
    for file in files(packages, "styleSources") {
        if file.ends_with(".vue") || file.ends_with(".svelte") {
            let source = read(root, file)?;
            let module = modules.module(file, source.clone());
            template::read(&mut modules, module, file, &source);
        }
    }
    let mut aliases: Vec<_> = packages
        .iter()
        .flat_map(|package| aliases(package))
        .collect();
    // The closest configuration wins.
    aliases.sort_by_key(|alias| std::cmp::Reverse(alias.folder.len()));
    for module in 0..modules.list.len() {
        modules.link(module, &aliases);
    }
    if let Some(parsed) = parsed {
        parsed.0 = kept;
    }
    Ok(modules)
}

fn aliases(package: &Json) -> Vec<Alias<'_>> {
    fn read(alias: &Json) -> Option<Alias<'_>> {
        let paths = alias.find("paths")?.object().ok()?.iter();
        Some(Alias {
            folder: folder(alias.find("config")?.text().ok()?).into(),
            base: alias.find("baseUrl")?.text().ok()?,
            paths: paths
                .filter_map(|(pattern, targets)| {
                    let targets = targets.array().ok()?.iter();
                    let targets = targets.filter_map(|target| target.text().ok());
                    Some((pattern.text().ok()?, targets.collect()))
                })
                .collect(),
        })
    }
    let list = package.find("aliases").and_then(|list| list.array().ok());
    list.into_iter().flatten().filter_map(read).collect()
}

pub fn folder(file: &str) -> &str {
    file.rsplit_once('/').map_or(".", |(folder, _)| folder)
}

/// Join slash-separated paths and remove `.` and `..` where possible.
pub fn join(parts: &[&str]) -> String {
    let path = parts.join("/");
    let mut kept: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." if kept.last().is_some_and(|last| *last != "..") => {
                kept.pop();
            }
            _ => kept.push(part),
        }
    }
    let mut joined = kept.join("/");
    if path.ends_with('/') {
        joined.push('/');
    }
    joined
}

impl Modules {
    /// Record the first reason why a file was not read completely.
    pub fn skip(&mut self, file: &str, reason: &str) {
        let entry = self.incomplete.entry(file.into());
        entry.or_insert_with(|| reason.into());
    }

    pub fn has(&self, file: &str) -> bool {
        self.files.contains_key(file)
    }

    /// Add an empty module with its own top scope.
    fn module(&mut self, file: &str, source: String) -> usize {
        let scope = self.scope(None);
        let index = self.list.len();
        self.list.push(Module {
            file: file.into(),
            offsets: Offsets::new(&source),
            source,
            scope,
            ..Module::default()
        });
        self.files.insert(file.into(), index);
        index
    }

    /// File, start and end of a node, in UTF-16 code units.
    pub fn span(&self, id: Id) -> Option<(&str, usize, usize)> {
        let node = &self.tree[id];
        let module = &self.list[node.file?];
        let unit = |byte| module.offsets.unit(byte);
        Some((&module.file, unit(node.start), unit(node.end)))
    }

    /// The attribute around its value. Template attributes are only a value.
    pub fn attribute(&self, value: Id) -> Id {
        let mut next = Some(value);
        while let Some(id) = next {
            if &*self.tree[id].kind == "JSXAttribute" {
                return id;
            }
            next = self.tree[id].parent;
        }
        value
    }

    /// What a file exports by default.
    pub fn default_export(&self, module: usize) -> Option<Id> {
        self.list[module].exports.get("default").copied().flatten()
    }

    fn scope(&mut self, parent: Option<usize>) -> usize {
        self.scopes.push(Scope {
            parent,
            ..Scope::default()
        });
        self.scopes.len() - 1
    }

    fn declare(&mut self, scope: usize, name: Name, value: Option<Id>) {
        self.scopes[scope].names.insert(name, value);
    }

    fn lookup(&self, scope: Option<usize>, name: &Name) -> Option<Id> {
        let mut scope = scope;
        while let Some(index) = scope {
            if let Some(value) = self.scopes[index].names.get(name) {
                return *value;
            }
            scope = self.scopes[index].parent;
        }
        None
    }

    /// Hide outer names that a pattern redeclares.
    fn bind(&mut self, pattern: Option<Id>, scope: usize) {
        let Some(id) = pattern else { return };
        let tree = &self.tree;
        let nested: Vec<_> = match &*tree[id].kind {
            "Identifier" => {
                if let Some(name) = tree.text(id, "name").cloned() {
                    self.declare(scope, name, None);
                }
                return;
            }
            "ObjectPattern" => {
                let fields = tree.list(id, "properties").iter().filter_map(node);
                let value = |field| tree.child(field, "value").or(tree.child(field, "argument"));
                fields.map(value).collect()
            }
            "ArrayPattern" => tree.list(id, "elements").iter().map(node).collect(),
            "RestElement" => vec![tree.child(id, "argument")],
            "AssignmentPattern" => vec![tree.child(id, "left")],
            _ => return,
        };
        for pattern in nested {
            self.bind(pattern, scope);
        }
    }

    /// Record scopes and elements. Lookup waits until every file is indexed,
    /// so that it also finds declarations after a use.
    fn index(
        &mut self,
        id: Id,
        module: usize,
        mut scope: usize,
        mut component: Option<Name>,
        parent: Option<Id>,
    ) {
        let tree = &self.tree;
        let kind = tree[id].kind.clone();
        let declared = tree.child(id, "id");
        let name = declared.and_then(|id| tree.text(id, "name")).cloned();
        if &*kind == "VariableDeclarator" {
            let constant = parent
                .and_then(|parent| tree.text(parent, "kind"))
                .is_some_and(|kind| &**kind == "const");
            let value = tree.child(id, "init");
            self.bind(declared, scope);
            if let Some(name) = name.clone().filter(|_| constant) {
                self.declare(scope, name.clone(), value);
                if name.starts_with(|c: char| c.is_ascii_uppercase()) {
                    component = Some(name);
                }
            }
        }
        if matches!(&*kind, "FunctionDeclaration" | "ClassDeclaration") {
            if let Some(name) = name.clone() {
                self.declare(scope, name, Some(id));
            }
        }
        let function = matches!(
            &*kind,
            "FunctionDeclaration"
                | "FunctionExpression"
                | "ArrowFunctionExpression"
                | "ClassDeclaration"
        );
        if function {
            component = name.or(component);
            scope = self.scope(Some(scope));
            let params = self.tree.list(id, "params").iter().filter_map(node);
            for param in params.collect::<Vec<_>>() {
                self.bind(Some(param), scope);
            }
        }
        if &*kind == "BlockStatement" {
            scope = self.scope(Some(scope));
        }
        if &*kind == "JSXOpeningElement" {
            let element = self.element(id, component.clone());
            self.list[module].elements.push(element);
        }
        let node = &mut self.tree[id];
        node.file = Some(module);
        node.scope = Some(scope);
        node.parent = parent;
        for child in self.tree.children(id) {
            self.index(child, module, scope, component.clone(), Some(id));
        }
    }

    fn element(&self, id: Id, component: Option<Name>) -> Element {
        let tree = &self.tree;
        let attributes = tree.list(id, "attributes").iter().filter_map(node);
        Element {
            node: Some(id),
            name: tree.child(id, "name"),
            component,
            attributes: attributes
                .filter_map(|attribute| {
                    let name = tree.text(tree.child(attribute, "name")?, "name")?;
                    let value = tree.child(attribute, "value");
                    let inner = value.and_then(|value| tree.child(value, "expression"));
                    Some((name.clone(), inner.or(value).unwrap_or(attribute)))
                })
                .collect(),
        }
    }

    /// Add what a template file declares.
    pub(super) fn template(
        &mut self,
        module: usize,
        id: Option<Id>,
        elements: Vec<Element>,
        imports: Vec<Id>,
    ) {
        let scope = self.list[module].scope;
        for name in elements.iter().filter_map(|element| element.name) {
            self.tree[name].scope = Some(scope);
        }
        let fields = id.map(|id| ("id", Value::Node(id)));
        let component = self.tree.add("Module", fields.into_iter().collect());
        self.tree[component].file = Some(module);
        let module = &mut self.list[module];
        module.template = Some(component);
        module.exports.insert("default".into(), Some(component));
        module.elements = elements;
        module.statements = imports;
    }

    fn link(&mut self, module: usize, aliases: &[Alias]) {
        let scope = self.list[module].scope;
        let importer: Name = self.list[module].file.as_str().into();
        for statement in std::mem::take(&mut self.list[module].statements) {
            let types = |tree: &Tree, id| {
                let kind = tree.text(id, "importKind").or(tree.text(id, "exportKind"));
                kind.is_some_and(|kind| &**kind == "type")
            };
            if types(&self.tree, statement) {
                continue;
            }
            let source = self.tree.child(statement, "source");
            let source = source.and_then(|id| self.tree.text(id, "value")).cloned();
            let target = source.as_ref().and_then(|source| {
                let from = &self.list[module].file;
                self.locate(from, source, aliases)
            });
            let reference = |tree: &mut Tree, name: Name| {
                let source = source.clone().map_or(Value::Null, Value::Text);
                let id = tree.add(
                    "Reference",
                    vec![
                        ("source", source),
                        ("name", Value::Text(name)),
                        ("importer", Value::Text(importer.clone())),
                    ],
                );
                tree[id].target = target;
                id
            };
            let specifiers = self.tree.list(statement, "specifiers").iter();
            let specifiers: Vec<_> = specifiers
                .filter_map(node)
                .filter(|id| !types(&self.tree, *id))
                .collect();
            let named = |tree: &Tree, id: Option<Id>| -> Option<Name> {
                let id = id?;
                tree.text(id, "name").or(tree.text(id, "value")).cloned()
            };
            match &*self.tree[statement].kind.clone() {
                "ImportDeclaration" => {
                    for id in specifiers {
                        let tree = &mut self.tree;
                        let name = named(tree, tree.child(id, "imported"));
                        let name = name.unwrap_or_else(|| {
                            let whole = &*tree[id].kind == "ImportNamespaceSpecifier";
                            tree.name(if whole { "*" } else { "default" })
                        });
                        let value = reference(tree, name);
                        if let Some(local) = named(tree, tree.child(id, "local")) {
                            self.declare(scope, local, Some(value));
                        }
                    }
                }
                "ExportDefaultDeclaration" => {
                    let value = self.tree.child(statement, "declaration");
                    self.list[module].exports.insert("default".into(), value);
                }
                "ExportAllDeclaration" => self.list[module].stars.extend(target),
                "ExportNamedDeclaration" => {
                    for id in specifiers {
                        let tree = &mut self.tree;
                        let local = tree.child(id, "local");
                        let (Some(exported), Some(name)) =
                            (named(tree, tree.child(id, "exported")), named(tree, local))
                        else {
                            continue;
                        };
                        let value = if source.is_some() {
                            Some(reference(tree, name))
                        } else {
                            local
                        };
                        self.list[module].exports.insert(exported, value);
                    }
                    let tree = &self.tree;
                    let Some(declaration) = tree.child(statement, "declaration") else {
                        continue;
                    };
                    let mut items: Vec<_> = tree
                        .list(declaration, "declarations")
                        .iter()
                        .filter_map(node)
                        .collect();
                    if items.is_empty() {
                        items.push(declaration);
                    }
                    for item in items {
                        let id = self.tree.child(item, "id");
                        let name = id.and_then(|id| self.tree.text(id, "name")).cloned();
                        if let Some(name) = name {
                            let value = self.lookup(Some(scope), &name);
                            self.list[module].exports.insert(name, value);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    /// Find an imported file in the inventory. Packages are never loaded.
    fn locate(&self, from: &str, specifier: &str, aliases: &[Alias]) -> Option<usize> {
        let find = |path: String| {
            let suffixes = [
                "",
                ".tsx",
                ".ts",
                ".jsx",
                ".js",
                "/index.tsx",
                "/index.ts",
                "/index.jsx",
                "/index.js",
            ];
            let mut names = suffixes.map(|suffix| format!("{path}{suffix}")).to_vec();
            // TypeScript sources are imported by their output name.
            if let Some(stem) = path.strip_suffix(".js") {
                names.extend([format!("{stem}.ts"), format!("{stem}.tsx")]);
            }
            names.iter().find_map(|name| self.files.get(name)).copied()
        };
        if specifier.starts_with('.') {
            return find(join(&[folder(from), specifier]));
        }
        for Alias {
            folder,
            base,
            paths,
        } in aliases
        {
            let inside = from.strip_prefix(&**folder);
            if folder != "." && !inside.is_some_and(|rest| rest.starts_with('/')) {
                continue;
            }
            for (pattern, targets) in paths {
                let part = match pattern.split_once('*') {
                    None if *pattern == specifier => "",
                    None => continue,
                    Some((prefix, suffix)) => {
                        let rest = specifier.strip_prefix(prefix);
                        let Some(part) = rest.and_then(|rest| rest.strip_suffix(suffix)) else {
                            continue;
                        };
                        part
                    }
                };
                let targets = targets.iter();
                let mut paths =
                    targets.map(|target| join(&[folder, base, &target.replacen('*', part, 1)]));
                if let Some(found) = paths.find_map(find) {
                    return Some(found);
                }
            }
        }
        // SvelteKit defines this alias without configuration.
        let path = specifier.strip_prefix("$lib/")?;
        if !from.ends_with(".svelte") {
            return None;
        }
        let parts: Vec<_> = from.split('/').collect();
        let src = parts[..parts.len() - 1]
            .iter()
            .rposition(|part| *part == "src")?;
        find(join(&[&parts[..=src].join("/"), "lib", path]))
    }

    fn exported(&self, module: usize, name: &Name, visited: &mut HashSet<usize>) -> Option<Id> {
        if !visited.insert(module) {
            return None;
        }
        let module = &self.list[module];
        if let Some(value) = module.exports.get(name) {
            return *value;
        }
        if &**name == "default" {
            return None;
        }
        let stars = module.stars.iter();
        let mut hits = stars.filter_map(|star| self.exported(*star, name, visited));
        // Two different exports with one name are ambiguous.
        let first = hits.next();
        first.filter(|_| hits.next().is_none())
    }

    pub fn resolve(&self, id: Option<Id>) -> Option<Found> {
        self.follow(id, &mut HashSet::new())
    }

    fn follow(&self, mut next: Option<Id>, seen: &mut HashSet<Id>) -> Option<Found> {
        let tree = &self.tree;
        loop {
            let id = next.filter(|id| seen.insert(*id))?;
            let here = Some(Found {
                node: id,
                member: None,
            });
            next = match &*tree[id].kind {
                "JSXIdentifier" | "Identifier" => {
                    self.lookup(tree[id].scope, tree.text(id, "name")?)
                }
                "Reference" => {
                    let name = tree.text(id, "name")?;
                    match tree[id].target {
                        Some(target) if &**name != "*" => {
                            self.exported(target, name, &mut HashSet::new())
                        }
                        _ => return here,
                    }
                }
                "JSXMemberExpression" | "MemberExpression" => {
                    let object = self.follow(tree.child(id, "object"), seen);
                    let whole = object.filter(|found| {
                        found.member.is_none()
                            && &*tree[found.node].kind == "Reference"
                            && tree
                                .text(found.node, "name")
                                .is_some_and(|name| &**name == "*")
                    });
                    let (Some(whole), Value::Null | Value::Bool(false)) =
                        (whole, tree.get(id, "computed"))
                    else {
                        return here;
                    };
                    let name = tree.text(tree.child(id, "property")?, "name")?;
                    match tree[whole.node].target {
                        Some(target) => self.exported(target, name, &mut HashSet::new()),
                        None => {
                            return Some(Found {
                                node: whole.node,
                                member: Some(name.clone()),
                            })
                        }
                    }
                }
                "TSAsExpression"
                | "TSNonNullExpression"
                | "TSSatisfiesExpression"
                | "ParenthesizedExpression" => tree.child(id, "expression"),
                _ => return here,
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_are_normalized() {
        for (parts, expected) in [
            (vec![".", "./src/", "ui"], "src/ui"),
            (vec!["src/app", "../ui"], "src/ui"),
            (vec!["src", "../../x"], "../x"),
            (vec!["src", "./ui/"], "src/ui/"),
        ] {
            assert_eq!(join(&parts), expected);
        }
    }
}
