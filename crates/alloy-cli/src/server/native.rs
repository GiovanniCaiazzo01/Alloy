//! A CSS token snapshot built in Rust, for machines without Node.js.
//! It follows the shape of `analyze --graph`, so clients read both the same way.
//! Component and route analysis still needs Node.js and is reported as incomplete.
use super::hash::{hex, sha256};
use crate::quote;
use alloy_engine::{css::Index, parse_json, JsonNode as Json, Span};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read},
    path::Path,
};

#[derive(PartialEq)]
pub struct Snapshot {
    pub registry: String,
    pub graph: String,
}

/// Discovery runs in another process, so a file or one of its folders could be
/// replaced before this read. Open it once, then check what was opened.
fn read(root: &Path, file: &str) -> io::Result<Vec<u8>> {
    let changed = || io::Error::other("the file changed during indexing");
    // Windows canonical paths do not accept the forward slashes used by discovery.
    let mut path = root.canonicalize()?;
    path.extend(file.split('/'));
    // Checking first avoids blocking on a pipe or following a link.
    if !fs::symlink_metadata(&path)?.is_file() {
        return Err(changed());
    }
    let mut opened = File::open(&path)?;
    if path.canonicalize()? != path || !super::same_file(&opened.metadata()?, &path.metadata()?) {
        return Err(changed());
    }
    let mut data = Vec::new();
    opened.read_to_end(&mut data)?;
    Ok(data)
}

/// Editor positions: one-based lines, and columns counted in UTF-16 units.
struct Positions<'a> {
    text: &'a str,
    lines: Vec<usize>,
}

impl<'a> Positions<'a> {
    fn new(text: &'a str) -> Self {
        let bytes = text.as_bytes();
        let mut lines = vec![0];
        for (i, byte) in bytes.iter().enumerate() {
            if *byte == b'\n' || (*byte == b'\r' && bytes.get(i + 1) != Some(&b'\n')) {
                lines.push(i + 1);
            }
        }
        Self { text, lines }
    }

    fn at(&self, offset: usize) -> (usize, usize) {
        let line = self.lines.partition_point(|start| *start <= offset);
        let before = &self.text[self.lines[line - 1]..offset];
        (line, before.encode_utf16().count() + 1)
    }

    fn site(&self, file: &str, span: Span) -> String {
        let (line, column) = self.at(span.start);
        format!(
            r#"{{"file":{},"byteStart":{},"byteEnd":{},"line":{line},"column":{column}}}"#,
            quote(file),
            span.start,
            span.end
        )
    }
}

struct Edge {
    from: String,
    to: String,
    kind: &'static str,
    sources: Vec<String>,
}

#[derive(Default)]
struct Graph {
    nodes: Vec<String>,
    known: HashSet<String>,
    edges: Vec<Edge>,
    links: HashMap<(String, String, &'static str), usize>,
    incomplete: Vec<String>,
}

impl Graph {
    fn node(&mut self, name: &str) {
        if self.known.insert(name.into()) {
            self.nodes.push(name.into());
        }
    }

    fn link(&mut self, from: &str, to: &str, kind: &'static str, source: &str) {
        self.node(from);
        self.node(to);
        let key = (from.to_string(), to.to_string(), kind);
        if let Some(index) = self.links.get(&key) {
            self.edges[*index].sources.push(source.into());
            return;
        }
        self.links.insert(key, self.edges.len());
        self.edges.push(Edge {
            from: from.into(),
            to: to.into(),
            kind,
            sources: vec![source.into()],
        });
    }

    fn incomplete(&mut self, node: Option<&str>, source: &str, reason: &str) {
        let node = node.map_or(String::new(), |node| format!(r#""node":{},"#, quote(node)));
        self.incomplete.push(format!(
            r#"{{{node}"source":{source},"reason":{}}}"#,
            quote(reason)
        ));
    }

    fn json(&self) -> String {
        let nodes: Vec<_> = self.nodes.iter().map(|node| quote(node)).collect();
        let edges: Vec<_> = self
            .edges
            .iter()
            .map(|edge| {
                let more = match &edge.sources[1..] {
                    [] => String::new(),
                    more => format!(r#","additionalSources":[{}]"#, more.join(",")),
                };
                format!(
                    r#"{{"from":{},"to":{},"type":"{}","source":{},"evidence":"confirmed"{more}}}"#,
                    quote(&edge.from),
                    quote(&edge.to),
                    edge.kind,
                    edge.sources[0]
                )
            })
            .collect();
        format!(
            r#"{{"nodes":[{}],"edges":[{}],"incomplete":[{}]}}"#,
            nodes.join(","),
            edges.join(","),
            self.incomplete.join(",")
        )
    }
}

fn selector(context: &[&str]) -> String {
    let joined = context.join(" ");
    joined.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn files(package: &Json) -> Vec<&str> {
    let sources = package.find("styleSources").and_then(|s| s.array().ok());
    sources
        .into_iter()
        .flatten()
        .filter_map(|file| file.text().ok())
        .collect()
}

/// Index every stylesheet in the packages that discovery reported.
pub fn snapshot(root: &Path, discovery: &str) -> Result<Snapshot, String> {
    let discovery = parse_json(discovery, 0).map_err(|e| format!("{e:?}"))?;
    let packages = discovery.get("packages").and_then(|p| p.array());
    let packages = packages.map_err(|e| format!("{e:?}"))?;
    let mut graph = Graph::default();
    let mut registry = Vec::new();
    let mut references: Vec<(String, String)> = Vec::new();
    let mut seen = HashMap::new();
    let mut defined = HashSet::new();
    let mut sheets = Vec::new();
    let mut skipped = Vec::new();
    for package in discovery.find("workspace").into_iter().chain(packages) {
        let all = files(package);
        let css = all.iter().filter(|file| file.ends_with(".css"));
        sheets.extend(css.copied());
        let other = all.iter().filter(|file| !file.ends_with(".css")).count();
        if other > 0 {
            let folder = package.find("root").and_then(|r| r.text().ok());
            skipped.push((folder.unwrap_or("."), other));
        }
    }
    sheets.sort_unstable();
    for file in sheets {
        let data = read(root, file).map_err(|e| format!("{file}: {e}"))?;
        let revision = hex(&sha256(&data));
        let text = std::str::from_utf8(&data).map_err(|e| format!("{file}: {e}"))?;
        let positions = Positions::new(text);
        let mut index = Index::default();
        index.add("input.css", text);
        for error in &index.diagnostics {
            let site = positions.site(file, error.span);
            graph.incomplete(None, &site, error.message);
        }
        for token in index
            .declarations
            .iter()
            .filter(|d| d.name.starts_with("--"))
        {
            let context = selector(&token.context);
            let source = positions.site(file, token.span);
            let start = token.value.as_ptr() as usize - text.as_ptr() as usize;
            let (line, column) = positions.at(token.span.start);
            // References are in source order.
            let first = index
                .references
                .partition_point(|r| r.span.start < token.span.start);
            let uses: Vec<_> = index.references[first..]
                .iter()
                .take_while(|r| r.span.start < token.span.end)
                .collect();
            let names: Vec<_> = uses.iter().map(|r| quote(r.name)).collect();
            registry.push(format!(
                r#"{{"kind":"token","name":{name},"context":{},"range":{{"value":{},"revision":"{revision}","start":{start},"end":{}}},"stylesheet":"{revision}","source":{{"file":{},"line":{line},"column":{column}}},"references":[{}]}}"#,
                quote(&context),
                quote(token.value),
                start + token.value.len(),
                quote(file),
                names.join(","),
                name = quote(token.name),
            ));
            defined.insert(token.name.to_string());
            graph.node(token.name);
            // Keep a themed binding apart so that one dark value does not
            // connect every primitive to every alias declared in dark mode.
            let scoped = !context.is_empty() && context != ":root";
            let binding = if scoped {
                format!(
                    "context:{context}:{}@{file}:{}",
                    token.name, token.span.start
                )
            } else {
                token.name.to_string()
            };
            for reference in uses {
                let site = positions.site(file, reference.span);
                graph.link(reference.name, &binding, "alias", &site);
                let next = references.len();
                let place = *seen.entry(reference.name.to_string()).or_insert(next);
                if place == next {
                    references.push((reference.name.into(), site));
                } else {
                    references[place].1 = site;
                }
            }
            if scoped {
                graph.link(&binding, token.name, "context", &source);
            }
        }
    }
    for (name, site) in &references {
        if !defined.contains(name) {
            graph.incomplete(Some(name), site, "missing token definition");
        }
    }
    for (folder, count) in skipped {
        let source = format!(r#"{{"file":{}}}"#, quote(folder));
        let noun = if count == 1 {
            "file needs"
        } else {
            "files need"
        };
        let reason =
            format!("{count} source {noun} Node.js 24 or newer for component and route analysis");
        graph.incomplete(None, &source, &reason);
    }
    Ok(Snapshot {
        registry: format!("[{}]", registry.join(",")),
        graph: graph.json(),
    })
}
