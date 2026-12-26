//! CSS custom properties, and the class selectors that use them.
use super::{
    modules::{files, Modules},
    positions::Positions,
    rows::{Place, Row},
    sass::{self, word, Rules, Source},
    tree::Value,
};
use crate::{
    server::hash::{hex, sha256},
    workspace_file,
};
use alloy_engine::{css::Index, JsonNode as Json, Span};
use std::{collections::HashMap, path::Path, rc::Rc};

/// Tokens that rules for a class use, in order, and where.
type Selectors = HashMap<String, Vec<(String, Source)>>;

/// A custom property declaration.
pub struct Binding {
    pub name: String,
    pub context: String,
    pub source: Source,
    pub references: Vec<(String, Source)>,
    /// The value and its position.
    pub value: (String, usize, usize),
}

/// A `var()` in a stylesheet.
pub struct Mention {
    pub name: String,
    /// The innermost selector.
    pub context: String,
    pub source: Source,
    pub name_start: usize,
    pub fallback: bool,
}

#[derive(Default)]
pub struct Tokens {
    pub bindings: Vec<Binding>,
    pub mentions: Vec<Mention>,
    /// Every declaration.
    pub rows: Vec<Row>,
    pub definitions: HashMap<String, Vec<Source>>,
    pub selectors: Selectors,
    /// Selectors of each CSS Module, which match only through an import.
    pub modules: HashMap<String, Selectors>,
    pub rules: Rules,
    /// Syntax errors.
    pub incomplete: Vec<(Source, String)>,
    /// SHA-256 of each stylesheet, when an editor needs it.
    pub revisions: HashMap<String, String>,
}

/// Index every stylesheet. An `editor` also gets positions and revisions.
pub fn load(
    root: &Path,
    packages: &[&Json],
    modules: &mut Modules,
    editor: bool,
) -> Result<Tokens, String> {
    let mut tokens = Tokens::default();
    let mut sheets = files(packages, "styleSources");
    sheets.retain(|file| file.ends_with(".css"));
    sheets.sort_unstable();
    for file in sheets {
        let data = workspace_file(root, file).map_err(|error| format!("{file}: {error}"))?;
        if editor {
            tokens.revisions.insert(file.into(), hex(&sha256(&data)));
        }
        let css = String::from_utf8(data).map_err(|error| format!("{file}: {error}"))?;
        tokens.sheet(file, &css, editor);
    }
    tokens.rules = sass::load(root, packages, modules)?;
    Ok(tokens)
}

fn normal(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl Tokens {
    /// Add one stylesheet.
    pub fn sheet(&mut self, file: &str, css: &str, editor: bool) {
        let mut index = Index::default();
        index.add("input.css", css);
        let local = file.ends_with(".module.css");
        let selectors = if local {
            self.modules.entry(file.into()).or_default()
        } else {
            &mut self.selectors
        };
        let name: Rc<str> = file.into();
        let positions = editor.then(|| Positions::new(css));
        let source = |span: Span| Source {
            file: name.clone(),
            start: span.start,
            end: span.end,
            place: positions.as_ref().map(|positions| positions.at(span.start)),
        };
        for error in &index.diagnostics {
            let message = error.message.to_string();
            self.incomplete.push((source(error.span), message));
        }
        let first = self.bindings.len();
        for declaration in &index.declarations {
            let source = source(declaration.span);
            let context = normal(&declaration.context.join(" "));
            self.rows.push(Row {
                place: Place::Css(source.clone()),
                context: context.clone(),
                property: declaration.name.into(),
                value: Value::Text(declaration.value.into()),
            });
            if !declaration.name.starts_with("--") {
                continue;
            }
            let found = self.definitions.entry(declaration.name.into()).or_default();
            found.push(source.clone());
            let start = declaration.value.as_ptr() as usize - css.as_ptr() as usize;
            let end = start + declaration.value.len();
            self.bindings.push(Binding {
                name: declaration.name.into(),
                context,
                source,
                references: Vec::new(),
                value: (declaration.value.into(), start, end),
            });
        }
        let mut owner = first;
        for reference in &index.references {
            // Both lists are in source order. A reference inside a custom
            // property belongs to the alias, not directly to its selector.
            let start = reference.span.start;
            let mut contexts = reference.context.iter().rev();
            let selector = contexts.find(|context| !context.starts_with('@'));
            let selector = selector.unwrap_or(&"");
            self.mentions.push(Mention {
                name: reference.name.into(),
                context: normal(selector),
                source: source(reference.span),
                name_start: reference.name.as_ptr() as usize - css.as_ptr() as usize,
                fallback: reference.fallback.is_some(),
            });
            while self
                .bindings
                .get(owner)
                .is_some_and(|b| b.source.end <= start)
            {
                owner += 1;
            }
            let item = (reference.name.into(), source(reference.span));
            if let Some(binding) = self.bindings.get_mut(owner) {
                if binding.source.start <= start {
                    binding.references.push(item);
                    continue;
                }
            }
            for class in classes(selector, local) {
                let uses = selectors.entry(class.into()).or_default();
                match uses.iter_mut().find(|(name, _)| *name == item.0) {
                    Some(known) => known.1 = item.1.clone(),
                    None => uses.push(item.clone()),
                }
            }
        }
    }
}

/// Class names in a selector. In `.nav :global(.label)`, a CSS Module exports
/// only `nav`.
fn classes(selector: &str, local: bool) -> Vec<&str> {
    let mut found = Vec::new();
    let mut parts = vec![selector];
    if local {
        parts.clear();
        let mut rest = selector;
        while let Some((before, after)) = rest.split_once(":global(") {
            let Some((_, after)) = after.split_once(')') else {
                break;
            };
            parts.push(before);
            rest = after;
        }
        parts.push(rest);
    }
    for part in parts {
        for piece in part.split('.').skip(1) {
            let end = piece.find(|c| !word(c)).unwrap_or(piece.len());
            if end > 0 {
                found.push(&piece[..end]);
            }
        }
    }
    found
}

/// Custom properties in an inline style or in a utility such as `p-(--gap)`.
pub fn references(value: &str) -> Vec<&str> {
    let mut found = Vec::new();
    let mut at = 0;
    while let Some(start) = value[at..].find("--").map(|start| at + start) {
        let name = &value[start..];
        let end = name.find(|c| !word(c)).unwrap_or(name.len());
        let before = &value[at..start];
        let function = before.trim_end_matches(super::template::space);
        if end > 2
            && (function.ends_with("var(") || before.ends_with("-(") || before.ends_with(":("))
        {
            found.push(&name[..end]);
            at = start + end;
        } else {
            at = start + 1;
        }
    }
    found
}
