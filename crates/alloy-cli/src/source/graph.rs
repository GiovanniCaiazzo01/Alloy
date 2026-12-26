//! What depends on what: tokens, components, layouts and routes.
use super::{
    modules::{files, folder, load_with, packages, read, Modules, Parsed},
    registry::{component_name, kind, sort, Registry},
    styles::list,
    tokens::{self, Tokens},
    tree::Id,
};
use crate::quote;
use alloy_engine::{
    graph::{trace, Direction},
    parse_json, JsonNode as Json, Resolver,
};
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    path::Path,
};

/// The options of a graph query.
#[derive(Default)]
pub struct Query {
    /// Where to start, or nothing for the whole graph.
    start: Option<(String, Direction)>,
    pub tokens: Option<String>,
    context: Vec<String>,
    bind: Vec<String>,
}

impl Query {
    /// Read the options. Other analyses have options that are unknown here.
    pub fn parse(args: &[String]) -> Option<Self> {
        let mut query = Self::default();
        let mut args = args.iter();
        let mut modes = HashSet::new();
        while let Some(arg) = args.next() {
            if arg == "--json" {
                continue;
            }
            if arg == "--graph" {
                modes.insert("graph");
                continue;
            }
            let (flag, value) = match arg.split_once('=') {
                Some((flag, value)) => (flag, value),
                None => (&**arg, &**args.next()?),
            };
            // A CSS property starts with dashes, like an option.
            let node = arg.contains('=') || !value.starts_with('-');
            match flag {
                "--forward" => {
                    modes.insert("forward");
                    query.start = Some((value.into(), Direction::Forward));
                }
                "--reverse" => {
                    modes.insert("reverse");
                    query.start = Some((value.into(), Direction::Reverse));
                }
                "--tokens" if node => query.tokens = Some(value.into()),
                "--context" if node => query.context.push(value.into()),
                "--bind" if node => query.bind.push(value.into()),
                _ => return None,
            }
        }
        (modes.len() == 1).then_some(query)
    }

    /// The options that change the graph itself, rather than what is shown.
    pub fn theme(&self) -> String {
        format!("{:?}", (&self.tokens, &self.context, &self.bind))
    }
}

pub struct Route {
    /// The folder that holds all routes of the application.
    root: String,
    /// Layouts apply by folder, even to groups that are not in the URL.
    folder: String,
    /// The URL without the first slash.
    path: String,
    pub layout: bool,
}

/// The route or layout that a file declares.
pub fn route(file: &str) -> Option<Route> {
    let (path, extension) = file.rsplit_once('.')?;
    let parts: Vec<_> = path.split('/').collect();
    let (name, folders) = parts.split_last()?;
    let script = ["js", "jsx", "ts", "tsx"].contains(&extension);
    let nested = |end: usize, layout: bool| {
        let visible = folders[end..].iter();
        // Groups such as `(shop)` organize files only.
        let visible = visible.filter(|part| {
            !(part.is_empty() || part.len() > 2 && part.starts_with('(') && part.ends_with(')'))
        });
        Route {
            root: folders[..end].join("/"),
            folder: folder(file).into(),
            path: visible.copied().collect::<Vec<_>>().join("/"),
            layout,
        }
    };
    if script && ["page", "layout"].contains(name) {
        if let Some(app) = folders.iter().position(|part| *part == "app") {
            return Some(nested(app + 1, *name == "layout"));
        }
    }
    if extension == "svelte" && ["+page", "+layout"].contains(name) {
        let routes = folders
            .windows(2)
            .position(|pair| pair == ["src", "routes"])?;
        return Some(nested(routes + 2, *name == "+layout"));
    }
    let pages = folders.iter().position(|part| *part == "pages")?;
    let root = folders[..=pages].join("/");
    let name = parts[pages + 1..].join("/");
    if !script
        || name.is_empty()
        || name.starts_with("api/")
        || name == "_document"
        || name == "_error"
    {
        return None;
    }
    let path = match name.strip_suffix("index") {
        Some("") => "",
        Some(path) => path.strip_suffix('/').unwrap_or(&name),
        None => &name,
    };
    Some(Route {
        folder: root.clone(),
        root,
        path: path.into(),
        layout: name == "_app",
    })
}

/// Selected values of a DTCG file and the CSS properties they are bound to.
#[derive(Default)]
struct Theme {
    file: String,
    context: String,
    /// Path, source and the paths it refers to. An unsupported pointer has none.
    values: Vec<(String, String, Vec<Option<String>>)>,
    bindings: Vec<(String, String)>,
}

/// Token paths that a value refers to.
fn aliases(value: &Json, found: &mut Vec<Option<String>>) {
    if let Ok(text) = value.text() {
        let inner = text.strip_prefix('{').and_then(|t| t.strip_suffix('}'));
        found.extend(inner.map(|path| Some(path.into())));
    } else if let Ok(fields) = value.object() {
        if let Some(pointer) = value.find("$ref") {
            found.push(pointer.text().ok().and_then(pointed));
        } else {
            for (_, value) in fields {
                aliases(value, found);
            }
        }
    } else if let Ok(items) = value.array() {
        for item in items {
            aliases(item, found);
        }
    }
}

/// The token in a pointer such as `#/color/red/$value`.
fn pointed(pointer: &str) -> Option<String> {
    let path = pointer.strip_prefix("#/")?;
    let mut ends = path.match_indices("/$value").map(|(at, _)| at);
    let end = ends.find(|end| {
        let rest = &path[end + "/$value".len()..];
        *end > 0 && (rest.is_empty() || rest.starts_with('/'))
    })?;
    let parts = path[..end].split('/');
    let parts = parts.map(|part| part.replace("~1", "/").replace("~0", "~"));
    Some(parts.collect::<Vec<_>>().join("."))
}

fn theme(root: &Path, packages: &[&Json], query: &Query) -> Result<Theme, String> {
    let mut theme = Theme::default();
    let Some(file) = &query.tokens else {
        if query.context.is_empty() && query.bind.is_empty() {
            return Ok(theme);
        }
        return Err("Expected a discovered --tokens JSON file".into());
    };
    if !files(packages, "jsonFiles").contains(&&**file) {
        return Err("Expected a discovered --tokens JSON file".into());
    }
    let input = read(root, file)?;
    let failed = |error: alloy_engine::Error| format!("{file}: {}", error.message);
    let json = parse_json(&input, 0).map_err(failed)?;
    let version = json.find("version").and_then(|version| version.text().ok());
    let resolver = if version == Some("2025.10") {
        Resolver::parse(&input)
    } else {
        Resolver::from_tokens(&input)
    }
    .map_err(|error| format!("{file}: {error}"))?;
    let mut context: Vec<_> = query.context.iter().map(|item| &**item).collect();
    let choices = context.iter().map(|item| item.split_once('='));
    let choices: Option<Vec<_>> = choices.collect();
    let choices = choices.ok_or("expected axis=choice")?;
    let values = resolver.selected_values(&choices);
    for (path, span) in values.map_err(|error| format!("{file}: {error}"))? {
        let value = parse_json(&input[span.start..span.end], 0).map_err(failed)?;
        let mut found = Vec::new();
        aliases(&value, &mut found);
        let source = format!(
            r#"{{"file":{},"byteStart":{},"byteEnd":{}}}"#,
            quote(file),
            span.start,
            span.end
        );
        theme.values.push((path, source, found));
    }
    for entry in &query.bind {
        let bound = entry.rsplit_once('=').filter(|(path, name)| {
            let words = name.strip_prefix("--").unwrap_or("");
            !path.is_empty() && !words.is_empty() && words.chars().all(super::sass::word)
        });
        let known = |name: &str| theme.bindings.iter().any(|(known, _)| known == name);
        let Some((path, name)) = bound.filter(|(_, name)| !known(name)) else {
            return Err("Expected a unique path=--property binding".into());
        };
        theme.bindings.push((name.into(), path.into()));
    }
    context.sort_unstable();
    theme.context = if context.is_empty() {
        "default".into()
    } else {
        context.join(",")
    };
    theme.file.clone_from(file);
    Ok(theme)
}

struct Edge {
    from: String,
    to: String,
    kind: Cow<'static, str>,
    evidence: Cow<'static, str>,
    /// JSON of the first place and of every other one.
    sources: Vec<String>,
}

impl Edge {
    fn json(&self) -> String {
        let more = match &self.sources[1..] {
            [] => String::new(),
            more => format!(r#","additionalSources":[{}]"#, more.join(",")),
        };
        format!(
            r#"{{"from":{},"to":{},"type":"{}","source":{},"evidence":"{}"{more}}}"#,
            quote(&self.from),
            quote(&self.to),
            self.kind,
            self.sources[0],
            self.evidence
        )
    }
}

/// Something that was not understood, near a node when it is known.
struct Issue {
    node: Option<String>,
    source: Option<String>,
    reason: String,
}

impl Issue {
    fn json(&self) -> String {
        let node = self.node.as_ref();
        let node = node.map_or(String::new(), |node| format!(r#""node":{},"#, quote(node)));
        let source = self.source.as_ref();
        let source = source.map_or(String::new(), |source| format!(r#""source":{source},"#));
        format!(r#"{{{node}{source}"reason":{}}}"#, quote(&self.reason))
    }
}

#[derive(Default)]
pub struct Graph {
    nodes: Vec<String>,
    known: HashSet<String>,
    edges: Vec<Edge>,
    links: HashMap<(String, String, &'static str, &'static str), usize>,
    incomplete: Vec<Issue>,
}

const CONFIRMED: &str = "confirmed";
const INFERRED: &str = "inferred";

impl Graph {
    fn node(&mut self, name: &str) {
        if self.known.insert(name.into()) {
            self.nodes.push(name.into());
        }
    }

    fn link(
        &mut self,
        (from, to): (&str, &str),
        kind: &'static str,
        source: &str,
        evidence: &'static str,
    ) {
        self.node(from);
        self.node(to);
        let key = (from.into(), to.into(), kind, evidence);
        if let Some(index) = self.links.get(&key) {
            self.edges[*index].sources.push(source.into());
            return;
        }
        self.links.insert(key, self.edges.len());
        self.edges.push(Edge {
            from: from.into(),
            to: to.into(),
            kind: kind.into(),
            evidence: evidence.into(),
            sources: vec![source.into()],
        });
    }

    fn issue(&mut self, node: Option<&str>, source: &str, reason: impl Into<String>) {
        self.incomplete.push(Issue {
            node: node.map(String::from),
            source: Some(source.into()),
            reason: reason.into(),
        });
    }

    fn theme(&mut self, theme: &Theme) {
        let sources: HashMap<_, _> = theme.values.iter().map(|(p, s, _)| (p, s)).collect();
        for (path, source, references) in &theme.values {
            let id = format!("token:{path}");
            self.node(&id);
            for reference in references {
                let Some(reference) = reference else {
                    self.issue(Some(&id), source, "unsupported token pointer");
                    continue;
                };
                let from = format!("token:{reference}");
                self.link((&from, &id), "alias", source, CONFIRMED);
                if !sources.contains_key(reference) {
                    self.issue(Some(&id), source, format!("missing token {reference}"));
                }
            }
        }
        for (property, path) in &theme.bindings {
            let Some(source) = sources.get(path) else {
                let file = format!(r#"{{"file":{}}}"#, quote(&theme.file));
                self.issue(
                    Some(property),
                    &file,
                    format!("missing binding target {path}"),
                );
                continue;
            };
            let token = format!("token:{path}");
            let scoped = format!("context:{}:{token}", theme.context);
            self.link((&token, &scoped), "context", source, CONFIRMED);
            self.link((&scoped, property), "binds", source, "configured");
        }
    }

    fn build(registry: &Registry, tokens: &Tokens, theme: &Theme) -> Self {
        let mut graph = Self::default();
        for (source, reason) in &tokens.incomplete {
            graph.issue(None, &source.json(), reason);
        }
        for (file, reason) in &registry.incomplete {
            let source = format!(r#"{{"file":{}}}"#, quote(file));
            graph.issue(None, &source, format!("incomplete analysis: {reason}"));
        }
        graph.theme(theme);

        // Places that use each name, in order. The last one is reported.
        let mut references: Vec<(String, String)> = Vec::new();
        let mut positions: HashMap<String, usize> = HashMap::new();
        let mut refer = |name: &str, source: String| {
            if let Some(index) = positions.get(name) {
                references[*index].1 = source;
            } else {
                positions.insert(name.into(), references.len());
                references.push((name.into(), source));
            }
        };
        for binding in &tokens.bindings {
            graph.node(&binding.name);
            let (context, source) = (&binding.context, &binding.source);
            // Keep contexts local to each declaration. One shared "dark" node
            // would connect every primitive to every alias in dark mode.
            let scoped = !context.is_empty() && context != ":root";
            let id = if scoped {
                let (name, file) = (&binding.name, &source.file);
                format!("context:{context}:{name}@{file}:{}", source.start)
            } else {
                binding.name.clone()
            };
            for (name, source) in &binding.references {
                graph.link((name, &id), "alias", &source.json(), CONFIRMED);
                refer(name, source.json());
            }
            if scoped {
                graph.link((&id, &binding.name), "context", &source.json(), CONFIRMED);
            }
        }

        let mut ids: HashMap<Id, String> = HashMap::new();
        for component in &registry.components {
            let definition = &component.definition;
            if kind(&definition.file).is_some() {
                continue;
            }
            let id = format!("{}@{}", component.name, definition.address());
            ids.insert(component.node, id.clone());
            graph.node(&id);
            for (evidence, group) in [
                (CONFIRMED, &component.confirmed),
                (INFERRED, &component.inferred),
            ] {
                for token in &group.tokens {
                    let rule = token.rule.as_ref().map(|rule| rule.json());
                    let rule = rule.map(|rule| format!(r#","selectorReference":{rule}"#));
                    let site = registry.locate(token.attribute).json();
                    let site = format!("{{{site}{}}}", rule.unwrap_or_default());
                    match token.definitions.first() {
                        Some(definition) if token.name.starts_with('$') => {
                            let (file, start) = (&definition.file, definition.start);
                            let name = format!("{}@{file}:{start}", token.name);
                            graph.link((&name, &id), "uses", &site, evidence);
                        }
                        _ => {
                            graph.link((&token.name, &id), "uses", &site, evidence);
                            refer(&token.name, site);
                        }
                    }
                }
            }
            let source = format!("{{{}}}", definition.json());
            for reason in &component.unknown {
                if ["dynamic style", "dynamic class", "dynamic className"].contains(&&**reason) {
                    graph.issue(Some(&id), &source, reason);
                }
            }
        }
        for (name, source) in &references {
            let bound = theme.bindings.iter().any(|(property, _)| property == name);
            if !tokens.definitions.contains_key(name) && !bound {
                graph.issue(Some(name), source, "missing token definition");
            }
        }
        graph.composition(registry, &ids);
        graph
    }

    /// Connect components with their parents, layouts and routes.
    fn composition(&mut self, registry: &Registry, ids: &HashMap<Id, String>) {
        let modules = registry.modules;
        let mut layouts = HashMap::new();
        let mut pages = Vec::new();
        for (index, file) in modules.list.iter().enumerate() {
            if kind(&file.file).is_some() {
                continue;
            }
            for element in &file.elements {
                let Some(name) = element.name else { continue };
                let owner = match element.node {
                    None => file.template,
                    Some(node) => registry.owner(node).map(|(owner, _)| owner),
                };
                let parent = owner.and_then(|owner| ids.get(&owner));
                let child = modules.known(Some(name)).and_then(|id| ids.get(&id));
                let source = || format!("{{{}}}", registry.locate(name).json());
                match (child, parent) {
                    (Some(child), Some(parent)) => {
                        self.link((child, parent), "renders", &source(), CONFIRMED);
                    }
                    (None, Some(parent)) if names_component(modules, name) => {
                        self.issue(Some(parent), &source(), "unresolved component");
                    }
                    (Some(child), None) => {
                        self.issue(Some(child), &source(), "unknown consumer");
                    }
                    _ => {}
                }
            }
            let file = &file.file;
            let Some(route) = route(file) else { continue };
            let source = format!(r#"{{"file":{}}}"#, quote(file));
            let node = modules.known(modules.default_export(index));
            let Some((node, id)) = node.and_then(|node| Some((node, ids.get(&node)?))) else {
                self.issue(None, &source, "unresolved route export");
                continue;
            };
            let definition = &registry.components[registry.nodes[&node]].definition;
            // A shared component can be mounted in several layout trees. Keep
            // layouts on the file that mounts it.
            let (id, source) = if *definition.file == **file {
                (id.clone(), format!("{{{}}}", definition.json()))
            } else {
                let mount = format!("mount:{file}");
                self.link((id, &mount), "mount", &source, CONFIRMED);
                (mount, source)
            };
            if route.layout {
                layouts.insert(route.folder, (id, source));
            } else {
                pages.push((route, id, source));
            }
        }
        for (route, id, source) in &pages {
            let mut target = id;
            let mut place = &*route.folder;
            loop {
                if let Some((layout, source)) = layouts.get(place) {
                    self.link((layout, target), "layout", source, INFERRED);
                    target = layout;
                }
                if place == route.root || place == "." {
                    break;
                }
                place = folder(place);
            }
            let name = format!("route:/{}", route.path);
            self.link((id, &name), "route", source, INFERRED);
            let dynamic = route.path.split('/').any(|part| {
                let open = part.find('[');
                open.is_some_and(|open| part[open..].rfind(']').is_some_and(|end| end > 1))
            });
            if dynamic {
                self.issue(Some(&name), source, "unresolved dynamic route");
            }
        }
    }

    pub fn json(&self) -> String {
        format!(
            r#"{{"nodes":{},"edges":{},"incomplete":{}}}"#,
            list(self.nodes.iter().map(|node| quote(node))),
            list(self.edges.iter().map(Edge::json)),
            list(self.incomplete.iter().map(Issue::json))
        )
    }

    /// Read a graph that `json` wrote.
    pub fn parse(json: &str) -> Option<Self> {
        let json = parse_json(json, 0).ok()?;
        let text = |node: &Json, key: &str| Some(node.find(key)?.text().ok()?.to_string());
        let raw = |node: &Json, key: &str| Some(node.find(key)?.raw.clone());
        let list = |key: &str| json.find(key)?.array().ok();
        let nodes = list("nodes")?
            .iter()
            .map(|n| n.text().ok().map(String::from));
        let nodes: Vec<_> = nodes.collect::<Option<_>>()?;
        let edges = list("edges")?.iter().map(|edge| {
            let mut sources = vec![raw(edge, "source")?];
            if let Some(more) = edge.find("additionalSources") {
                sources.extend(more.array().ok()?.iter().map(|source| source.raw.clone()));
            }
            Some(Edge {
                from: text(edge, "from")?,
                to: text(edge, "to")?,
                kind: text(edge, "type")?.into(),
                evidence: text(edge, "evidence")?.into(),
                sources,
            })
        });
        let incomplete = list("incomplete")?.iter().map(|issue| {
            Some(Issue {
                node: text(issue, "node"),
                source: raw(issue, "source"),
                reason: text(issue, "reason")?,
            })
        });
        Some(Self {
            known: nodes.iter().cloned().collect(),
            nodes,
            edges: edges.collect::<Option<_>>()?,
            incomplete: incomplete.collect::<Option<_>>()?,
            links: HashMap::new(),
        })
    }

    /// Answer a query as compact JSON.
    pub fn report(&self, query: &Query) -> String {
        match &query.start {
            None => self.json(),
            Some((start, direction)) => self.trace(start, *direction),
        }
    }

    /// Nodes that are new, gone, or have other dependencies or gaps, as JSON.
    pub fn changes(&self, previous: &Self) -> String {
        fn facts(graph: &Graph) -> HashMap<&str, Vec<String>> {
            let mut facts: HashMap<_, Vec<_>> = HashMap::new();
            for edge in &graph.edges {
                facts.entry(&*edge.to).or_default().push(edge.json());
            }
            for issue in &graph.incomplete {
                if let Some(node) = &issue.node {
                    facts.entry(node).or_default().push(issue.json());
                }
            }
            facts
        }
        let (before, after) = (facts(previous), facts(self));
        let missing = |from: &Self, other: &Self| {
            let nodes = from
                .nodes
                .iter()
                .filter(|node| !other.known.contains(*node));
            list(nodes.map(|node| quote(node)))
        };
        let updated = self.nodes.iter().filter(|node| {
            let node = node.as_str();
            previous.known.contains(node) && before.get(node) != after.get(node)
        });
        format!(
            r#"{{"added":{},"removed":{},"updated":{}}}"#,
            missing(self, previous),
            missing(previous, self),
            list(updated.map(|node| quote(node)))
        )
    }

    fn trace(&self, start: &str, direction: Direction) -> String {
        let edges = self.edges.iter();
        let edges: Vec<_> = edges.map(|edge| (&*edge.from, &*edge.to)).collect();
        let found = trace(&edges, start, direction);
        let reached = |node: &str| node == start || found.reached.contains(&node);
        let issues = self.incomplete.iter();
        let issues = issues.filter(|issue| issue.node.as_deref().is_none_or(reached));
        let own = |reason: &str| {
            let (node, source) = (Some(start.into()), None);
            let reason = reason.into();
            Issue {
                node,
                source,
                reason,
            }
            .json()
        };
        let mut issues: Vec<_> = issues.map(Issue::json).collect();
        if !self.known.contains(start) {
            issues.push(own("unknown starting node"));
        }
        if found.limited {
            issues.push(own("path enumeration limit reached"));
        }
        let numbers = |paths: &[Vec<usize>]| {
            let path = |path: &Vec<usize>| list(path.iter().map(usize::to_string));
            list(paths.iter().map(path))
        };
        format!(
            r#"{{"start":{},"direction":"{}","consumers":{},"edges":{},"paths":{},"cycles":{},"incomplete":{}}}"#,
            quote(start),
            if direction == Direction::Forward {
                "forward"
            } else {
                "reverse"
            },
            list(found.reached.iter().map(|node| quote(node))),
            list(found.edges.iter().map(|index| self.edges[*index].json())),
            numbers(&found.paths),
            numbers(&found.cycles),
            list(issues.into_iter())
        )
    }
}

/// Whether a tag names a component rather than an HTML element.
fn names_component(modules: &Modules, tag: Id) -> bool {
    let name = modules.tree.text(tag, "name");
    modules.kind(tag) == "JSXMemberExpression" || name.is_some_and(|name| component_name(name))
}

/// Components and tokens that an editor can show before links are ready.
fn preview(registry: &mut Registry, tokens: &Tokens) -> String {
    let mut order: Vec<_> = registry.components.iter().collect();
    sort(&mut order);
    let components = order.iter().map(|component| {
        format!(
            r#"{{"kind":"component","name":{},"source":{{{}}},"variants":{},"inferred":{}}}"#,
            quote(&component.name),
            component.definition.json(),
            component.confirmed.variants.json(),
            component.inferred.variants.json()
        )
    });
    let bindings = tokens.bindings.iter().map(|binding| {
        let source = &binding.source;
        let revision = tokens.revisions.get(&*source.file);
        let revision = revision.map_or("", |revision| revision);
        let (line, column) = source.place.unwrap_or_default();
        let (value, start, end) = &binding.value;
        format!(
            r#"{{"kind":"token","name":{},"context":{},"range":{{"value":{},"revision":"{revision}","start":{start},"end":{end}}},"stylesheet":"{revision}","source":{{"file":{},"line":{line},"column":{column}}},"references":{}}}"#,
            quote(&binding.name),
            quote(&binding.context),
            quote(value),
            quote(&source.file),
            list(binding.references.iter().map(|(name, _)| quote(name)))
        )
    });
    list(components.chain(bindings))
}

/// Build the graph for an inventory. An `editor` first receives the components
/// and tokens. Files in `parsed` are not parsed again.
pub fn build(
    root: &Path,
    inventory: &Json,
    query: &Query,
    editor: Option<&(dyn Fn(&str) + Sync)>,
    parsed: Option<&mut Parsed>,
) -> Result<Graph, String> {
    let packages = &packages(inventory);
    let mut modules = load_with(root, packages, false, parsed)?;
    let tokens = tokens::load(root, packages, &mut modules, editor.is_some())?;
    let mut registry = Registry::new(packages, &mut modules, &tokens);
    let theme = theme(root, packages, query)?;
    if let Some(show) = editor {
        show(&preview(&mut registry, &tokens));
    }
    Ok(Graph::build(&registry, &tokens, &theme))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_declare_routes_and_layouts() {
        for (file, expected) in [
            ("app/page.tsx", Some(("app", "app", "", false))),
            (
                "web/app/(shop)/cart/page.jsx",
                Some(("web/app", "web/app/(shop)/cart", "cart", false)),
            ),
            ("app/x/layout.ts", Some(("app", "app/x", "x", true))),
            (
                "src/routes/a/+page.svelte",
                Some(("src/routes", "src/routes/a", "a", false)),
            ),
            ("pages/index.js", Some(("pages", "pages", "", false))),
            ("pages/a/index.js", Some(("pages", "pages", "a", false))),
            (
                "pages/reindex.js",
                Some(("pages", "pages", "reindex", false)),
            ),
            ("pages/_app.tsx", Some(("pages", "pages", "_app", true))),
            ("pages/api/x.ts", None),
            ("app/page.css", None),
            ("routes/+page.svelte", None),
        ] {
            let found = route(file);
            let found = found
                .as_ref()
                .map(|r| (&*r.root, &*r.folder, &*r.path, r.layout));
            assert_eq!(found, expected, "{file}");
        }
    }
}
