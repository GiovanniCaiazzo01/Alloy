//! CSS custom properties, and the class selectors that use them.
use super::{
    modules::{files, Modules},
    sass::{self, word, Rules, Source},
};
use crate::workspace_file;
use alloy_engine::{css::Index, JsonNode as Json};
use std::{collections::HashMap, path::Path};

/// Names of the tokens that rules for a class use, in order.
type Selectors = HashMap<String, Vec<String>>;

#[derive(Default)]
pub struct Tokens {
    pub definitions: HashMap<String, Vec<Source>>,
    pub selectors: Selectors,
    /// Selectors of each CSS Module, which match only through an import.
    pub modules: HashMap<String, Selectors>,
    pub rules: Rules,
}

pub fn load(root: &Path, packages: &[&Json], modules: &mut Modules) -> Result<Tokens, String> {
    let mut tokens = Tokens::default();
    let mut sheets = files(packages, "styleSources");
    sheets.retain(|file| file.ends_with(".css"));
    sheets.sort_unstable();
    for file in sheets {
        let data = workspace_file(root, file).map_err(|error| format!("{file}: {error}"))?;
        let css = String::from_utf8(data).map_err(|error| format!("{file}: {error}"))?;
        tokens.sheet(file, &css);
    }
    tokens.rules = sass::load(root, packages, modules)?;
    Ok(tokens)
}

impl Tokens {
    fn sheet(&mut self, file: &str, css: &str) {
        let mut index = Index::default();
        index.add("input.css", css);
        let local = file.ends_with(".module.css");
        let selectors = if local {
            self.modules.entry(file.into()).or_default()
        } else {
            &mut self.selectors
        };
        let mut properties = Vec::new();
        for declaration in &index.declarations {
            if declaration.name.starts_with("--") {
                let (start, end) = (declaration.span.start, declaration.span.end);
                properties.push((start, end));
                let found = self.definitions.entry(declaration.name.into()).or_default();
                found.push(Source {
                    file: file.into(),
                    start,
                    end,
                });
            }
        }
        let mut properties = properties.into_iter().peekable();
        for reference in &index.references {
            // Both lists are in source order. A reference inside a custom
            // property belongs to the alias, not directly to its selector.
            let start = reference.span.start;
            while properties.next_if(|(_, end)| *end <= start).is_some() {}
            if properties.peek().is_some_and(|(from, _)| *from <= start) {
                continue;
            }
            let mut contexts = reference.context.iter().rev();
            let selector = contexts.find(|context| !context.starts_with('@'));
            for class in classes(selector.unwrap_or(&""), local) {
                let names = selectors.entry(class.into()).or_default();
                if !names.iter().any(|name| name == reference.name) {
                    names.push(reference.name.into());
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
