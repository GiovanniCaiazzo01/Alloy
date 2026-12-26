//! Components with their props, variants, tokens, consumers, stories and tests.
use super::{
    classes::{classes, inline, spelling},
    graph::route,
    modules::{files, folder, join, load, Element, Modules},
    sass::{Reference, Source},
    scan,
    styles::{json, list, text},
    tokens::{self, references, Tokens},
    tree::{node, Id, Name, Value},
};
use crate::{discover, quote};
use alloy_engine::JsonNode as Json;
use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write,
    path::Path,
    rc::Rc,
};

/// What `alloy analyze` was asked to show.
#[derive(Default)]
pub struct Query {
    json: bool,
    name: String,
    usage: String,
}

impl Query {
    /// Read the options. Other analyses have options that are unknown here.
    pub fn parse(args: &[String]) -> Option<Self> {
        let mut query = Self::default();
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            if arg == "--json" {
                query.json = true;
                continue;
            }
            let (flag, value) = match arg.split_once('=') {
                Some((flag, value)) => (flag, value),
                None => (
                    &**arg,
                    &**args.next().filter(|value| !value.starts_with('-'))?,
                ),
            };
            match flag {
                "--name" => query.name = value.into(),
                "--usage" => query.usage = value.into(),
                _ => return None,
            }
        }
        Some(query)
    }
}

/// A position in a file, in UTF-16 code units. Lines and columns start at 1.
#[derive(Clone, Default)]
pub struct Location {
    pub file: Rc<str>,
    pub start: usize,
    pub end: usize,
    pub line: usize,
    pub column: usize,
}

impl Location {
    pub fn address(&self) -> String {
        format!("{}:{}:{}", self.file, self.line, self.column)
    }

    pub fn json(&self) -> String {
        format!(
            r#""file":{},"start":{},"end":{},"line":{},"column":{}"#,
            quote(&self.file),
            self.start,
            self.end,
            self.line,
            self.column
        )
    }
}

/// A tag that uses a component, or the component named by a story file.
#[derive(Clone)]
struct Use {
    location: Location,
    /// The component around the tag, and the name in the tag.
    tag: Option<(Option<Name>, String)>,
}

/// The rule that connects a class to a token.
#[derive(Clone)]
pub enum Rule {
    Css(Source),
    Sass(Rc<Reference>),
}

pub struct Token {
    pub name: String,
    pub definitions: Vec<Source>,
    references: Vec<Rc<Reference>>,
    /// The first attribute that uses the token, and the rule it matches.
    pub attribute: Id,
    pub rule: Option<Rule>,
}

/// Values by name, in order of appearance.
#[derive(Default)]
pub struct Choices(Vec<(String, Vec<Value>)>);

impl Choices {
    fn add(&mut self, key: &str, value: Value) {
        let known = self.0.iter().position(|(name, _)| name == key);
        let index = known.unwrap_or_else(|| {
            self.0.push((key.into(), Vec::new()));
            self.0.len() - 1
        });
        let values = &mut self.0[index].1;
        if !values.contains(&value) {
            values.push(value);
        }
    }

    fn sort(&mut self) {
        for (_, values) in &mut self.0 {
            values.sort_by_cached_key(spelling);
        }
    }
}

/// What the source proves or suggests about a component.
#[derive(Default)]
pub struct Evidence {
    pub tokens: Vec<Token>,
    pub variants: Choices,
}

pub struct Component {
    /// The function, class or template.
    pub node: Id,
    pub name: String,
    pub definition: Location,
    /// Absent for templates, whose props are not read.
    props: Option<Vec<String>>,
    consumers: Vec<Use>,
    pub confirmed: Evidence,
    pub inferred: Evidence,
    observed: Choices,
    pub stories: Coverage,
    tests: Coverage,
    pub unknown: Vec<String>,
}

#[derive(Default)]
pub struct Coverage {
    confirmed: Vec<Use>,
    /// Files that only match by name.
    inferred: Vec<String>,
    pub status: &'static str,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Stories,
    Tests,
}

pub fn kind(file: &str) -> Option<Kind> {
    let name = file.rsplit('/').next().unwrap_or(file);
    let marked = |marks: [&str; 2]| {
        let mut parts = name.rsplit('.').skip(1);
        let last = parts.next();
        last.is_some_and(|part| marks.contains(&part)) && parts.next().is_some()
    };
    if marked(["story", "stories"]) {
        Some(Kind::Stories)
    } else if marked(["test", "spec"]) || file.split('/').rev().skip(1).any(|p| p == "__tests__") {
        Some(Kind::Tests)
    } else {
        None
    }
}

pub fn component_name(name: &str) -> bool {
    name.starts_with(char::is_uppercase)
}

pub struct Registry<'a> {
    pub modules: &'a Modules,
    tokens: &'a Tokens,
    /// First UTF-16 offset of each line.
    lines: Vec<Vec<usize>>,
    pub components: Vec<Component>,
    /// Component of each function, class or template.
    pub nodes: HashMap<Id, usize>,
    /// Files that were not analyzed completely, and why.
    pub incomplete: BTreeMap<String, String>,
}

pub fn registry(root: &Path, query: &Query) -> Result<String, String> {
    scan(root, |packages| {
        let mut modules = load(root, packages, false)?;
        let tokens = tokens::load(root, packages, &mut modules, false)?;
        let registry = Registry::new(packages, &mut modules, &tokens);
        let Registry {
            mut components,
            incomplete,
            ..
        } = registry;
        components.retain(|component| component.matches(query));
        sort(&mut components);
        if query.json {
            let components = list(components.iter().map(Component::json));
            let files = list(incomplete.keys().map(|file| quote(file)));
            let reasons = incomplete.iter();
            let reasons = reasons.map(|(file, why)| format!("{}:{}", quote(file), quote(why)));
            let reasons = reasons.collect::<Vec<_>>().join(",");
            return discover::reprint(&format!(
                r#"{{"version":1,"components":{components},"incomplete":{files},"reasons":{{{reasons}}}}}"#
            ))
            .map(|report| report + "\n");
        }
        let mut out = String::new();
        if components.is_empty() {
            // Nothing was found, which differs from knowing that nothing exists.
            out.push_str(if incomplete.is_empty() {
                "No matching components\n"
            } else {
                "No matching components found, but the search is incomplete\n"
            });
        }
        for component in &components {
            component.print(&mut out);
        }
        for (file, reason) in &incomplete {
            let _ = writeln!(out, "Incomplete analysis {file}: {reason}");
        }
        Ok(out)
    })
}

/// Order components by name, then by position.
pub fn sort<T: std::borrow::Borrow<Component>>(components: &mut [T]) {
    components.sort_by_cached_key(|component| {
        let component = component.borrow();
        (component.name.clone(), component.definition.address())
    });
}

fn lines(source: &str) -> Vec<usize> {
    let mut starts = vec![0];
    let mut offset = 0;
    let mut chars = source.chars().peekable();
    while let Some(c) = chars.next() {
        offset += c.len_utf16();
        let end = match c {
            '\r' => chars.peek() != Some(&'\n'),
            '\n' | '\u{2028}' | '\u{2029}' => true,
            _ => false,
        };
        if end {
            starts.push(offset);
        }
    }
    starts
}

impl<'a> Registry<'a> {
    /// Find every component and use.
    pub fn new(packages: &[&Json], modules: &'a mut Modules, tokens: &'a Tokens) -> Self {
        for file in files(packages, "storybook") {
            if kind(file).is_some() && !modules.has(file) {
                modules.skip(file, "unsupported file type");
            }
        }
        let modules = &*modules;
        let mut registry = Registry {
            lines: modules.list.iter().map(|m| lines(&m.source)).collect(),
            modules,
            tokens,
            components: Vec::new(),
            nodes: HashMap::new(),
            incomplete: modules.incomplete.clone(),
        };
        for module in 0..modules.list.len() {
            registry.declare(module);
        }
        for module in 0..modules.list.len() {
            if let Some(reason) = registry.consume(module) {
                let file = modules.list[module].file.clone();
                registry.incomplete.entry(file).or_insert(reason);
            }
        }
        // Files without unresolved names can still be coverage candidates.
        let candidates = modules.list.iter().map(|module| &module.file);
        let mut candidates: Vec<_> = candidates.chain(modules.incomplete.keys()).collect();
        candidates.retain(|file| kind(file).is_some());
        candidates.sort_unstable();
        for component in &mut registry.components {
            component.finish(&candidates, registry.incomplete.keys());
        }
        registry
    }

    pub fn locate(&self, id: Id) -> Location {
        let (Some((file, start, end)), Some(module)) =
            (self.modules.span(id), self.modules.tree[id].file)
        else {
            return Location::default();
        };
        let lines = &self.lines[module];
        let line = lines.partition_point(|first| *first <= start);
        Location {
            file: file.into(),
            start,
            end,
            line,
            column: start - lines[line - 1] + 1,
        }
    }

    fn add(&mut self, node: Id, name: &str, definition: Location, props: bool) -> usize {
        let mut component = Component {
            node,
            name: name.into(),
            definition,
            props: None,
            consumers: Vec::new(),
            confirmed: Evidence::default(),
            inferred: Evidence::default(),
            observed: Choices::default(),
            stories: Coverage::default(),
            tests: Coverage::default(),
            unknown: Vec::new(),
        };
        if props {
            component.read_props(self.modules, node);
        }
        self.components.push(component);
        self.nodes.insert(node, self.components.len() - 1);
        self.components.len() - 1
    }

    /// Find the components that a file declares.
    fn declare(&mut self, module: usize) {
        let modules = self.modules;
        let tree = &modules.tree;
        let file = &modules.list[module];
        if let Some(template) = file.template {
            if let Some(id) = tree.child(template, "id") {
                let name = tree.text(id, "name").map_or("", |name| name);
                let index = self.add(template, name, self.locate(id), false);
                for element in &file.elements {
                    self.components[index].link(modules, self.tokens, element);
                }
            }
            return;
        }
        // Default route functions can be anonymous or pass children through
        // without any markup.
        let default = route(&file.file).and_then(|route| {
            let found = modules.known(modules.default_export(module))?;
            let function = matches!(
                modules.kind(found),
                "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression"
            );
            (function && tree[found].file == Some(module)).then_some((found, route.layout))
        });
        if let Some((found, layout)) = default {
            let outer = tree[found]
                .parent
                .and_then(|parent| tree.child(parent, "id"));
            if let Some(id) = tree.child(found, "id").or(outer) {
                let name = tree.text(id, "name").map_or("", |name| name);
                self.add(found, name, self.locate(id), true);
            } else {
                let mut start = self.locate(found);
                start.end = start.start;
                self.add(found, if layout { "Layout" } else { "Page" }, start, true);
            }
        }
        for element in &file.elements {
            let Some((owner, id)) = element.node.and_then(|node| self.owner(node)) else {
                continue;
            };
            let index = match self.nodes.get(&owner) {
                Some(index) => *index,
                None => {
                    let name = tree.text(id, "name").map_or("", |name| name);
                    self.add(owner, name, self.locate(id), true)
                }
            };
            self.components[index].link(modules, self.tokens, element);
        }
    }

    /// The component around a tag, and the identifier that names it.
    pub fn owner(&self, element: Id) -> Option<(Id, Id)> {
        let tree = &self.modules.tree;
        let mut next = tree[element].parent;
        while let Some(id) = next {
            if self.nodes.contains_key(&id) {
                return Some((id, id));
            }
            next = tree[id].parent;
            let name = tree.child(id, "id");
            let Some(name) = name.filter(|name| {
                let name = tree.text(*name, "name");
                name.is_some_and(|name| component_name(name))
            }) else {
                continue;
            };
            match self.modules.kind(id) {
                "FunctionDeclaration" | "ClassDeclaration" => return Some((id, name)),
                "VariableDeclarator" => {
                    let value = tree.child(id, "init").filter(|value| {
                        matches!(
                            self.modules.kind(*value),
                            "ArrowFunctionExpression" | "FunctionExpression" | "CallExpression"
                        )
                    });
                    if let Some(value) = value {
                        return Some((value, name));
                    }
                }
                _ => {}
            }
        }
        None
    }

    /// Record the uses in a file. Returns why a story or test is incomplete.
    fn consume(&mut self, module: usize) -> Option<String> {
        let modules = self.modules;
        let tree = &modules.tree;
        let file = &modules.list[module];
        let kind = kind(&file.file);
        let mut incomplete = None;
        let subject = |id: Id| modules.known(Some(id));
        if kind == Some(Kind::Stories) {
            let meta = modules.known(modules.default_export(module));
            let meta = meta.filter(|id| modules.kind(*id) == "ObjectExpression");
            let meta = meta.and_then(|meta| {
                let mut properties = tree.list(meta, "properties").iter().filter_map(node);
                let property = properties.find(|property| {
                    let key = tree.child(*property, "key");
                    tree.get(*property, "computed") != &Value::Bool(true)
                        && key
                            .and_then(|key| tree.text(key, "name"))
                            .is_some_and(|name| &**name == "component")
                })?;
                modules.value(property)
            });
            if let Some(meta) = meta {
                let location = self.locate(meta);
                match subject(meta).and_then(|id| self.nodes.get(&id)) {
                    Some(index) => self.components[*index].stories.confirmed.push(Use {
                        location,
                        tag: None,
                    }),
                    None => incomplete = Some(self.unresolved(meta)),
                }
            }
        }
        for element in &file.elements {
            let Some(name) = element.name else { continue };
            let member = modules.kind(name) == "JSXMemberExpression";
            if !member && !tree.text(name, "name").is_some_and(|n| component_name(n)) {
                continue;
            }
            let location = self.locate(name);
            let Some(index) = subject(name).and_then(|id| self.nodes.get(&id)).copied() else {
                if kind.is_some() && incomplete.is_none() {
                    incomplete = Some(self.unresolved(name));
                }
                continue;
            };
            let range = &tree[name];
            let spelling = file.source[range.start..range.end].into();
            let item = Use {
                location,
                tag: Some((element.component.clone(), spelling)),
            };
            let props = self.props(element);
            let component = &mut self.components[index];
            match kind {
                Some(Kind::Stories) => component.stories.confirmed.push(item.clone()),
                Some(Kind::Tests) => component.tests.confirmed.push(item.clone()),
                None => {}
            }
            component.consumers.push(item);
            for (key, value) in props {
                match value {
                    Ok(value) => component.observed.add(&key, value),
                    Err(place) => component.unknown.push(format!("dynamic prop at {place}")),
                }
            }
        }
        incomplete
    }

    /// Why a tag or story does not lead to an indexed component.
    fn unresolved(&self, id: Id) -> String {
        let tree = &self.modules.tree;
        let place = self.locate(id);
        let range = &tree[id];
        let file = range.file.map(|file| &self.modules.list[file].source);
        let name = file.map_or("", |source| &source[range.start..range.end]);
        let found = self.modules.known(Some(id));
        let source = found.and_then(|id| tree.text(id, "source"));
        let reason = match source {
            Some(source) => format!("{name} comes from {source}, which is not indexed"),
            None => format!("{name} is not a known component"),
        };
        format!("{reason} (line {}, column {})", place.line, place.column)
    }

    /// Props given by a tag, or the address of one that is only known at run time.
    fn props(&self, element: &Element) -> Vec<(String, Result<Value, String>)> {
        let (modules, tree) = (self.modules, &self.modules.tree);
        let Some(node) = element.node else {
            // Templates expose only class and style attributes.
            let attributes = element.attributes.iter();
            return attributes
                .filter_map(|(name, value)| {
                    let found = if modules.kind(*value) == "Literal" {
                        Ok(observed(tree.get(*value, "value"))?)
                    } else {
                        Err(self.locate(*value).address())
                    };
                    Some((name.to_string(), found))
                })
                .collect();
        };
        let mut props = Vec::new();
        for attribute in tree.list(node, "attributes").iter().filter_map(self::node) {
            let dynamic = || Err(self.locate(attribute).address());
            let key = tree.child(attribute, "name").map(|name| {
                let range = &tree[name];
                let file = range.file.map(|file| &self.modules.list[file].source);
                file.map_or("", |source| &source[range.start..range.end])
            });
            let Some(key) = key else {
                props.push((String::new(), dynamic()));
                continue;
            };
            let Some(value) = tree.child(attribute, "value") else {
                props.push((key.into(), Ok(Value::Bool(true))));
                continue;
            };
            let value = tree.child(value, "expression").unwrap_or(value);
            match modules.literal(Some(value)) {
                None => props.push((key.into(), dynamic())),
                Some(value) => {
                    props.extend(observed(value).map(|value| (key.into(), Ok(value))));
                }
            }
        }
        props
    }
}

fn observed(value: &Value) -> Option<Value> {
    matches!(value, Value::Text(_) | Value::Bool(_) | Value::Number(_)).then(|| value.clone())
}

impl Component {
    /// Read prop names and finite unions from the first parameter.
    fn read_props(&mut self, modules: &Modules, function: Id) {
        let tree = &modules.tree;
        let parameter = tree.list(function, "params").first().and_then(node);
        let mut names = Vec::new();
        let field_name = |field: Id| {
            let key = tree.child(field, "key")?;
            let name = tree.text(key, "name").map(|name| name.to_string());
            name.or_else(|| spelling(tree.get(key, "value")))
        };
        let nodes = |id: Option<Id>, key| {
            let list = id.map_or(&[][..], |id| tree.list(id, key));
            list.iter().filter_map(node).collect::<Vec<_>>()
        };
        for property in nodes(parameter, "properties") {
            match modules.key(property) {
                Some(name) => names.push(name),
                None => self.unknown.push("spread props".into()),
            }
        }
        let annotation = |id: Id| tree.child(id, "typeAnnotation");
        let mut kind = parameter.and_then(annotation).and_then(annotation);
        if let Some(reference) = kind.filter(|id| modules.kind(*id) == "TSTypeReference") {
            let wanted = tree.child(reference, "typeName");
            let wanted = wanted.and_then(|id| tree.text(id, "name"));
            let program = tree[function].file.and_then(|f| modules.list[f].program);
            let mut statements = nodes(program, "body").into_iter();
            let declaration = statements.find_map(|statement| {
                let found = tree.child(statement, "declaration").unwrap_or(statement);
                let name = tree.child(found, "id").and_then(|id| tree.text(id, "name"));
                let types = ["TSInterfaceDeclaration", "TSTypeAliasDeclaration"];
                (types.contains(&modules.kind(found)) && name.is_some() && name == wanted)
                    .then_some(found)
            });
            kind = declaration.and_then(|id| annotation(id).or(tree.child(id, "body")));
        }
        let mut fields = nodes(kind, "members");
        if fields.is_empty() {
            fields = nodes(kind, "body");
        }
        for field in fields {
            if modules.kind(field) != "TSPropertySignature"
                || tree.get(field, "computed") == &Value::Bool(true)
            {
                continue;
            }
            let Some(name) = field_name(field) else {
                continue;
            };
            names.push(name.clone());
            let union = annotation(field).and_then(annotation);
            let union = union.filter(|id| modules.kind(*id) == "TSUnionType");
            let choices: Option<Vec<_>> = nodes(union, "types")
                .into_iter()
                .map(|item| tree.text(tree.child(item, "literal")?, "value").cloned())
                .collect();
            for choice in choices.unwrap_or_default() {
                self.confirmed.variants.add(&name, Value::Text(choice));
            }
        }
        names.sort_unstable();
        names.dedup();
        if parameter.is_some() && names.is_empty() {
            self.unknown.push("props".into());
        }
        self.props = Some(names);
    }

    /// Connect the class and style attributes of one element to tokens.
    fn link(&mut self, modules: &Modules, tokens: &Tokens, element: &Element) {
        for (attribute, expression) in &element.attributes {
            let site = modules.attribute(*expression);
            let unknown = match &**attribute {
                "style" => {
                    let found = inline(modules, *expression);
                    for (_, value) in &found.properties {
                        if let Value::Text(value) = value {
                            self.references(tokens, value, site);
                        }
                    }
                    found.unknown
                }
                "class" | "className" => {
                    if let Some(names) = module_class(modules, tokens, *expression) {
                        for (name, source) in names {
                            let rule = Some(Rule::Css(source.clone()));
                            self.token(tokens, false, name, None, rule, site);
                        }
                        continue;
                    }
                    self.classes(modules, tokens, *expression, site)
                }
                _ => continue,
            };
            if unknown {
                self.unknown.push(format!("dynamic {attribute}"));
            }
        }
    }

    fn references(&mut self, tokens: &Tokens, value: &str, site: Id) {
        for name in references(value) {
            self.token(tokens, true, name, None, None, site);
        }
    }

    fn classes(&mut self, modules: &Modules, tokens: &Tokens, expression: Id, site: Id) -> bool {
        let found = classes(modules, expression);
        for (axis, choice) in found.choices {
            let choice = Value::Text(choice.into());
            self.confirmed.variants.add(&axis, choice);
        }
        for (axis, choices) in found.maps {
            for choice in choices {
                self.inferred
                    .variants
                    .add(&axis, Value::Text(choice.into()));
            }
        }
        let file = modules.tree[expression].file;
        let file = file.map(|file| &*modules.list[file].file);
        for class in found.origins.iter().flat_map(|origin| &origin.tokens) {
            self.references(tokens, class, site);
            for item in tokens.rules.get(class).into_iter().flatten() {
                if item.reference.scoped && Some(&*item.reference.file) != file {
                    continue;
                }
                match &item.name {
                    None => self.unknown.push("dynamic style".into()),
                    Some(name) if name.starts_with('$') && item.definition.is_none() => {
                        self.unknown.push(format!("definition of {name}"));
                    }
                    Some(name) => {
                        let definition = item.definition.as_ref();
                        let rule = Some(Rule::Sass(item.reference.clone()));
                        self.token(tokens, false, name, definition, rule, site);
                    }
                }
            }
            for (name, source) in tokens.selectors.get(class).into_iter().flatten() {
                let rule = Some(Rule::Css(source.clone()));
                self.token(tokens, false, name, None, rule, site);
            }
        }
        found.unknown
    }

    fn token(
        &mut self,
        tokens: &Tokens,
        confirmed: bool,
        name: &str,
        definition: Option<&Source>,
        rule: Option<Rule>,
        site: Id,
    ) {
        let group = if confirmed {
            &mut self.confirmed
        } else {
            &mut self.inferred
        };
        let known = group.tokens.iter().position(|token| {
            token.name == name && definition.is_none_or(|d| token.definitions.contains(d))
        });
        let index = known.unwrap_or_else(|| {
            let definitions = match definition {
                Some(definition) => vec![definition.clone()],
                None => tokens.definitions.get(name).cloned().unwrap_or_default(),
            };
            if definitions.is_empty() {
                self.unknown.push(format!("definition of {name}"));
            }
            group.tokens.push(Token {
                name: name.into(),
                definitions,
                references: Vec::new(),
                attribute: site,
                rule: rule.clone(),
            });
            group.tokens.len() - 1
        });
        if let Some(Rule::Sass(reference)) = rule {
            let references = &mut group.tokens[index].references;
            if !references.iter().any(|known| Rc::ptr_eq(known, &reference)) {
                references.push(reference);
            }
        }
    }

    /// Complete the evidence once every file has been read.
    fn finish<'a>(
        &mut self,
        candidates: &[&String],
        incomplete: impl Iterator<Item = &'a String> + Clone,
    ) {
        let name = self.name.to_lowercase();
        for (group, label, wanted) in [
            (&mut self.stories, "stories", Kind::Stories),
            (&mut self.tests, "tests", Kind::Tests),
        ] {
            group.inferred = candidates
                .iter()
                .filter(|file| {
                    let base = file.rsplit('/').next().unwrap_or(file);
                    let stem = base.split('.').next().unwrap_or(base);
                    let mut direct = group.confirmed.iter();
                    kind(file) == Some(wanted)
                        && !direct.any(|item| *item.location.file == ***file)
                        && stem.to_lowercase() == name
                })
                .map(|file| file.to_string())
                .collect();
            group.status = if !group.confirmed.is_empty() {
                "present"
            } else if !group.inferred.is_empty()
                || incomplete.clone().any(|file| kind(file) == Some(wanted))
            {
                "unknown"
            } else {
                "missing"
            };
            if group.status == "unknown" {
                self.unknown.push(label.into());
            }
        }
        for uses in [
            &mut self.consumers,
            &mut self.stories.confirmed,
            &mut self.tests.confirmed,
        ] {
            uses.sort_by_cached_key(|item| (item.location.file.clone(), item.location.start));
        }
        let mut seen = std::collections::HashSet::new();
        self.unknown.retain(|reason| seen.insert(reason.clone()));
        self.confirmed.variants.sort();
        self.inferred.variants.sort();
        self.observed.sort();
    }

    fn matches(&self, query: &Query) -> bool {
        let contains = |text: &str, part: &str| text.to_lowercase().contains(&part.to_lowercase());
        let usage = &query.usage;
        let used = |item: &Use| {
            let Location { file, line, .. } = &item.location;
            if usage.contains(':') {
                return *usage == item.location.address() || *usage == format!("{file}:{line}");
            }
            let tag = item.tag.as_ref();
            contains(file, usage)
                || tag.is_some_and(|(component, name)| {
                    contains(name, usage) || component.as_ref().is_some_and(|c| contains(c, usage))
                })
        };
        (query.name.is_empty() || contains(&self.name, &query.name))
            && (usage.is_empty() || self.consumers.iter().any(used))
    }

    fn json(&self) -> String {
        let props = self.props.as_ref().map_or(String::new(), |props| {
            format!(r#","props":{}"#, list(props.iter().map(|p| quote(p))))
        });
        let uses = |items: &[Use]| list(items.iter().map(Use::json));
        let files = |files: &[String]| list(files.iter().map(|file| quote(file)));
        format!(
            r#"{{"name":{},"coverage":{{"stories":"{}","tests":"{}"}},"confirmed":{{"definition":{{{}}},"consumers":{},"stories":{},"tests":{},"tokens":{},"variants":{}{props}}},"inferred":{{"tokens":{},"variants":{},"stories":{},"tests":{}}},"observed":{{"props":{}}},"unknown":{}}}"#,
            quote(&self.name),
            self.stories.status,
            self.tests.status,
            self.definition.json(),
            uses(&self.consumers),
            uses(&self.stories.confirmed),
            uses(&self.tests.confirmed),
            list(self.confirmed.tokens.iter().map(Token::json)),
            self.confirmed.variants.json(),
            list(self.inferred.tokens.iter().map(Token::json)),
            self.inferred.variants.json(),
            files(&self.stories.inferred),
            files(&self.tests.inferred),
            self.observed.json(),
            list(self.unknown.iter().map(|reason| quote(reason))),
        )
    }

    fn print(&self, out: &mut String) {
        let mut line = |text: String| {
            out.push_str(&text);
            out.push('\n');
        };
        line(format!("{} {}", self.name, self.definition.address()));
        line(format!(
            "  coverage stories {} tests {}",
            self.stories.status, self.tests.status
        ));
        line("  confirmed".into());
        for (label, uses) in [
            ("consumers", &self.consumers),
            ("stories", &self.stories.confirmed),
            ("tests", &self.tests.confirmed),
        ] {
            for item in uses {
                let name = item.tag.as_ref();
                let name = name.map_or(String::new(), |(_, name)| format!(" {name}"));
                line(format!("    {label} {}{name}", item.location.address()));
            }
        }
        self.confirmed.print(&mut line);
        for prop in self.props.iter().flatten() {
            line(format!("    props {prop}"));
        }
        line("  inferred".into());
        self.inferred.print(&mut line);
        for (label, files) in [
            ("stories", &self.stories.inferred),
            ("tests", &self.tests.inferred),
        ] {
            for file in files {
                line(format!("    {label} {file}"));
            }
        }
        line("  observed".into());
        self.observed.print("props", &mut line);
        let unknown = if self.unknown.is_empty() {
            "none".into()
        } else {
            self.unknown.join(", ")
        };
        line(format!("  unknown {unknown}"));
    }
}

/// Tokens of a class that is imported from a CSS Module. Its source name must
/// never match ordinary selectors.
fn module_class<'a>(
    modules: &Modules,
    tokens: &'a Tokens,
    expression: Id,
) -> Option<&'a [(String, Source)]> {
    let tree = &modules.tree;
    if modules.kind(expression) != "MemberExpression" {
        return None;
    }
    let found = modules.resolve(tree.child(expression, "object"))?;
    let property = tree.child(expression, "property")?;
    let key = if tree.get(expression, "computed") == &Value::Bool(true) {
        match modules.literal(Some(property))? {
            Value::Text(key) => key,
            _ => return None,
        }
    } else {
        tree.text(property, "name")?
    };
    let default = found.member.is_none()
        && modules.kind(found.node) == "Reference"
        && &**tree.text(found.node, "name")? == "default";
    let source = tree.text(found.node, "source")?;
    if !default || !source.starts_with('.') || !source.ends_with(".module.css") {
        return None;
    }
    let importer = tree.text(found.node, "importer")?;
    let sheet = tokens.modules.get(&join(&[folder(importer), source]))?;
    Some(sheet.get(&**key).map_or(&[], Vec::as_slice))
}

impl Evidence {
    fn print(&self, line: &mut impl FnMut(String)) {
        for token in &self.tokens {
            let places = token.definitions.iter();
            let places: Vec<_> = places.map(|d| format!("{}@{}", d.file, d.start)).collect();
            line(format!("    token {} {}", token.name, places.join(", ")));
        }
        self.variants.print("variants", line);
    }
}

impl Choices {
    pub fn json(&self) -> String {
        let fields = self.0.iter().map(|(name, values)| {
            let values = list(values.iter().map(json));
            format!("{}:{values}", quote(name))
        });
        format!("{{{}}}", fields.collect::<Vec<_>>().join(","))
    }

    fn print(&self, label: &str, line: &mut impl FnMut(String)) {
        for (name, values) in &self.0 {
            let values: Vec<_> = values.iter().map(json).collect();
            line(format!("    {label} {name} {}", values.join(", ")));
        }
    }
}

impl Use {
    fn json(&self) -> String {
        let tag = self
            .tag
            .as_ref()
            .map_or(String::new(), |(component, name)| {
                let component = text(component.as_ref());
                format!(r#","component":{component},"name":{}"#, quote(name))
            });
        format!("{{{}{tag}}}", self.location.json())
    }
}

impl Token {
    fn json(&self) -> String {
        let definitions = list(self.definitions.iter().map(Source::json));
        let references = if self.references.is_empty() {
            String::new()
        } else {
            let items = self.references.iter().map(|reference| reference.json());
            format!(r#","references":{}"#, list(items))
        };
        format!(
            r#"{{"name":{},"definitions":{definitions}{references}}}"#,
            quote(&self.name)
        )
    }
}

impl Rule {
    pub fn json(&self) -> String {
        match self {
            Self::Css(source) => source.json(),
            Self::Sass(reference) => reference.json(),
        }
    }
}

impl Source {
    pub fn address(&self) -> String {
        format!("{}@{}", self.file, self.start)
    }

    pub fn json(&self) -> String {
        let place = self.place.map_or(String::new(), |(line, column)| {
            format!(r#","line":{line},"column":{column}"#)
        });
        format!(
            r#"{{"file":{},"byteStart":{},"byteEnd":{}{place}}}"#,
            quote(&self.file),
            self.start,
            self.end
        )
    }
}

impl Reference {
    fn json(&self) -> String {
        let (start, end) = self.selector;
        let value = self.value.map_or(String::new(), |(start, end)| {
            format!(r#","start":{start},"end":{end}"#)
        });
        format!(
            r#"{{"file":{},"scoped":{},"selector":{{"start":{start},"end":{end}}}{value}}}"#,
            quote(&self.file),
            self.scoped
        )
    }
}
