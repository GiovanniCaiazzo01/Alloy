//! A language server for CSS custom properties over standard input and output.
//! It indexes the stylesheets of one workspace together with unsaved text.
use crate::{
    discover::{discover, Detail},
    quote,
    source::{
        lint::lint_css,
        modules::{files, packages},
        positions::Positions,
        styles::list,
        tokens::Tokens,
    },
    workspace_file,
};
use alloy_engine::{parse_json, JsonNode as Json};
use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write as _,
    io::{self, BufRead, Read, Write},
    path::PathBuf,
};

/// Zero-based line and UTF-16 column.
type Place = (usize, usize);

/// A JSON-RPC error code and message.
type Failure = (i32, String);

const INVALID: i32 = -32602;
const UNKNOWN: i32 = -32601;

/// An open file, which can differ from the one on disk.
struct Document {
    /// The spelling that the client uses.
    uri: String,
    version: i64,
    text: String,
}

/// One custom property name in a declaration or a `var()`.
struct Symbol {
    name: String,
    definition: bool,
    file: String,
    start: Place,
    end: Place,
    /// The whole declaration.
    text: String,
    /// Diagnostic for a name without a definition, as JSON.
    missing: Option<String>,
}

#[derive(Default)]
pub struct Server {
    root: PathBuf,
    /// The root folder as the client spells it, without a final slash.
    folder: String,
    /// Discovered stylesheets, and files that can use tokens but are not read.
    sheets: Vec<String>,
    others: Vec<String>,
    /// Open files by path in the workspace, or by URI outside it.
    open: BTreeMap<String, Document>,
    symbols: Vec<Symbol>,
    stopped: bool,
}

pub fn serve() -> io::Result<bool> {
    let mut input = io::stdin().lock();
    let mut server = Server::default();
    loop {
        let mut length = None;
        loop {
            let mut line = String::new();
            if input.read_line(&mut line)? == 0 {
                return Ok(true);
            }
            let line = line.trim_end();
            if line.is_empty() {
                break;
            }
            let header = line.split_once(':');
            if let Some((_, value)) =
                header.filter(|(k, _)| k.eq_ignore_ascii_case("content-length"))
            {
                length = value.trim().parse().ok();
            }
        }
        let length: u64 = length.ok_or_else(|| io::Error::other("Invalid Content-Length"))?;
        let mut body = Vec::new();
        input.by_ref().take(length).read_to_end(&mut body)?;
        let message = String::from_utf8(body).map_err(|error| error.to_string());
        let message = message.and_then(|text| parse_json(&text, 0).map_err(|e| e.message.into()));
        let message = match message {
            Ok(message) => message,
            Err(error) => {
                send(&format!(r#""id":null,{}"#, failure(&(-32700, error))));
                continue;
            }
        };
        let method = message.find("method").and_then(|method| method.text().ok());
        if method == Some("exit") {
            return Ok(server.stopped);
        }
        let result = server.handle(method.unwrap_or(""), message.find("params"));
        match (message.find("id"), result) {
            (Some(id), Ok(result)) => send(&format!(r#""id":{},"result":{result}"#, id.raw)),
            (Some(id), Err(error)) => send(&format!(r#""id":{},{}"#, id.raw, failure(&error))),
            (None, Err((_, error))) => eprintln!("{error}"),
            _ => {}
        }
    }
}

fn failure((code, message): &Failure) -> String {
    format!(r#""error":{{"code":{code},"message":{}}}"#, quote(message))
}

fn send(message: &str) {
    let body = format!(r#"{{"jsonrpc":"2.0",{message}}}"#);
    let mut out = io::stdout().lock();
    let sent = write!(out, "Content-Length: {}\r\n\r\n{body}", body.len());
    if sent.and_then(|()| out.flush()).is_err() {
        // The editor is gone.
        std::process::exit(1);
    }
}

fn range(start: Place, end: Place) -> String {
    let place = |(line, character)| format!(r#"{{"line":{line},"character":{character}}}"#);
    format!(r#"{{"start":{},"end":{}}}"#, place(start), place(end))
}

fn diagnostic(range: &str, severity: u8, code: &str, message: &str) -> String {
    format!(
        r#"{{"range":{range},"severity":{severity},"source":"alloy","code":{},"message":{}}}"#,
        quote(code),
        quote(message)
    )
}

fn text<'a>(node: Option<&'a Json>, key: &str) -> Option<&'a str> {
    node?.find(key)?.text().ok()
}

fn number<T: std::str::FromStr>(node: Option<&Json>, key: &str) -> Option<T> {
    node?.find(key)?.raw.parse().ok()
}

fn place(node: Option<&Json>) -> Option<Place> {
    Some((number(node, "line")?, number(node, "character")?))
}

fn valid(name: &str) -> bool {
    let word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-';
    name.len() > 2 && name.starts_with("--") && name.bytes().all(word)
}

/// Whether text contains a whole name.
fn mentions(text: &str, name: &str) -> bool {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    text.match_indices(name)
        .any(|(at, _)| !text[..at].ends_with(word) && !text[at + name.len()..].starts_with(word))
}

/// The path of a file URI. Editors differ in what they escape.
fn decode(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file://")?;
    let rest = &rest[rest.find('/')?..];
    let mut bytes = Vec::new();
    let mut left = rest.as_bytes();
    while let [first, tail @ ..] = left {
        let code = tail.get(..2).filter(|_| *first == b'%');
        let code = code.and_then(|code| std::str::from_utf8(code).ok());
        if let Some(byte) = code.and_then(|code| u8::from_str_radix(code, 16).ok()) {
            bytes.push(byte);
            left = &tail[2..];
        } else {
            bytes.push(*first);
            left = tail;
        }
    }
    let path = String::from_utf8(bytes).ok()?;
    // Windows paths start with a drive, whose letter has no fixed case.
    match path.as_bytes() {
        [b'/', drive, b':', ..] if drive.is_ascii_alphabetic() => Some(format!(
            "{}{}",
            drive.to_ascii_uppercase() as char,
            &path[2..]
        )),
        _ => Some(path),
    }
}

fn encode(path: &str) -> String {
    let mut out = String::new();
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"/-._~!$&'()*+,;=:@".contains(&byte) {
            out.push(byte.into());
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

impl Server {
    fn uri(&self, file: &str) -> String {
        let open = self.open.get(file).map(|document| document.uri.clone());
        open.unwrap_or_else(|| format!("{}/{}", self.folder, encode(file)))
    }

    /// Path in the workspace, or the URI of any other file.
    fn file(&self, uri: &str) -> String {
        let path = decode(uri);
        let root = decode(&self.folder);
        let inside = path.as_ref().zip(root).and_then(|(path, root)| {
            let rest = path.strip_prefix(&root)?;
            rest.strip_prefix('/')
        });
        inside.unwrap_or(uri).into()
    }

    fn handle(&mut self, method: &str, params: Option<&Json>) -> Result<String, Failure> {
        let invalid = |message: &str| (INVALID, message.to_string());
        let none = || Ok("null".to_string());
        let document = params.and_then(|params| params.find("textDocument"));
        let uri = text(document, "uri");
        match method {
            "initialize" => return self.initialize(params),
            "shutdown" => {
                self.stopped = true;
                return none();
            }
            "initialized" => return none(),
            "textDocument/didSave" | "workspace/didChangeWatchedFiles" => {
                return self.refresh(true);
            }
            method if method.starts_with("$/") => return none(),
            _ => {}
        }
        if !method.starts_with("textDocument/") {
            return Err((UNKNOWN, "Unknown method".into()));
        }
        let uri = uri.ok_or(invalid("Expected a text document"))?;
        let file = self.file(uri);
        match method {
            "textDocument/didOpen" => {
                let version = number(document, "version");
                let text = text(document, "text").ok_or(invalid("Expected document text"))?;
                let document = Document {
                    uri: uri.into(),
                    version: version.ok_or(invalid("Expected a document version"))?,
                    text: text.into(),
                };
                self.open.insert(file, document);
                return self.refresh(true);
            }
            "textDocument/didChange" => {
                let version = number(document, "version");
                let changes = params.and_then(|params| params.find("contentChanges"));
                let change = changes.and_then(|changes| changes.array().ok()?.last());
                let Some(known) = self.open.get_mut(&file) else {
                    return none();
                };
                let Some(version) = version.filter(|version| *version > known.version) else {
                    return none();
                };
                let change = change.filter(|change| change.find("range").is_none());
                let text = text(change, "text").ok_or(invalid("Expected full document sync"))?;
                known.version = version;
                known.text = text.into();
                return self.refresh(false);
            }
            "textDocument/didClose" => {
                self.open.remove(&file);
                send(&published(uri, None, &[]));
                return self.refresh(true);
            }
            "textDocument/completion" => {
                let items = self.names().into_iter();
                let items = items.map(|name| format!(r#"{{"label":{},"kind":6}}"#, quote(name)));
                return Ok(list(items));
            }
            "textDocument/codeAction" => return Ok(self.fixes(&file, params)),
            _ => {}
        }
        let known = ["definition", "references", "hover", "rename"];
        if !known
            .iter()
            .any(|name| method.ends_with(&format!("/{name}")))
        {
            return Err((UNKNOWN, "Unknown method".into()));
        }
        if method.ends_with("/rename") {
            // Closed files can have changed since they were indexed.
            self.refresh(true)?;
        }
        let at = place(params.and_then(|params| params.find("position")));
        let at = at.ok_or(invalid("Expected a position"))?;
        let hit = self
            .symbols
            .iter()
            .find(|symbol| symbol.file == file && symbol.start <= at && at < symbol.end);
        let Some(hit) = hit else { return none() };
        let same = |symbol: &&Symbol| symbol.name == hit.name;
        let matches: Vec<_> = self.symbols.iter().filter(same).collect();
        let locations = |wanted: &dyn Fn(&Symbol) -> bool| {
            let found = matches.iter().filter(|symbol| wanted(symbol));
            list(found.map(|symbol| {
                let uri = quote(&self.uri(&symbol.file));
                format!(
                    r#"{{"uri":{uri},"range":{}}}"#,
                    range(symbol.start, symbol.end)
                )
            }))
        };
        match method {
            "textDocument/definition" => Ok(locations(&|symbol| symbol.definition)),
            "textDocument/references" => {
                let context = params.and_then(|params| params.find("context"));
                let all = context.and_then(|context| context.find("includeDeclaration"));
                let all = all.is_some_and(|value| value.raw == "true");
                Ok(locations(&|symbol| all || !symbol.definition))
            }
            "textDocument/hover" => {
                let found = matches.iter().filter(|symbol| symbol.definition);
                let mut lines: Vec<_> = found.map(|symbol| &*symbol.text).collect();
                if lines.is_empty() {
                    lines.push(&hit.name);
                }
                Ok(format!(
                    r#"{{"contents":{{"kind":"plaintext","value":{}}},"range":{}}}"#,
                    quote(&lines.join("\n")),
                    range(hit.start, hit.end)
                ))
            }
            _ => {
                let name = text(params, "newName").filter(|name| valid(name));
                let name = name.filter(|name| self.symbols.iter().all(|s| s.name != *name));
                let name = name.ok_or(invalid("Expected a new CSS custom property name"))?;
                self.warn_about_others(&hit.name);
                Ok(self.edit(&matches, name))
            }
        }
    }

    fn initialize(&mut self, params: Option<&Json>) -> Result<String, Failure> {
        let first = || {
            let folders = params?.find("workspaceFolders")?.array().ok()?;
            text(folders.first(), "uri")
        };
        let uri = text(params, "rootUri").or_else(first);
        let path = uri.and_then(decode);
        let (Some(uri), Some(path)) = (uri, path) else {
            return Err((INVALID, "Expected a file rootUri".into()));
        };
        self.folder = uri.trim_end_matches('/').into();
        self.root = path.into();
        Ok(concat!(
            r#"{"capabilities":{"textDocumentSync":{"openClose":true,"change":1,"save":true},"#,
            r#""renameProvider":true,"codeActionProvider":true,"#,
            r#""completionProvider":{"triggerCharacters":["-"]},"#,
            r#""definitionProvider":true,"referencesProvider":true,"hoverProvider":true}}"#
        )
        .into())
    }

    /// Read every stylesheet again, and the list of files after `discovery`.
    fn refresh(&mut self, discovery: bool) -> Result<String, Failure> {
        self.symbols.clear();
        let failed = |error: String| (INVALID, error);
        if discovery {
            let report = discover(&self.root, Detail::Sources).map_err(failed)?;
            let report = parse_json(&report, 0).map_err(|e| failed(e.message.into()))?;
            let packages = packages(&report);
            let styles = files(&packages, "styleSources").into_iter();
            let (mut sheets, mut others): (Vec<_>, Vec<_>) = styles
                .map(String::from)
                .partition(|file| file.ends_with(".css"));
            sheets.sort_unstable();
            others.extend(files(&packages, "sources").into_iter().map(String::from));
            // Discovery lists a component file as both source and style source.
            others.sort_unstable();
            others.dedup();
            (self.sheets, self.others) = (sheets, others);
        }
        let mut tokens = Tokens::default();
        let mut texts = HashMap::new();
        for file in &self.sheets {
            let css = match self.open.get(file) {
                Some(document) => document.text.clone(),
                None => {
                    let data = workspace_file(&self.root, file);
                    let data = data.map_err(|error| failed(format!("{file}: {error}")))?;
                    let css = String::from_utf8(data);
                    css.map_err(|error| failed(format!("{file}: {error}")))?
                }
            };
            tokens.sheet(file, &css, false);
            texts.insert(file.clone(), css);
        }
        let positions: HashMap<_, _> = texts
            .iter()
            .map(|(f, css)| (f, Positions::new(css)))
            .collect();
        let at = |file: &String, offset| {
            let (line, column) = positions[file].at(offset);
            (line - 1, column - 1)
        };

        let mut symbols = Vec::new();
        let mut known = HashMap::new();
        let definitions = tokens.bindings.iter();
        let definitions = definitions.map(|b| (&b.name, &b.source, b.source.start, true));
        let mentions = tokens.mentions.iter();
        let mentions = mentions.map(|m| (&m.name, &m.source, m.name_start, false));
        for (name, source, start, definition) in definitions.chain(mentions) {
            if !valid(name) {
                continue;
            }
            let file = source.file.to_string();
            known.insert((file.clone(), source.start), symbols.len());
            symbols.push(Symbol {
                name: name.clone(),
                definition,
                start: at(&file, start),
                end: at(&file, start + name.len()),
                text: texts[&file][source.start..source.end].into(),
                missing: None,
                file,
            });
        }

        let mut problems: HashMap<&str, Vec<String>> = HashMap::new();
        for finding in lint_css(&tokens) {
            let Some(symbol) = known.get(&(finding.file.clone(), finding.start)) else {
                continue;
            };
            let symbol = &mut symbols[*symbol];
            let message = format!("{} — {}", finding.rule, finding.plain());
            let range = range(symbol.start, symbol.end);
            let problem = diagnostic(&range, 2, finding.rule, &message);
            if finding.rule == "missing-reference" {
                symbol.missing = Some(problem.clone());
            }
            if let Some((file, _)) = self.open.get_key_value(&finding.file) {
                problems.entry(file).or_default().push(problem);
            }
        }
        for (source, reason) in &tokens.incomplete {
            if let Some((file, _)) = self.open.get_key_value(&*source.file) {
                let range = range(at(file, source.start), at(file, source.end));
                let problem = diagnostic(&range, 2, "incomplete", reason);
                problems.entry(file).or_default().push(problem);
            }
        }
        for (file, document) in &self.open {
            // An editor can send any language here. Say why nothing works in it.
            let reason = if self.sheets.contains(file) {
                None
            } else if !file.ends_with(".css") {
                Some("Alloy checks only .css files here. Use alloy-studio analyze or lint for other files.")
            } else {
                Some("This stylesheet is outside the files that Alloy discovers, so it is not indexed.")
            };
            let list = problems.entry(file).or_default();
            if let Some(reason) = reason {
                list.push(diagnostic(&range((0, 0), (0, 0)), 3, "unsupported", reason));
            }
            send(&published(&document.uri, Some(document.version), list));
        }
        self.symbols = symbols;
        Ok("null".into())
    }

    fn names(&self) -> Vec<&str> {
        let definitions = self.symbols.iter().filter(|symbol| symbol.definition);
        let mut names: Vec<_> = definitions.map(|symbol| &*symbol.name).collect();
        names.sort_unstable();
        names.dedup();
        names
    }

    /// Replacements for names without a definition in the selected range.
    fn fixes(&self, file: &str, params: Option<&Json>) -> String {
        let selected = params.and_then(|params| params.find("range"));
        let edge = |key| place(selected.and_then(|range| range.find(key)));
        let (Some(from), Some(to)) = (edge("start"), edge("end")) else {
            return "[]".into();
        };
        let names = self.names();
        let mut actions = Vec::new();
        for symbol in &self.symbols {
            let Some(problem) = &symbol.missing else {
                continue;
            };
            if symbol.file != file || to < symbol.start || symbol.end < from {
                continue;
            }
            for name in &names {
                actions.push(format!(
                    r#"{{"title":{},"kind":"quickfix","diagnostics":[{problem}],"edit":{}}}"#,
                    quote(&format!("Replace {} with {name}", symbol.name)),
                    self.edit(&[symbol], name)
                ));
            }
        }
        list(actions.into_iter())
    }

    /// A workspace edit that names the version of each open file, so that the
    /// client refuses it after another change.
    fn edit(&self, symbols: &[&Symbol], name: &str) -> String {
        let mut files: BTreeMap<&str, Vec<String>> = BTreeMap::new();
        for symbol in symbols {
            let range = range(symbol.start, symbol.end);
            let edit = format!(r#"{{"range":{range},"newText":{}}}"#, quote(name));
            files.entry(&symbol.file).or_default().push(edit);
        }
        let changes = files.into_iter().map(|(file, edits)| {
            let version = self.open.get(file);
            let version = version.map_or("null".into(), |document| document.version.to_string());
            format!(
                r#"{{"textDocument":{{"uri":{},"version":{version}}},"edits":{}}}"#,
                quote(&self.uri(file)),
                list(edits.into_iter())
            )
        });
        format!(r#"{{"documentChanges":{}}}"#, list(changes))
    }

    /// Name the files that still use a renamed token.
    fn warn_about_others(&self, name: &str) {
        let uses = self.others.iter().filter(|file| {
            let data = workspace_file(&self.root, file).unwrap_or_default();
            let text = match self.open.get(*file) {
                Some(document) => document.text.as_str().into(),
                None => String::from_utf8_lossy(&data),
            };
            mentions(&text, name)
        });
        let uses: Vec<_> = uses.map(|file| &**file).collect();
        if uses.is_empty() {
            return;
        }
        let shown = uses[..uses.len().min(5)].join(", ");
        let more = match uses.len().saturating_sub(5) {
            0 => String::new(),
            more => format!(" and {more} more"),
        };
        let message =
            format!("Alloy renames {name} only in .css files. It also appears in {shown}{more}.");
        send(&format!(
            r#""method":"window/showMessage","params":{{"type":2,"message":{}}}"#,
            quote(&message)
        ));
    }
}

fn published(uri: &str, version: Option<i64>, problems: &[String]) -> String {
    let version = version.map_or(String::new(), |version| format!(r#""version":{version},"#));
    format!(
        r#""method":"textDocument/publishDiagnostics","params":{{"uri":{},{version}"diagnostics":[{}]}}"#,
        quote(uri),
        problems.join(",")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_uris_keep_spaces_accents_and_drives() {
        for (uri, path) in [
            ("file:///a%20b/%C3%A9%23.css", "/a b/é#.css"),
            ("file:///c%3A/x/y.css", "C:/x/y.css"),
            ("file:///C:/x", "C:/x"),
            ("file://localhost/a%zz", "/a%zz"),
        ] {
            assert_eq!(decode(uri).as_deref(), Some(path), "{uri}");
        }
        assert_eq!(decode("untitled:1"), None);
        assert_eq!(encode("a b/é#%.css"), "a%20b/%C3%A9%23%25.css");
        let server = Server {
            folder: "file:///c%3A/my%20app".into(),
            ..Server::default()
        };
        assert_eq!(server.file("file:///C:/my app/x.css"), "x.css");
        assert_eq!(
            server.file("file:///C:/my%20apps/x.css"),
            "file:///C:/my%20apps/x.css"
        );
    }

    #[test]
    fn whole_names_are_found_in_other_files() {
        assert!(mentions("color:var(--ink)", "--ink"));
        assert!(mentions("--ink-soft --ink", "--ink"));
        assert!(!mentions("--ink-soft x--ink", "--ink"));
    }
}
