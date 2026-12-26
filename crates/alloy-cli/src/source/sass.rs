//! Class rules in SCSS files and component style blocks, with the variables
//! that they use. Unsupported syntax is reported as unknown.
use super::{
    modules::{files, folder, join, read, Modules, Offsets},
    template::space,
};
use alloy_engine::JsonNode as Json;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    rc::Rc,
};

/// A range of UTF-8 bytes in a file.
#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub file: Rc<str>,
    pub start: usize,
    pub end: usize,
    /// Line and column, when an editor needs them.
    pub place: Option<(usize, usize)>,
}

/// Where a rule uses a token, in UTF-16 code units.
#[derive(Debug, PartialEq)]
pub struct Reference {
    pub file: Rc<str>,
    /// The rule applies only to elements of the same file.
    pub scoped: bool,
    pub selector: (usize, usize),
    pub value: Option<(usize, usize)>,
}

/// One use in a rule. Without a name, the value is only known at run time.
pub struct Use {
    pub name: Option<String>,
    pub definition: Option<Source>,
    pub reference: Rc<Reference>,
}

/// Uses by class name.
pub type Rules = HashMap<String, Vec<Use>>;

struct Variable {
    offset: usize,
    definition: Source,
}

struct Import {
    /// Absent when the statement is not understood.
    path: Option<String>,
    legacy: bool,
    offset: usize,
}

struct Rule {
    class: String,
    scoped: bool,
    selector: (usize, usize),
    start: usize,
    end: usize,
}

struct Sheet {
    file: Rc<str>,
    /// Text without comments and strings, from `start`.
    clean: String,
    start: usize,
    sass: bool,
    offsets: Offsets,
    /// A variable declared twice has no single definition.
    variables: HashMap<String, Option<Variable>>,
    imports: HashMap<String, Vec<Import>>,
    rules: Vec<Rule>,
    /// Why some of the text was not understood.
    issue: Option<&'static str>,
}

pub fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn words(text: &str) -> bool {
    !text.is_empty() && text.chars().all(word)
}

fn canonical(name: &str) -> String {
    name.replace('_', "-")
}

/// Hide comments, strings and interpolation without changing byte offsets.
fn mask(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    let mut at = 0;
    while let Some(c) = source[at..].chars().next() {
        let rest = &source[at..];
        let hidden = if let Some(comment) = rest.strip_prefix("/*") {
            Some(("", comment.find("*/").map_or(rest.len(), |end| end + 4)))
        } else if rest.starts_with("//") {
            Some(("", rest.find('\n').unwrap_or(rest.len())))
        } else if c == '"' || c == '\'' {
            string(rest, c).map(|end| ("?", end))
        } else if rest.starts_with("#{") {
            Some(("##", rest.find('}').map_or(rest.len(), |end| end + 1)))
        } else {
            None
        };
        if let Some((mark, length)) = hidden {
            out.push_str(mark);
            out.extend(std::iter::repeat_n(' ', length - mark.len()));
            at += length;
        } else {
            out.push(c);
            at += c.len_utf8();
        }
    }
    out
}

/// Length of a string, which can also end with the file.
fn string(text: &str, quote: char) -> Option<usize> {
    let mut chars = text.char_indices().skip(1);
    while let Some((at, c)) = chars.next() {
        if c == quote {
            return Some(at + 1);
        }
        if c == '\\' {
            let (_, next) = chars.next()?;
            if matches!(next, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
                return None;
            }
        }
    }
    Some(text.len())
}

/// A top-level `$name: value`.
fn variable(text: &str) -> Option<&str> {
    let length = 1 + text.strip_prefix('$')?.find(|c| !word(c))?;
    let value = text[length..].trim_start_matches(space).strip_prefix(':')?;
    let value = value.trim_matches(space);
    (length > 1 && !value.is_empty()).then(|| &text[..length])
}

/// The path and namespace of `@use "path" as name` or `@import "path"`.
fn import(text: &str) -> Option<(&str, Option<&str>)> {
    let text = text.trim_matches(space);
    let rest = text.strip_prefix("@use").or(text.strip_prefix("@import"))?;
    let rest = rest.strip_prefix(space)?.trim_start_matches(space);
    let quote = rest.chars().next().filter(|c| "\"'".contains(*c))?;
    let (path, rest) = rest[1..].split_once(quote)?;
    if path.is_empty() || !path.chars().all(|c| word(c) || c == '.' || c == '/') {
        return None;
    }
    if rest.is_empty() {
        return Some((path, None));
    }
    let name = rest.strip_prefix(space)?.trim_start_matches(space);
    let name = name.strip_prefix("as")?.strip_prefix(space)?;
    let name = name.trim_start_matches(space);
    (words(name) || name == "*").then_some((path, Some(name)))
}

fn sheet(file: &str, source: &str, range: (usize, usize), scoped: bool, sass: bool) -> Sheet {
    let (start, end) = range;
    let clean = mask(&source[start..end]);
    let mut sheet = Sheet {
        file: file.into(),
        clean: String::new(),
        start,
        sass,
        offsets: Offsets::new(source),
        variables: HashMap::new(),
        imports: HashMap::new(),
        rules: Vec::new(),
        issue: None,
    };
    let (mut depth, mut cursor, mut open) = (0, 0, false);
    for (at, delimiter) in clean.match_indices(['{', '}', ';']) {
        let raw = &clean[cursor..at];
        let text = raw.trim_matches(space);
        let offset = start + cursor + raw.len() - raw.trim_start_matches(space).len();
        cursor = at + 1;
        match delimiter {
            "{" => {
                depth += 1;
                if depth > 1 {
                    continue;
                }
                let global = text
                    .strip_prefix(":global(.")
                    .and_then(|text| text.strip_suffix(')'))
                    .filter(|name| file.ends_with(".svelte") && words(name));
                let class = global.or(text.strip_prefix('.').filter(|name| words(name)));
                if let Some(class) = class {
                    open = true;
                    sheet.rules.push(Rule {
                        class: class.into(),
                        scoped: scoped && global.is_none(),
                        selector: (offset, offset + text.len()),
                        start: start + cursor,
                        end,
                    });
                }
            }
            "}" if depth == 0 => sheet.issue = Some("unexpected closing brace"),
            "}" => {
                depth -= 1;
                if depth == 0 && std::mem::take(&mut open) {
                    if let Some(rule) = sheet.rules.last_mut() {
                        rule.end = start + at;
                    }
                }
            }
            _ if depth > 0 || !sass => {}
            _ => {
                if let Some(name) = variable(text) {
                    let definition = Source {
                        file: sheet.file.clone(),
                        start: offset,
                        end: offset + name.len(),
                        place: None,
                    };
                    let known = sheet.variables.contains_key(&canonical(name));
                    let value = (!known).then_some(Variable { offset, definition });
                    sheet.variables.insert(canonical(name), value);
                } else if ["@use", "@import"].iter().any(|rule| {
                    let rest = text.strip_prefix(rule);
                    rest.is_some_and(|rest| rest.starts_with(space))
                }) {
                    // Strings are hidden in the clean text.
                    let found = import(&source[offset..start + at]);
                    let legacy = found.is_some() && text.starts_with("@import");
                    let namespace = match found {
                        Some((path, None)) if !legacy => {
                            let name = path.trim_end_matches('/').rsplit('/').next();
                            let name = name.unwrap_or(path);
                            let name = name.strip_suffix(".scss").unwrap_or(name);
                            name.strip_prefix('_').unwrap_or(name)
                        }
                        Some((_, Some(name))) if !legacy => name,
                        _ => "*",
                    };
                    let imports = sheet.imports.entry(namespace.into()).or_default();
                    imports.push(Import {
                        path: found.map(|(path, _)| path.into()),
                        legacy,
                        offset,
                    });
                } else if text.starts_with('$') {
                    sheet.issue = Some("unsupported variable declaration");
                }
            }
        }
    }
    if depth > 0 {
        sheet.issue = Some("unclosed block");
    } else if !clean[cursor..].trim_matches(space).is_empty() {
        sheet.issue = Some("unfinished statement");
    }
    sheet.clean = clean;
    sheet
}

type Sheets = HashMap<String, Sheet>;

/// The only possible definition of a variable before this position.
fn definition(
    sheets: &Sheets,
    sheet: &Sheet,
    namespace: Option<&str>,
    name: &str,
    before: usize,
) -> Option<Source> {
    let name = canonical(name);
    let imports = sheet.imports.get(namespace.unwrap_or("*"));
    let imports = imports.map_or(&[][..], Vec::as_slice);
    let mut candidates = Vec::new();
    if namespace.is_some_and(|name| name != "*") {
        if imports.len() != 1 {
            return None;
        }
    } else if let Some(local) = sheet.variables.get(&name) {
        let local = local.as_ref().filter(|local| local.offset < before)?;
        candidates.push(Some(&local.definition));
    }
    for import in imports {
        let path = import.path.as_deref()?;
        // Names that start with a dash are private to their file.
        let private = !import.legacy && name.starts_with("$-");
        if import.offset >= before || path.starts_with('/') || private {
            return None;
        }
        let path = path.strip_suffix(".scss").unwrap_or(path);
        let base = join(&[folder(&sheet.file), path]);
        let file = base.trim_end_matches('/').rsplit('/').next().unwrap_or("");
        let partial = join(&[folder(&base), &format!("_{file}")]);
        let hits = [base, partial].map(|path| sheets.get(&format!("{path}.scss")));
        let ([Some(hit), None] | [None, Some(hit)]) = hits else {
            return None;
        };
        if let Some(variable) = hit.variables.get(&name) {
            candidates.push(variable.as_ref().map(|variable| &variable.definition));
        }
    }
    match candidates[..] {
        [found] => found.cloned(),
        _ => None,
    }
}

fn index(rules: &mut Rules, sheets: &Sheets, sheet: &Sheet) {
    let units = |(start, end)| (sheet.offsets.unit(start), sheet.offsets.unit(end));
    for rule in &sheet.rules {
        let body = &sheet.clean[rule.start - sheet.start..rule.end - sheet.start];
        let list = rules.entry(rule.class.clone()).or_default();
        let reference = |value: Option<(usize, usize)>| {
            Rc::new(Reference {
                file: sheet.file.clone(),
                scoped: rule.scoped,
                selector: units(rule.selector),
                value: value.map(units),
            })
        };
        let dynamic = |reference| Use {
            name: None,
            definition: None,
            reference,
        };
        let nested = body.contains(['{', '}']);
        if nested || body.contains("##") || body.contains("v-bind(") {
            list.push(dynamic(reference(None)));
        }
        if nested {
            continue;
        }
        let mut declarations = Vec::new();
        let mut shadows = HashSet::new();
        let mut at = rule.start;
        for statement in body.split(';') {
            let start = at;
            at += statement.len() + 1;
            let Some((name, value)) = statement.split_once(':') else {
                continue;
            };
            let name = name.trim_matches(space);
            if name.strip_prefix('$').is_some_and(words) {
                shadows.insert(canonical(name));
            } else if words(name) && !name.starts_with("--") {
                let offset = start + statement.len() - value.trim_start_matches(space).len();
                declarations.push((offset, value.trim_matches(space)));
            }
        }
        for (offset, value) in declarations {
            let reference = reference(Some((offset, offset + value.len())));
            let (namespace, variable) = match value.split_once('.') {
                Some((namespace, variable)) => (Some(namespace), variable),
                None => (None, value),
            };
            let sass = sheet.sass
                && namespace.is_none_or(words)
                && variable.strip_prefix('$').is_some_and(words);
            let property = value
                .strip_prefix("var(")
                .and_then(|value| value.strip_suffix(')'))
                .map(|name| name.trim_matches(space))
                .filter(|name| name.len() > 2 && name.starts_with("--") && words(name));
            if sass {
                let hidden = namespace.is_none() && shadows.contains(&canonical(variable));
                let found = (!hidden)
                    .then(|| definition(sheets, sheet, namespace, variable, rule.selector.0));
                list.push(Use {
                    name: Some(variable.into()),
                    definition: found.flatten(),
                    reference,
                });
            } else if let Some(name) = property {
                list.push(Use {
                    name: Some(name.into()),
                    definition: None,
                    reference,
                });
            } else if value.contains('$') {
                list.push(dynamic(reference));
            }
        }
    }
}

pub fn load(root: &Path, packages: &[&Json], modules: &mut Modules) -> Result<Rules, String> {
    let mut sheets = Sheets::new();
    let mut order = Vec::new();
    for file in files(packages, "styleSources") {
        if file.ends_with(".scss") {
            let source = read(root, file)?;
            let sheet = sheet(file, &source, (0, source.len()), false, true);
            if let Some(issue) = sheet.issue {
                modules.skip(file, issue);
            }
            sheets.insert(file.into(), sheet);
            order.push(file);
        }
    }
    let mut rules = Rules::new();
    for file in order {
        index(&mut rules, &sheets, &sheets[file]);
    }
    let mut issues = Vec::new();
    for module in &modules.list {
        for block in &module.blocks {
            let attribute = |name: &str| {
                let mut found = block.attributes.iter().rev();
                found
                    .find(|(key, _)| key == name)
                    .map(|(_, value)| &**value)
            };
            let language = attribute("lang").unwrap_or("css");
            if !["css", "scss"].contains(&language)
                || attribute("module").is_some()
                || attribute("src").is_some()
            {
                continue;
            }
            let scoped = module.file.ends_with(".svelte") || attribute("scoped").is_some();
            let range = (block.start, block.end);
            let sheet = sheet(
                &module.file,
                &module.source,
                range,
                scoped,
                language == "scss",
            );
            index(&mut rules, &sheets, &sheet);
            if let Some(issue) = sheet.issue {
                issues.push((module.file.clone(), issue));
            }
        }
    }
    for (file, issue) in issues {
        modules.skip(&file, issue);
    }
    Ok(rules)
}
