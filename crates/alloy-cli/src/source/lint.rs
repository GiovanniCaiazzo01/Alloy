//! Design rules, with a baseline that lets known debt pass and stops it from
//! coming back.
use super::{
    classes::classes,
    modules::load,
    registry::{kind, sort, Component, Registry},
    rows::{self, Row},
    sass::{word, Source},
    scan,
    styles::{json, list},
    tokens::{self, Binding, Tokens},
    tree::Value,
};
use crate::{discover, quote};
use alloy_engine::{parse_json, JsonNode as Json};
use std::{
    collections::{HashMap, HashSet},
    fs, io,
    path::{Path, PathBuf},
};

type Result<T> = std::result::Result<T, String>;

const RULES: [&str; 8] = [
    "hardcoded-value",
    "arbitrary-spacing",
    "naming",
    "alias-layer",
    "missing-reference",
    "duplicate-token",
    "unused-token",
    "story-coverage",
];

/// The options of `alloy lint`.
#[derive(Default)]
pub struct Options {
    text: bool,
    config: Option<String>,
    baseline: Option<String>,
    init: Option<String>,
}

impl Options {
    pub fn parse(args: &[String]) -> Result<Self> {
        let mut options = Self::default();
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            if arg == "--json" {
                continue;
            }
            let (flag, value) = match arg.split_once('=') {
                Some((flag, value)) => (flag, value),
                None => {
                    let value = args.next().filter(|value| !value.starts_with('-'));
                    let value = value.ok_or(format!("Unknown or incomplete option {arg}"))?;
                    (&**arg, &**value)
                }
            };
            match (flag, value) {
                ("--config", _) => options.config = Some(value.into()),
                ("--baseline", _) => options.baseline = Some(value.into()),
                ("--init-baseline", _) => options.init = Some(value.into()),
                ("--format", "text" | "json") => options.text = value == "text",
                _ => return Err(format!("Unknown option {arg}")),
            }
        }
        if options.baseline.is_some() && options.init.is_some() {
            return Err("Choose one baseline operation".into());
        }
        Ok(options)
    }
}

/// A JSON file directly in the project folder.
fn project_file(root: &Path, file: &str) -> Result<PathBuf> {
    let stem = file.strip_suffix(".json").unwrap_or("");
    if stem.is_empty() || !stem.chars().all(|c| word(c) || c == '.') {
        return Err("Expected a root JSON filename".into());
    }
    Ok(root.join(file))
}

fn read(path: &Path) -> Result<Json> {
    let failed = |error: io::Error| format!("{}: {error}", path.display());
    if !fs::symlink_metadata(path).map_err(failed)?.is_file() {
        return Err("Expected a regular file".into());
    }
    let text = fs::read_to_string(path).map_err(failed)?;
    parse_json(&text, 0).map_err(|error| format!("{}: {}", path.display(), error.message))
}

#[derive(Clone, Copy, PartialEq)]
enum Level {
    Off,
    Warn,
    Error,
}

struct Config {
    levels: HashMap<String, Level>,
    /// Rule, file and reason.
    exclude: Vec<[String; 3]>,
    naming: regress::Regex,
    /// Prefixes and the prefix that their references must have.
    layers: Vec<(String, String)>,
}

impl Config {
    fn new(json: Option<&Json>) -> Option<Self> {
        let mut config = Self {
            levels: HashMap::new(),
            exclude: Vec::new(),
            naming: regress::Regex::new("^--[a-z][a-z0-9]*(?:-[a-z0-9]+)*$").ok()?,
            layers: vec![
                ("--semantic-".into(), "--base-".into()),
                ("--component-".into(), "--semantic-".into()),
            ],
        };
        let Some(json) = json else {
            return Some(config);
        };
        for (key, value) in json.object().ok()? {
            match key.text().ok()? {
                "rules" => {
                    for (rule, level) in value.object().ok()? {
                        let rule = rule.text().ok().filter(|rule| RULES.contains(rule))?;
                        let level = match level.text().ok()? {
                            "off" => Level::Off,
                            "warn" => Level::Warn,
                            "error" => Level::Error,
                            _ => return None,
                        };
                        config.levels.insert(rule.into(), level);
                    }
                }
                "exclude" => {
                    for entry in value.array().ok()? {
                        let field = |key| entry.find(key)?.text().ok().map(String::from);
                        let item = [field("rule")?, field("file")?, field("reason")?];
                        let [rule, file, reason] = &item;
                        if entry.object().ok()?.len() != 3
                            || !RULES.contains(&&**rule)
                            || file.is_empty()
                            || reason.trim().is_empty()
                        {
                            return None;
                        }
                        config.exclude.push(item);
                    }
                }
                "naming" => {
                    let pattern = value.text().ok().filter(|text| !text.is_empty())?;
                    config.naming = regress::Regex::new(pattern).ok()?;
                }
                "layers" => {
                    config.layers.clear();
                    for (prefix, target) in value.object().ok()? {
                        let (prefix, target) = (prefix.text().ok()?, target.text().ok()?);
                        if !prefix.starts_with("--") || !target.starts_with("--") {
                            return None;
                        }
                        config.layers.push((prefix.into(), target.into()));
                    }
                }
                _ => return None,
            }
        }
        Some(config)
    }
}

pub struct Finding {
    pub rule: &'static str,
    pub file: String,
    pub start: usize,
    /// JSON of the position.
    source: String,
    /// Where to look, for people.
    place: String,
    context: String,
    /// JSON.
    detail: String,
    error: bool,
    certain: bool,
    baseline: bool,
    /// Why it is excluded.
    excluded: Option<String>,
}

impl Finding {
    /// What identifies known debt. Positions are left out, so inserting lines
    /// before old debt does not make it new.
    fn key(&self) -> String {
        format!(
            r#"["{}",{},{},{}]"#,
            self.rule,
            quote(&self.file),
            quote(&self.context),
            self.detail
        )
    }

    /// The detail as text.
    pub fn plain(&self) -> String {
        fn words(node: &Json) -> String {
            match node.array() {
                Ok(items) => items.iter().map(words).collect::<Vec<_>>().join(", "),
                Err(_) => node.text().map_or(node.raw.clone(), String::from),
            }
        }
        parse_json(&self.detail, 0).map_or(self.detail.clone(), |detail| words(&detail))
    }

    fn json(&self) -> String {
        let reason = self.excluded.as_ref();
        let reason = reason.map_or(String::new(), |r| format!(r#","reason":{}"#, quote(r)));
        format!(
            r#"{{"rule":"{}","source":{},"context":{},"detail":{},"severity":"{}","certainty":"{}","baseline":{}{reason}}}"#,
            self.rule,
            self.source,
            quote(&self.context),
            self.detail,
            if self.error { "error" } else { "warn" },
            if self.certain {
                "confirmed"
            } else {
                "uncertain"
            },
            self.baseline
        )
    }

    fn print(&self) -> String {
        let level = match (self.error, self.certain, self.baseline) {
            (_, _, true) => "known",
            (true, ..) => "error",
            (_, true, _) => "warning",
            _ => "possible",
        };
        let context = if self.context.is_empty() {
            String::new()
        } else {
            format!(" in {}", self.context)
        };
        format!(
            "{} {level} {} {}{context}",
            self.place, self.rule, self.detail
        )
    }
}

/// Where a finding is.
struct Site<'a> {
    file: &'a str,
    start: usize,
    json: String,
    place: String,
}

impl<'a> From<&'a rows::Place> for Site<'a> {
    fn from(place: &'a rows::Place) -> Self {
        Self {
            file: place.file(),
            start: place.start(),
            json: place.json(),
            place: place.address(),
        }
    }
}

impl<'a> From<&'a Source> for Site<'a> {
    fn from(source: &'a Source) -> Self {
        Self {
            file: &source.file,
            start: source.start,
            json: source.json(),
            place: source.address(),
        }
    }
}

struct Lint<'a> {
    config: &'a Config,
    tokens: &'a Tokens,
    findings: Vec<Finding>,
    excluded: Vec<Finding>,
    used: HashSet<String>,
}

impl<'a> Lint<'a> {
    fn new(config: &'a Config, tokens: &'a Tokens) -> Self {
        Self {
            config,
            tokens,
            findings: Vec::new(),
            excluded: Vec::new(),
            used: HashSet::new(),
        }
    }

    fn mentions(&mut self) {
        let tokens = self.tokens;
        for mention in &tokens.mentions {
            let site = Site::from(&mention.source);
            self.reference(&mention.name, mention.fallback, &site, &mention.context);
        }
    }

    fn report(
        &mut self,
        rule: &'static str,
        site: &Site,
        context: &str,
        detail: String,
        certain: bool,
    ) {
        let level = self.config.levels.get(rule).copied().unwrap_or(Level::Warn);
        if level == Level::Off {
            return;
        }
        let mut exclude = self.config.exclude.iter();
        let excluded = exclude.find(|[name, file, _]| name == rule && file == site.file);
        let finding = Finding {
            rule,
            file: site.file.into(),
            start: site.start,
            source: site.json.clone(),
            place: site.place.clone(),
            context: context.into(),
            detail,
            error: certain && level == Level::Error,
            certain,
            baseline: false,
            excluded: excluded.map(|[_, _, reason]| reason.clone()),
        };
        if finding.excluded.is_some() {
            self.excluded.push(finding);
        } else {
            self.findings.push(finding);
        }
    }

    fn reference(&mut self, name: &str, fallback: bool, site: &Site, context: &str) {
        self.used.insert(name.into());
        if !fallback && !self.tokens.definitions.contains_key(name) {
            let certain = self.tokens.incomplete.is_empty();
            self.report("missing-reference", site, context, quote(name), certain);
        }
    }

    /// Custom properties in a class name or an inline style value.
    fn references(&mut self, value: &str, site: &Site, context: &str) {
        let mut at = 0;
        while let Some(start) = value[at..].find("--").map(|start| at + start) {
            let name = &value[start..];
            let end = name.find(|c| !word(c)).unwrap_or(name.len());
            let before = value[at..start].trim_end_matches(super::template::space);
            let after = name[end..].trim_start_matches(super::template::space);
            let open = before.ends_with("var(") || before.ends_with("-(") || before.ends_with(":(");
            if end > 2 && open && after.starts_with([',', ')']) {
                self.reference(&name[..end], after.starts_with(','), site, context);
                at = start + end;
            } else {
                at = start + 1;
            }
        }
    }

    fn stories(&mut self, components: &[Component]) {
        let mut components: Vec<_> = components.iter().collect();
        sort(&mut components);
        for component in components {
            let status = component.stories.status;
            let file = &component.definition.file;
            if kind(file).is_none() && status != "present" {
                let place = rows::Place::Inline(component.definition.clone());
                let certain = status != "unknown";
                let detail = quote(status);
                self.report(
                    "story-coverage",
                    &(&place).into(),
                    &component.name,
                    detail,
                    certain,
                );
            }
        }
    }

    fn classes(&mut self, registry: &Registry) {
        let modules = registry.modules;
        let mut seen = HashSet::new();
        for element in modules.list.iter().flat_map(|module| &module.elements) {
            for (name, value) in &element.attributes {
                if !["class", "className"].contains(&&**name) {
                    continue;
                }
                for origin in classes(modules, *value).origins {
                    let Some((file, start, end)) = modules.span(origin.node) else {
                        continue;
                    };
                    if !seen.insert((file, start, end)) {
                        continue;
                    }
                    let place = registry.locate(origin.node).address();
                    let json = format!(r#"{{"file":{},"start":{start},"end":{end}}}"#, quote(file));
                    let site = Site {
                        file,
                        start,
                        json,
                        place,
                    };
                    for utility in &origin.tokens {
                        self.references(utility, &site, "class");
                        if arbitrary(utility) {
                            self.report("arbitrary-spacing", &site, "class", quote(utility), true);
                        }
                    }
                }
            }
        }
    }

    fn row(&mut self, row: &Row) {
        let site = Site::from(&row.place);
        if let (rows::Place::Inline(_), Value::Text(value)) = (&row.place, &row.value) {
            self.references(value, &site, &row.context);
        }
        if row.property.starts_with("--") {
            return;
        }
        let detail = format!("[{},{}]", quote(&row.property), json(&row.value));
        if let Value::Text(value) = &row.value {
            if literal_color(value) {
                self.report("hardcoded-value", &site, &row.context, detail.clone(), true);
            }
        }
        let length = match &row.value {
            Value::Number(value) => value.parse() != Ok(0.0),
            Value::Text(value) => has_length(value),
            _ => false,
        };
        if spacing(&row.property) && length {
            self.report("arbitrary-spacing", &site, &row.context, detail, true);
        }
    }

    fn bindings(&mut self, bindings: &[Binding]) {
        let mut seen = HashSet::new();
        for binding in bindings {
            let Binding {
                name,
                context,
                source,
                references,
                ..
            } = binding;
            let site = Site::from(source);
            if self.config.naming.find(name).is_none() {
                self.report("naming", &site, context, quote(name), true);
            }
            if !seen.insert((&source.file, context, name)) {
                self.report("duplicate-token", &site, context, quote(name), true);
            }
            if !self.used.contains(name) {
                self.report("unused-token", &site, context, quote(name), false);
            }
            for (prefix, target) in &self.config.layers {
                let outside = |(name, _): &(String, _)| !name.starts_with(target);
                if name.starts_with(prefix)
                    && (references.is_empty() || references.iter().any(outside))
                {
                    let names = list(references.iter().map(|(name, _)| quote(name)));
                    let detail = format!("[{},{},{names}]", quote(name), quote(target));
                    self.report("alias-layer", &site, context, detail, true);
                }
            }
        }
    }
}

/// Check only custom properties in stylesheets, with the default settings.
pub fn lint_css(tokens: &Tokens) -> Vec<Finding> {
    let Some(config) = Config::new(None) else {
        return Vec::new();
    };
    let mut lint = Lint::new(&config, tokens);
    lint.mentions();
    lint.bindings(&tokens.bindings);
    lint.findings
}

/// A color that could be a token.
fn literal_color(value: &str) -> bool {
    if let Some(hex) = value.strip_prefix('#') {
        return (3..=8).contains(&hex.len()) && hex.bytes().all(|byte| byte.is_ascii_hexdigit());
    }
    let functions = ["rgb", "rgba", "hsl", "hsla", "oklch"];
    let name = value.split_once('(').map(|(name, _)| name);
    name.is_some_and(|name| functions.iter().any(|f| f.eq_ignore_ascii_case(name)))
}

fn spacing(property: &str) -> bool {
    let sides = |name| {
        let rest: Option<&str> = property.strip_prefix(name);
        rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
    };
    sides("margin") || sides("padding") || ["gap", "row-gap", "column-gap"].contains(&property)
}

fn has_length(value: &str) -> bool {
    value.split(super::template::space).any(|part| {
        let number = part.strip_prefix('-').unwrap_or(part);
        let units = ["px", "rem", "em", "%"].iter();
        let mut numbers = units.filter_map(|unit| number.strip_suffix(unit));
        numbers.any(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit() || b == b'.'))
    })
}

/// A Tailwind spacing utility with a literal length, such as `md:p-[9px]`.
fn arbitrary(utility: &str) -> bool {
    let starts = utility.match_indices(':').map(|(at, _)| at + 1);
    std::iter::once(0).chain(starts).any(|start| {
        let rest = &utility[start..];
        let rest = rest.strip_prefix('-').unwrap_or(rest);
        let Some((name, value)) = rest.split_once("-[") else {
            return false;
        };
        let mut letters = name.chars();
        let side = matches!(letters.next(), Some('m' | 'p'))
            && letters.next().is_none_or(|side| "xytrblse".contains(side))
            && letters.next().is_none();
        let known = ["gap", "gap-x", "gap-y", "space-x", "space-y"].contains(&name);
        let value = value.strip_prefix('-').unwrap_or(value);
        (side || known) && value.starts_with(|c: char| c == '.' || c.is_ascii_digit())
    })
}

/// Mark known debt, and forget what has been fixed. Returns how much was.
fn baseline(root: &Path, options: &Options, findings: &mut [Finding]) -> Result<usize> {
    let Some(file) = options.init.as_ref().or(options.baseline.as_ref()) else {
        return Ok(0);
    };
    let path = project_file(root, file)?;
    let mut known: HashMap<String, usize> = HashMap::new();
    let mut previous = None;
    if options.init.is_none() {
        let json = read(&path)?;
        let entries = || {
            let field = |key| json.find(key);
            if field("kind")?.text().ok()? != "alloy-lint" || field("version")?.raw != "1" {
                return None;
            }
            let entries = field("entries")?.array().ok()?.iter();
            let entries = entries.map(|entry| entry.text().ok().map(String::from));
            entries.collect::<Option<Vec<_>>>()
        };
        let entries = entries().ok_or("Invalid lint baseline")?;
        previous = Some(entries.len());
        // Count repeats, so one more identical problem still fails.
        for entry in entries {
            *known.entry(entry).or_default() += 1;
        }
    }
    let mut entries = Vec::new();
    for finding in findings.iter_mut().filter(|finding| finding.error) {
        let key = finding.key();
        if previous.is_some() {
            match known.get_mut(&key).filter(|count| **count > 0) {
                Some(count) => *count -= 1,
                None => continue,
            }
        }
        finding.baseline = true;
        entries.push(key);
    }
    if previous == Some(entries.len()) {
        return Ok(0);
    }
    // The order of JavaScript, so existing files do not change.
    entries.sort_by_cached_key(|entry| entry.encode_utf16().collect::<Vec<_>>());
    let data = list(entries.iter().map(|entry| quote(entry)));
    let data = format!(r#"{{"kind":"alloy-lint","version":1,"entries":{data}}}"#);
    let data = discover::reprint(&data)? + "\n";
    let failed = |error: io::Error| format!("{}: {error}", path.display());
    let create = |path: &Path| {
        let mut options = fs::OpenOptions::new();
        let mut file = options.write(true).create_new(true).open(path)?;
        io::Write::write_all(&mut file, data.as_bytes())
    };
    let Some(previous) = previous else {
        create(&path).map_err(failed)?;
        return Ok(0);
    };
    let temporary = root.join(format!("{file}.{}", std::process::id()));
    create(&temporary).map_err(failed)?;
    fs::rename(&temporary, &path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        failed(error)
    })?;
    Ok(previous - entries.len())
}

/// The report, and whether it has new errors.
pub fn lint(root: &Path, options: &Options) -> Result<(String, bool)> {
    let config = options.config.as_ref();
    let config = config
        .map(|file| read(&project_file(root, file)?))
        .transpose()?;
    let mut failed = false;
    let report = scan(root, |packages| {
        // Fail before a baseline can change.
        let config = Config::new(config.as_ref()).ok_or("Invalid lint config")?;
        let mut modules = load(root, packages, false)?;
        let tokens = tokens::load(root, packages, &mut modules, false)?;
        let registry = Registry::new(packages, &mut modules, &tokens);
        let mut lint = Lint::new(&config, &tokens);
        for component in &registry.components {
            let names = component.confirmed.tokens.iter();
            lint.used.extend(names.map(|token| token.name.clone()));
        }
        lint.mentions();
        lint.stories(&registry.components);
        lint.classes(&registry);
        for row in tokens.rows.iter().chain(&rows::inline(&registry)) {
            lint.row(row);
        }
        lint.bindings(&tokens.bindings);
        let Lint {
            mut findings,
            excluded,
            ..
        } = lint;
        let retired = baseline(root, options, &mut findings)?;
        failed = findings
            .iter()
            .any(|finding| finding.error && !finding.baseline);
        let syntax = tokens.incomplete.iter();
        if options.text {
            let mut lines: Vec<_> = findings.iter().map(Finding::print).collect();
            let syntax = syntax.map(|(source, reason)| format!("{}: {reason}", source.address()));
            let files = registry.incomplete.iter();
            let files = files.map(|(file, reason)| format!("{file}: {reason}"));
            lines.extend(
                syntax
                    .chain(files)
                    .map(|issue| format!("Incomplete analysis {issue}")),
            );
            let errors = findings.iter().filter(|f| f.error && !f.baseline).count();
            let known = findings.iter().filter(|f| f.baseline).count();
            let warnings = findings.len() - errors - known;
            lines.push(format!(
                "{errors} new errors, {warnings} warnings, {known} known, {retired} fixed, {} excluded",
                excluded.len()
            ));
            return Ok(lines.join("\n") + "\n");
        }
        let syntax = syntax.map(|(source, reason)| {
            format!(
                r#"{{"source":{},"reason":{}}}"#,
                source.json(),
                quote(reason)
            )
        });
        let files = registry.incomplete.iter();
        let files = files.map(|(file, reason)| {
            format!(r#"{{"file":{},"reason":{}}}"#, quote(file), quote(reason))
        });
        discover::reprint(&format!(
            r#"{{"version":1,"findings":{},"excluded":{},"incomplete":{},"retired":{retired}}}"#,
            list(findings.iter().map(Finding::json)),
            list(excluded.iter().map(Finding::json)),
            list(syntax.chain(files)),
        ))
        .map(|report| report + "\n")
    })?;
    Ok((report, failed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_values_are_recognized() {
        for (utility, expected) in [
            ("p-[9px]", true),
            ("md:-mx-[.5rem]", true),
            ("space-x-[-2px]", true),
            ("gap-[var(--x)]", false),
            ("pz-[1px]", false),
            ("top-[1px]", false),
            ("p-4", false),
        ] {
            assert_eq!(arbitrary(utility), expected, "{utility}");
        }
        for (value, expected) in [
            ("#abc", true),
            ("#12", false),
            ("#abc solid", false),
            ("RGBA(0,0,0,.5)", true),
            ("color(srgb 1 1 1)", false),
        ] {
            assert_eq!(literal_color(value), expected, "{value}");
        }
        for (value, expected) in [
            ("0 -4px", true),
            ("auto", false),
            ("4pxx", false),
            ("5%", true),
        ] {
            assert_eq!(has_length(value), expected, "{value}");
        }
        assert!(spacing("margin") && spacing("padding-inline") && spacing("row-gap"));
        assert!(!spacing("marginal") && !spacing("gap-x"));
    }
}
