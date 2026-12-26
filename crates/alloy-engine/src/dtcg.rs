//! Progressive DTCG Format and Resolver support.
use crate::json::{self, Kind, Node};
use alloc::{collections::BTreeMap, format, string::String, vec::Vec};

pub mod compiler;
mod expressions;

type Result<T> = core::result::Result<T, String>;

pub struct Resolver {
    root: Node,
    manifest: bool,
}

#[derive(Debug)]
pub struct Resolved {
    pub token_type: String,
    pub json: String,
}

#[derive(Debug)]
pub struct ResolvedExport {
    pub value: Resolved,
    pub warnings: Vec<String>,
}

fn encode(node: &Node) -> String {
    let mut out = String::new();
    node.write(&mut out);
    out
}

impl Resolver {
    pub fn from_tokens(source: &str) -> Result<Self> {
        let root = json::parse(source, 0)
            .map_err(|e| format!("{} at byte {}", e.message, e.span.start))?;
        Ok(Self {
            root,
            manifest: false,
        })
    }

    pub fn parse(source: &str) -> Result<Self> {
        let mut resolver = Self::from_tokens(source)?;
        if resolver.root.find("version").and_then(|n| n.text().ok()) != Some("2025.10") {
            return Err("unsupported resolver version, expected 2025.10".into());
        }
        resolver.manifest = true;
        Ok(resolver)
    }

    pub fn export(&self) -> String {
        encode(&self.root)
    }

    pub fn resolve(&self, context: &[(&str, &str)], path: &str) -> Result<Resolved> {
        let mut span = self.root.span;
        Ok(self.run(context, path, Tokens::default(), &mut span)?.value)
    }

    /// Evaluate Alloy extensions and return the resolved value and portability diagnostics.
    pub fn export_resolved(
        &self,
        context: &[(&str, &str)],
        path: &str,
        viewport_px: f64,
        format: &str,
    ) -> Result<ResolvedExport> {
        let tokens = Tokens {
            viewport: Some(viewport_px),
            ..Tokens::default()
        };
        let mut span = self.root.span;
        let mut out = self.run(context, path, tokens, &mut span)?;
        if format != "dtcg" {
            out.warnings.push(format!(
                "unsupported format {format}, returning DTCG value JSON"
            ));
        }
        Ok(out)
    }

    fn run<'a>(
        &'a self,
        context: &[(&str, &str)],
        path: &str,
        mut tokens: Tokens<'a>,
        span: &mut crate::Span,
    ) -> Result<ResolvedExport> {
        let result = self
            .select(context, &mut tokens)
            .and_then(|()| tokens.lookup(path, &mut Vec::new(), 0));
        if let Some(at) = tokens.at {
            *span = at;
        }
        let (ty, value) = result?;
        Ok(ResolvedExport {
            warnings: tokens.warnings,
            value: Resolved {
                token_type: ty,
                json: encode(&value),
            },
        })
    }

    /// Resolve a snapshot in path order, retaining the winning token objects' byte ranges.
    pub fn snapshot(
        &self,
        context: &[(&str, &str)],
    ) -> Result<BTreeMap<String, (crate::Span, Resolved)>> {
        let mut tokens = Tokens::default();
        self.select(context, &mut tokens)?;
        let mut snapshot = BTreeMap::new();
        for path in tokens.definitions.keys().cloned().collect::<Vec<_>>() {
            let span = tokens.definitions[&path].1.span;
            tokens.expanded_bytes = 0;
            let (token_type, value) = tokens.lookup(&path, &mut Vec::new(), 0)?;
            snapshot.insert(
                path,
                (
                    span,
                    Resolved {
                        token_type,
                        json: encode(&value),
                    },
                ),
            );
        }
        Ok(snapshot)
    }

    /// Winning authored $value ranges before alias expansion, including cycles.
    pub fn selected_values(&self, context: &[(&str, &str)]) -> Result<Vec<(String, crate::Span)>> {
        let mut tokens = Tokens::default();
        self.select(context, &mut tokens)?;
        Ok(tokens
            .definitions
            .into_iter()
            .map(|(path, (_, token))| (path, token.find("$value").unwrap().span))
            .collect())
    }

    /// Modifiers in resolution order with their contexts and default, as JSON.
    fn axes(&self) -> Vec<String> {
        let entries = self
            .root
            .find("resolutionOrder")
            .and_then(|n| n.array().ok());
        entries
            .filter(|_| self.manifest)
            .unwrap_or_default()
            .iter()
            .filter_map(|entry| {
                let name = entry
                    .find("$ref")?
                    .text()
                    .ok()?
                    .strip_prefix("#/modifiers/")?;
                let (key, layer) = self
                    .root
                    .find("modifiers")?
                    .object()
                    .ok()?
                    .iter()
                    .find(|(key, _)| key.text().ok() == Some(name))?;
                let contexts = layer.find("contexts")?.object().ok()?;
                Some(format!(
                    r#"{{"name":{},"contexts":[{}],"default":{}}}"#,
                    key.raw,
                    contexts
                        .iter()
                        .map(|(choice, _)| choice.raw.as_str())
                        .collect::<Vec<_>>()
                        .join(","),
                    layer.find("default").map_or("null", |n| &n.raw)
                ))
            })
            .collect()
    }

    fn select<'a>(&'a self, context: &[(&str, &str)], tokens: &mut Tokens<'a>) -> Result<()> {
        let mut selected = BTreeMap::new();
        for &(axis, choice) in context {
            if selected.insert(axis, choice).is_some() {
                return Err(format!("duplicate context {axis}"));
            }
        }
        if self.manifest {
            let order = self
                .root
                .find("resolutionOrder")
                .and_then(|n| n.array().ok())
                .ok_or("missing resolutionOrder array")?;
            for entry in order {
                tokens.at = Some(entry.span);
                let pointer = entry
                    .find("$ref")
                    .and_then(|n| n.text().ok())
                    .ok_or("unsupported inline entry in resolutionOrder, expected $ref")?;
                let (kind, name) = pointer
                    .strip_prefix("#/")
                    .and_then(|s| s.split_once('/'))
                    .ok_or_else(|| format!("unsupported reference {pointer}"))?;
                let layer = self
                    .root
                    .find(kind)
                    .and_then(|n| n.find(name))
                    .ok_or_else(|| format!("missing layer {pointer}"))?;
                let sources = match kind {
                    "sets" => layer
                        .find("sources")
                        .ok_or_else(|| format!("missing sources for {name}"))?,
                    "modifiers" => {
                        let default = layer
                            .find("default")
                            .map(Node::text)
                            .transpose()
                            .map_err(|_| format!("invalid default for {name}"))?;
                        let Some(choice) = selected.remove(name).or(default) else {
                            continue;
                        };
                        tokens.at = Some(layer.span);
                        layer
                            .find("contexts")
                            .and_then(|n| n.find(choice))
                            .ok_or_else(|| format!("unknown context {name}={choice}"))?
                    }
                    _ => return Err(format!("unsupported layer {pointer}")),
                };
                for source in sources
                    .array()
                    .map_err(|_| format!("expected source array for {name}"))?
                {
                    if let Some(reference) = source.find("$ref") {
                        tokens.at = Some(source.span);
                        return Err(format!(
                            "unsupported source reference {} in {name}",
                            reference.raw
                        ));
                    }
                    tokens.collect(source, "", None)?;
                }
            }
        } else {
            tokens.collect(&self.root, "", None)?;
        }
        tokens.at = None;
        if let Some(axis) = selected.keys().next() {
            return Err(format!("unknown context axis {axis}"));
        }
        Ok(())
    }
}

#[derive(Default)]
struct Tokens<'a> {
    definitions: BTreeMap<String, (Option<&'a str>, &'a Node)>,
    expanded_bytes: usize,
    viewport: Option<f64>,
    warnings: Vec<String>,
    /// Declaration in progress, or the failing one after an error.
    at: Option<crate::Span>,
}

impl<'a> Tokens<'a> {
    fn collect(&mut self, node: &'a Node, path: &str, parent: Option<&'a str>) -> Result<()> {
        self.at = Some(node.span);
        let fields = node
            .object()
            .map_err(|_| format!("expected group or token at {path}"))?;
        let ty = node
            .find("$type")
            .map(Node::text)
            .transpose()
            .map_err(|_| format!("invalid type at {path}"))?
            .or(parent);
        let token = node.find("$value");
        for (key, _) in fields {
            let name = key.text().unwrap();
            if matches!(
                name,
                "$type" | "$description" | "$deprecated" | "$extensions" | "$value" | "$schema"
            ) {
                continue;
            }
            if token.is_some()
                || (name.starts_with('$') && name != "$root")
                || name.is_empty()
                || name.contains(['.', '{', '}'])
            {
                self.at = Some(key.span);
                return Err(format!("unsupported field {name} at {path}"));
            }
        }
        if token.is_some() {
            self.definitions.insert(path.into(), (ty, node));
        } else {
            for (key, child) in fields {
                let name = key.text().unwrap();
                if name.starts_with('$') && name != "$root" {
                    continue;
                }
                let next = if path.is_empty() {
                    name.into()
                } else {
                    format!("{path}.{name}")
                };
                self.collect(child, &next, ty)?;
            }
        }
        Ok(())
    }

    fn lookup(
        &mut self,
        path: &str,
        stack: &mut Vec<String>,
        depth: usize,
    ) -> Result<(String, Node)> {
        let cycle = stack.iter().any(|name| name == path);
        stack.push(path.into());
        let outer = self.at;
        if let Some((_, token)) = self.definitions.get(path) {
            self.at = Some(token.span);
        }
        if cycle {
            return Err(format!("cycle: {}", stack.join(" -> ")));
        }

        let &(ty, token) = self
            .definitions
            .get(path)
            .ok_or_else(|| format!("missing value: {}", stack.join(" -> ")))?;
        let value = token.find("$value").unwrap();
        let alloy = self
            .viewport
            .and_then(|_| token.find("$extensions")?.find("alloy"));
        let expression = alloy.and_then(|a| a.find("expression"));
        // Charge every visit, including repeated aliases to the same subtree.
        self.expanded_bytes = self
            .expanded_bytes
            .saturating_add(value.raw.len() + alloy.map_or(0, |a| a.raw.len()));
        if self.expanded_bytes > 4 * 1024 * 1024 {
            return Err(format!("expansion budget exceeded at {path}"));
        }
        if let Some(category) = alloy.and_then(|a| a.find("category")) {
            let name = category
                .text()
                .ok()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| format!("invalid category at {path}"))?;
            self.warnings.push(format!(
                "{path}: Alloy category {name} omitted from DTCG value"
            ));
        }
        let result = if let Some(expr) = expression {
            self.warnings.push(format!(
                "{path}: Alloy expression flattened to a DTCG value"
            ));
            let ty = ty.ok_or_else(|| format!("missing expression type at {path}"))?;
            self.evaluate(expr, ty, stack, depth)
                .map_err(|e| format!("{path}: {e}"))?
        } else {
            self.expand(value, ty, stack, true, depth)?
        };
        stack.pop();
        self.at = outer;
        Ok(result)
    }

    fn expand(
        &mut self,
        value: &Node,
        ty: Option<&str>,
        stack: &mut Vec<String>,
        whole: bool,
        depth: usize,
    ) -> Result<(String, Node)> {
        let path = stack.join(" -> ");
        if depth >= 64 {
            return Err(format!("expansion depth exceeded at {path}"));
        }
        if value.raw == "null" {
            return Err(format!("missing value: {path}"));
        }
        if let Kind::Text(s) = &value.kind {
            if let Some(target) = s.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
                let (actual, resolved) = self.lookup(target, stack, depth + 1)?;
                if let Some(expected) = ty {
                    if actual != expected {
                        return Err(format!(
                            "{path} -> {target}: expected {expected}, found {actual}"
                        ));
                    }
                }
                return Ok((actual, resolved));
            }
        }

        if let Some(reference) = value.find("$ref") {
            let pointer = reference
                .text()
                .map_err(|_| format!("invalid reference at {path}"))?;
            let (prefix, suffix) = pointer
                .strip_prefix("#/")
                .and_then(|s| s.split_once("/$value"))
                .filter(|(_, s)| s.is_empty() || s.starts_with('/'))
                .ok_or_else(|| format!("unsupported reference {pointer} at {path}"))?;
            let target = prefix
                .split('/')
                .map(unescape)
                .collect::<Vec<_>>()
                .join(".");
            let (actual, resolved) = self.lookup(&target, stack, depth + 1)?;
            if suffix.is_empty() {
                if let Some(expected) = ty {
                    if actual != expected {
                        return Err(format!(
                            "{path} -> {pointer}: expected {expected}, found {actual}"
                        ));
                    }
                }
                return Ok((actual, resolved));
            }
            let mut part = &resolved;
            for segment in suffix.split('/').skip(1) {
                part = match &part.kind {
                    Kind::Array(items) => segment.parse::<usize>().ok().and_then(|i| items.get(i)),
                    _ => part.find(&unescape(segment)),
                }
                .ok_or_else(|| format!("missing value: {path} -> {pointer}"))?;
            }
            return checked(part, ty, whole, &path);
        }
        let mut result = value.clone();
        match &mut result.kind {
            Kind::Object(fields) => {
                for (key, item) in fields {
                    let name = key.text().unwrap();
                    if name == "$extensions" {
                        continue;
                    }
                    let expected = match (ty, name) {
                        (Some("border"), "width")
                        | (Some("shadow"), "offsetX" | "offsetY" | "blur" | "spread")
                        | (Some("typography"), "fontSize" | "letterSpacing") => Some("dimension"),
                        (Some("border"), "style") => Some("strokeStyle"),
                        (_, "color") => Some("color"),
                        (Some("dimension" | "duration"), "value")
                        | (_, "position" | "lineHeight") => Some("number"),
                        (Some("typography"), "fontFamily" | "fontWeight") => Some(name),
                        (Some("transition"), "duration" | "delay") => Some("duration"),
                        (Some("transition"), "timingFunction") => Some("cubicBezier"),
                        _ => None,
                    };
                    *item = self
                        .expand(item, expected, stack, false, depth + 1)
                        .map_err(|e| format!("{path}.{name}: {e}"))?
                        .1;
                }
            }
            Kind::Array(items) => {
                for item in items {
                    *item = self
                        .expand(item, ty.filter(|t| *t == "shadow"), stack, false, depth + 1)?
                        .1;
                }
            }
            _ => {}
        }
        checked(&result, ty, whole, &path)
    }
}

fn unescape(segment: &str) -> String {
    segment.replace("~1", "/").replace("~0", "~")
}

fn checked(value: &Node, ty: Option<&str>, whole: bool, path: &str) -> Result<(String, Node)> {
    let Some(ty) = ty else {
        if whole {
            return Err(format!("missing type: {path}"));
        }
        return Ok((String::new(), value.clone()));
    };
    let valid = match ty {
        "number" => expressions::number(value).is_ok(),
        "fontWeight" => value.text().is_ok() || value.raw.parse::<f64>().is_ok(),
        "fontFamily" => value.text().is_ok() || value.array().is_ok(),
        "gradient" => value.array().is_ok(),
        "cubicBezier" => value.array().is_ok_and(|points| {
            points.len() == 4
                && points.iter().enumerate().all(|(i, p)| {
                    expressions::number(p).is_ok_and(|n| i % 2 == 1 || (0.0..=1.0).contains(&n))
                })
        }),
        "shadow" | "strokeStyle" => {
            value.array().is_ok()
                || value.object().is_ok()
                || (ty == "strokeStyle" && value.text().is_ok())
        }
        "color" | "dimension" | "duration" | "typography" | "border" | "transition" => {
            value.object().is_ok()
        }
        _ => return Err(format!("unsupported type {ty} at {path}")),
    };
    if !valid {
        return Err(format!("{path}: expected {ty}, found {}", value.raw));
    }
    let required: &[&str] = match ty {
        "dimension" | "duration" => &["value", "unit"],
        "color" => &["colorSpace", "components"],
        "border" => &["width", "style", "color"],
        "transition" => &["duration", "delay", "timingFunction"],
        "typography" => &[
            "fontFamily",
            "fontSize",
            "fontWeight",
            "letterSpacing",
            "lineHeight",
        ],
        "shadow" if value.object().is_ok() => &["color", "offsetX", "offsetY", "blur", "spread"],
        _ => &[],
    };
    for key in required {
        if value.find(key).is_none() {
            return Err(format!("missing value: {path}.{key}"));
        }
    }
    if matches!(ty, "dimension" | "duration") {
        let unit = value.find("unit").and_then(|u| u.text().ok());
        if !matches!(
            (ty, unit),
            ("dimension", Some("px" | "rem")) | ("duration", Some("ms" | "s"))
        ) {
            return Err(format!("invalid {ty} unit at {path}"));
        }
        expressions::number(value.find("value").unwrap()).map_err(|e| format!("{path}: {e}"))?;
    }
    Ok((ty.into(), value.clone()))
}
