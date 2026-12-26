//! Class and style attributes in Vue and Svelte markup. Bindings are read as
//! literals only, and never looked up in the component script.
use super::{
    modules::{Block, Element, Modules},
    tree::{node, Id, Name, Tree, Value},
};
use oxc_span::SourceType;

/// JavaScript's definition of white space.
pub fn space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

struct Tag<'a> {
    name: &'a str,
    /// Text between the name and `>`, and its position.
    attributes: &'a str,
    start: usize,
    end: usize,
}

enum Markup<'a> {
    Open(Tag<'a>),
    CloseTemplate,
}

/// The next tag from this position, and where to continue.
fn next(source: &str, mut at: usize) -> Option<(Markup<'_>, usize)> {
    loop {
        at += source[at..].find('<')?;
        let rest = &source[at..];
        if let Some(comment) = rest.strip_prefix("<!--") {
            at += 4 + comment.find("-->").map_or(comment.len(), |end| end + 3);
            continue;
        }
        if let Some(after) = rest.strip_prefix("</template") {
            let close = after.trim_start_matches(space);
            if close.starts_with('>') {
                return Some((Markup::CloseTemplate, source.len() - close.len() + 1));
            }
        }
        let start = at + 1;
        at = start;
        let rest = &source[start..];
        if !rest.starts_with(|c: char| c.is_ascii_alphabetic()) {
            continue;
        }
        let word = |c: char| !(c.is_ascii_alphanumeric() || "_:.-".contains(c));
        let length = rest.find(word).unwrap_or(rest.len());
        let start_attributes = start + length;
        let mut quote = None;
        let end = source[start_attributes..].char_indices().find(|&(_, c)| {
            match quote {
                Some(open) if c == open => quote = None,
                Some(_) => {}
                None if c == '"' || c == '\'' => quote = Some(c),
                None => return c == '>' || c == '<',
            }
            false
        });
        if let Some((end, '>')) = end {
            let end = start_attributes + end;
            let tag = Tag {
                name: &source[start..start_attributes],
                attributes: &source[start_attributes..end],
                start: start_attributes,
                end: end + 1,
            };
            return Some((Markup::Open(tag), end + 1));
        }
    }
}

struct Attribute<'a> {
    name: &'a str,
    text: Option<&'a str>,
    quoted: bool,
    end: usize,
}

fn attributes(text: &str) -> Vec<Attribute<'_>> {
    let mut found = Vec::new();
    let mut at = 0;
    let separator = |c: char| space(c) || "=/>".contains(c);
    while let Some(start) = text[at..].find(|c| !separator(c)) {
        let start = at + start;
        let end = text[start..]
            .find(separator)
            .map_or(text.len(), |n| start + n);
        let mut attribute = Attribute {
            name: &text[start..end],
            text: None,
            quoted: false,
            end,
        };
        if let Some(value) = text[end..].trim_start_matches(space).strip_prefix('=') {
            let value = value.trim_start_matches(space);
            let start = text.len() - value.len();
            let quote = value.chars().next().filter(|c| "\"'".contains(*c));
            let closed = quote.and_then(|quote| value[1..].find(quote));
            if let Some(length) = closed {
                attribute.text = Some(&value[1..=length]);
                attribute.quoted = true;
                attribute.end = start + length + 2;
            } else {
                let length = value.find(|c| space(c) || c == '>').unwrap_or(value.len());
                if length > 0 {
                    attribute.text = Some(&value[..length]);
                    attribute.end = start + length;
                }
            }
        }
        at = attribute.end;
        found.push(attribute);
    }
    found
}

fn entity(text: &str) -> bool {
    text.split('&').skip(1).any(|rest| {
        let rest = rest.strip_prefix('#').unwrap_or(rest);
        let word = |c: char| !(c.is_ascii_alphanumeric() || c == '_');
        rest.find(word)
            .is_some_and(|end| end > 0 && rest[end..].starts_with(';'))
    })
}

/// A literal class or style value, or nothing when it is only known at run time.
fn binding(tree: &mut Tree, text: &str, class: bool, bound: bool) -> Option<Id> {
    if !bound && class {
        return Some(tree.add("Literal", vec![("value", Value::Text(text.into()))]));
    }
    if !bound {
        let mut properties = Vec::new();
        for part in text
            .split(';')
            .filter(|part| !part.trim_matches(space).is_empty())
        {
            let (key, value) = part.split_once(':')?;
            let key = key.trim_matches(space);
            let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
            if key.is_empty() || !key.chars().all(word) || value.is_empty() {
                return None;
            }
            let value = Value::Text(value.trim_matches(space).into());
            let value = tree.add("Literal", vec![("value", value)]);
            let key = tree.add("", vec![("name", Value::Text(key.into()))]);
            let fields = vec![("key", Value::Node(key)), ("value", Value::Node(value))];
            properties.push(Value::Node(tree.add("", fields)));
        }
        return Some(tree.add(
            "ObjectExpression",
            vec![("properties", Value::List(properties))],
        ));
    }
    let program = tree.parse(&format!("({text})"), SourceType::jsx()).ok()?;
    let [Value::Node(statement)] = tree.list(program, "body") else {
        return None;
    };
    let inner = tree.child(tree.child(*statement, "expression")?, "expression")?;
    match &*tree[inner].kind {
        "Literal" if tree.text(inner, "value").is_some() => return Some(inner),
        "ObjectExpression" if !class => {}
        _ => return None,
    }
    let properties: Vec<_> = tree
        .list(inner, "properties")
        .iter()
        .filter_map(node)
        .collect();
    for property in properties {
        if &*tree[property].kind != "Property"
            || tree.get(property, "computed") == &Value::Bool(true)
        {
            return None;
        }
        let value = tree.child(property, "value")?;
        if &*tree[value].kind != "Literal" {
            let dynamic = tree.add("Dynamic", Vec::new());
            tree.set(property, "value", Value::Node(dynamic));
        }
    }
    Some(inner)
}

/// Class and style attributes of a tag, with the range of their value.
fn values(tree: &mut Tree, module: usize, tag: &Tag, svelte: bool) -> Vec<(Name, Id)> {
    let mut found = Vec::new();
    for attribute in attributes(tag.attributes) {
        let Attribute {
            name,
            text,
            quoted,
            end,
        } = attribute;
        let directive = name
            .split_once(':')
            .filter(|(kind, _)| svelte && ["class", "style"].contains(kind));
        let bare = directive.map_or(name, |(kind, _)| kind);
        let plain = bare.strip_prefix("v-bind:").or(bare.strip_prefix(':'));
        let (bound, key) = (plain.is_some(), plain.unwrap_or(bare));
        if !["class", "style"].contains(&key) || (svelte && bound) {
            continue;
        }
        let dynamic = directive.is_some()
            || text.is_none_or(|text| (svelte && text.contains('{')) || entity(text));
        let value = text
            .filter(|_| !dynamic)
            .and_then(|text| binding(tree, text, key == "class", bound));
        let value = value.unwrap_or_else(|| tree.add("Dynamic", Vec::new()));
        // Keep the quotes of plain attributes, but not those around a binding.
        let pad = usize::from(quoted && !bound);
        let end = tag.start + end - usize::from(quoted) + pad;
        let range = &mut tree[value];
        range.file = Some(module);
        range.start = end - text.map_or(name.len(), str::len) - 2 * pad;
        range.end = end;
        found.push((tree.name(key), value));
    }
    found
}

pub fn read(modules: &mut Modules, module: usize, file: &str, source: &str) {
    let svelte = file.ends_with(".svelte");
    let name = file.rsplit('/').next().unwrap_or(file);
    let component: Name = name.rsplit_once('.').map_or(name, |(stem, _)| stem).into();
    let (mut blocks, mut incomplete) = (Vec::new(), None);
    let tree = &mut modules.tree;
    let mark = |tree: &mut Tree, kind: &str, name: &str, start: usize, end: usize| {
        let id = tree.add(kind, vec![("name", Value::Text(name.into()))]);
        let range = &mut tree[id];
        (range.file, range.start, range.end) = (Some(module), start, end);
        id
    };
    let (mut elements, mut imports, mut depth, mut id, mut at) = (vec![], vec![], 0usize, None, 0);
    while let Some((markup, after)) = next(source, at) {
        at = after;
        let Markup::Open(tag) = markup else {
            if !svelte {
                depth = depth.saturating_sub(1);
            }
            continue;
        };
        let closed = tag.attributes.ends_with('/');
        let (start, end) = (tag.start - tag.name.len(), tag.start);
        if !svelte && tag.name == "template" {
            id.get_or_insert_with(|| mark(tree, "Identifier", &component, start, end));
            depth += usize::from(!closed);
        } else if ["script", "style"].contains(&tag.name) {
            if closed {
                continue;
            }
            let close = format!("</{}", tag.name);
            let mut ends = source[at..]
                .match_indices(&close)
                .filter_map(|(offset, _)| {
                    let rest = source[at + offset + close.len()..].trim_start_matches(space);
                    let after = source.len() - rest.len() + 1;
                    rest.starts_with('>').then_some((at + offset, after))
                });
            let (end, after) = ends.next().unwrap_or((source.len(), source.len()));
            if end == source.len() {
                incomplete.get_or_insert(format!("unclosed <{}>", tag.name));
            }
            if svelte && tag.name == "script" {
                match tree.parse(&source[tag.end..end], SourceType::ts()) {
                    Ok(program) => {
                        let body = tree.list(program, "body").iter().filter_map(node);
                        imports.extend(body.filter(|id| &*tree[*id].kind == "ImportDeclaration"));
                    }
                    Err(error) => {
                        incomplete.get_or_insert(format!("syntax error: {error}"));
                    }
                }
            }
            if tag.name == "style" {
                let found = attributes(tag.attributes).into_iter();
                let found = found.map(|a| (a.name.into(), a.text.unwrap_or("").into()));
                blocks.push(Block {
                    start: tag.end,
                    end,
                    attributes: found.collect(),
                });
            }
            at = after;
        } else if svelte || depth > 0 {
            id.get_or_insert_with(|| mark(tree, "Identifier", &component, start, end));
            let attributes = values(tree, module, &tag, svelte);
            let named = svelte && tag.name.starts_with(|c: char| c.is_ascii_uppercase());
            elements.push(Element {
                node: None,
                name: named.then(|| mark(tree, "JSXIdentifier", tag.name, start, end)),
                component: Some(component.clone()),
                attributes,
            });
        }
    }
    if svelte && id.is_none() {
        // Pages can hold only text or render only their children.
        id = Some(mark(tree, "Identifier", &component, 0, 0));
    }
    if depth > 0 {
        incomplete.get_or_insert("unclosed <template>".into());
    } else if id.is_none() {
        incomplete.get_or_insert("no <template>".into());
    }
    if let Some(reason) = incomplete {
        modules.skip(file, &reason);
    }
    modules.list[module].blocks = blocks;
    modules.template(module, id, elements, imports);
}
