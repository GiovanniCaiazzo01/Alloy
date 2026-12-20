use super::{field, parse_json, Json, PathBuf, TOOLS};
use std::fmt::Write;
use std::process::Command;

pub(super) struct Workspace {
    root: PathBuf,
}

// JSON.stringify emits compact JSON. Escape it once for MCP text clients.
fn quote(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '\0'..='\x1f' => write!(out, "\\u{:04x}", c as u32).unwrap(),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

fn failure(message: &str) -> String {
    format!(r#"{{"isError":true,"content":[{{"type":"text","text":"{message}"}}]}}"#)
}

impl Workspace {
    pub(super) fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn scan(&self) -> Option<Json> {
        let output = Command::new(std::env::current_exe().ok()?)
            .arg("analyze")
            .arg(&self.root)
            .arg("--snapshot")
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        parse_json(std::str::from_utf8(&output.stdout).ok()?, 0).ok()
    }

    pub(super) fn call(&self, params: &Json) -> Option<String> {
        let name = field(params, "name")?;
        if !TOOLS.iter().any(|t| t.0 == name) {
            return None;
        }
        let mut search = Search::default();
        let mut id = None;
        let needs_id = matches!(name, "inspect_component" | "references" | "impact");
        let mut offset = 0;
        let mut limit = 20;
        if let Some(args) = params.find("arguments") {
            for (key, value) in args.object().ok()? {
                match key.text().ok()? {
                    "offset" => offset = value.raw.parse::<usize>().ok()?,
                    "limit" => limit = value.raw.parse::<usize>().ok()?,
                    "id" if needs_id => id = Some(value.text().ok()?),
                    key if name == "find_components" => {
                        let text = value.text().ok()?;
                        if text.chars().count() > 256 || text.contains(['/', '\\']) {
                            return None;
                        }
                        match key {
                            "query" => search.query = text.to_lowercase(),
                            "prop" => search.prop = text,
                            "token" => search.token = text,
                            _ => return None,
                        }
                    }
                    _ => return None,
                }
            }
        }
        if !(1..=50).contains(&limit) {
            return None;
        }
        if needs_id && (id?.is_empty() || id?.chars().count() > 8192) {
            return None;
        }
        let Some(index) = self.scan() else {
            return Some(failure("Workspace analysis failed"));
        };
        let components = index.find("reusable")?.array().ok()?;
        let rows = match name {
            "find_components" => {
                let ranked = search.rank(components);
                return Some(page(
                    ranked.iter().map(|(_, item)| item.as_str()),
                    offset,
                    limit,
                ));
            }
            "references" | "impact" => {
                let edges = reachable(index.find("graph")?, id?, name == "references")?;
                return Some(page(edges.into_iter(), offset, limit));
            }
            "inspect_component" => components
                .iter()
                .find(|c| field(c, "id") == id)?
                .find("facts")?
                .array()
                .ok()?,
            _ => index.find(name)?.array().ok()?,
        };
        Some(page(rows.iter().map(|r| r.raw.as_str()), offset, limit))
    }
}

fn page<'a>(rows: impl ExactSizeIterator<Item = &'a str>, offset: usize, limit: usize) -> String {
    let total = rows.len();
    let mut items = Vec::new();
    let mut bytes = 0;
    for row in rows.skip(offset).take(limit) {
        bytes += row.len();
        if bytes > 65536 {
            if items.is_empty() {
                return failure("Record exceeds the page byte limit");
            }
            break;
        }
        items.push(row);
    }
    let end = offset + items.len();
    let next = if end < total {
        end.to_string()
    } else {
        "null".into()
    };
    let data = format!(
        r#"{{"version":1,"items":[{}],"total":{total},"nextOffset":{next}}}"#,
        items.join(",")
    );
    format!(
        r#"{{"content":[{{"type":"text","text":{}}}],"structuredContent":{data}}}"#,
        quote(&data)
    )
}

#[derive(Default)]
struct Search<'a> {
    query: String,
    prop: &'a str,
    token: &'a str,
}

impl Search<'_> {
    fn rank(&self, components: &[Json]) -> Vec<(usize, String)> {
        let mut ranked = Vec::new();
        for entry in components {
            let name = field(entry, "name").unwrap().to_lowercase();
            let lexical = if self.query.is_empty() {
                0
            } else if name == self.query {
                4
            } else if name.starts_with(&self.query) {
                3
            } else if name.contains(&self.query) {
                2
            } else {
                continue;
            };
            let facts = entry.find("facts").unwrap().array().unwrap();
            let matches = |kind: &str, key: &str| {
                !key.is_empty()
                    && facts
                        .iter()
                        .any(|f| field(f, "kind") == Some(kind) && field(f, "name") == Some(key))
            };
            let prop = matches("prop", self.prop);
            let token = matches("token", self.token);
            if self.query.is_empty()
                && !(self.prop.is_empty() && self.token.is_empty() || prop || token)
            {
                continue;
            }
            let score = lexical + 3 * usize::from(prop) + 3 * usize::from(token);
            let raw = |key| &entry.find(key).unwrap().raw;
            let item = format!(
                r#"{{"id":{},"name":{},"source":{},"score":{score},"propMatch":{prop},"tokenMatch":{token}}}"#,
                raw("id"),
                raw("name"),
                raw("source")
            );
            ranked.push((score, item));
        }
        // Preserve the registry's name and source ordering on ties.
        ranked.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
        ranked
    }
}

// Breadth first, nearest evidence first. Visit each node once even in
// cycles, retaining each edge in diamonds without enumerating all paths.
fn reachable<'a>(graph: &'a Json, start: &'a str, reverse: bool) -> Option<Vec<&'a str>> {
    use std::collections::{HashMap, HashSet, VecDeque};
    if !graph
        .find("nodes")?
        .array()
        .ok()?
        .iter()
        .any(|n| n.text().ok() == Some(start))
    {
        return None;
    }
    let (origin, target) = if reverse {
        ("to", "from")
    } else {
        ("from", "to")
    };
    let mut links = HashMap::new();
    for edge in graph.find("edges")?.array().ok()? {
        links
            .entry(field(edge, origin)?)
            .or_insert_with(Vec::new)
            .push(edge);
    }
    let mut seen = HashSet::from([start]);
    let mut queue = VecDeque::from([start]);
    let mut rows = Vec::new();
    while let Some(node) = queue.pop_front() {
        if let Some(edges) = links.get(node) {
            for edge in edges {
                rows.push(edge.raw.as_str());
                let next = field(edge, target)?;
                if seen.insert(next) {
                    queue.push_back(next)
                }
            }
        }
    }
    Some(rows)
}
