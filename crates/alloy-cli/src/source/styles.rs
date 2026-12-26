//! Report the styles of every element, and which component each tag uses.
use super::{
    classes::{classes, inline, Origin},
    modules::{load, Modules},
    tree::{Id, Name, Value},
};
use crate::{discover, quote};
use alloy_engine::parse_json;
use std::{collections::HashSet, path::Path, thread};

/// The report as indented JSON.
pub fn styles(root: &Path) -> Result<String, String> {
    // Syntax trees of generated code can be deeply nested.
    let work = || {
        let inventory = discover::discover(root, discover::Detail::Sources)?;
        let inventory = parse_json(&inventory, 0).map_err(|e| e.message.to_string())?;
        let report = report(&load(root, &inventory)?);
        let report = parse_json(&report, 0).map_err(|e| e.message.to_string())?;
        Ok(discover::pretty(&report, 0))
    };
    thread::scope(|scope| {
        let worker = thread::Builder::new().stack_size(256 << 20);
        let worker = worker
            .spawn_scoped(scope, work)
            .map_err(|e| e.to_string())?;
        worker.join().map_err(|_| "analysis stopped unexpectedly")?
    })
}

fn report(modules: &Modules) -> String {
    let (mut styles, mut composition) = (Vec::new(), Vec::new());
    for element in modules.list.iter().flat_map(|module| &module.elements) {
        let component = text(element.component.as_ref());
        if let Some((id, name)) = element.name.and_then(|id| Some((id, tag(modules, id)?))) {
            composition.push(format!(
                r#"{{{},"component":{component},"name":{},"target":{}}}"#,
                span(modules, id),
                quote(name),
                declaration(modules, id)
            ));
        }
        for (attribute, expression) in &element.attributes {
            let result = match &**attribute {
                "className" | "class" => {
                    let found = classes(modules, *expression);
                    let mut seen = HashSet::new();
                    let tokens = found.origins.iter().flat_map(|origin| &origin.tokens);
                    let variants = tokens.filter(|token| seen.insert(*token));
                    format!(
                        r#""unknown":{},"origins":{},"variants":{}"#,
                        found.unknown,
                        list(found.origins.iter().map(|o| origin(modules, o))),
                        list(variants.map(|token| quote(token)))
                    )
                }
                "style" => {
                    let found = inline(modules, *expression);
                    format!(
                        r#""unknown":{},"properties":{}"#,
                        found.unknown,
                        object(&found.properties)
                    )
                }
                _ => continue,
            };
            styles.push(format!(
                r#"{{{},"component":{component},"attribute":{},{result}}}"#,
                span(modules, *expression),
                quote(attribute)
            ));
        }
    }
    format!(
        r#"{{"styles":{},"composition":{}}}"#,
        list(styles.into_iter()),
        list(composition.into_iter())
    )
}

/// The name of a component tag. Lowercase tags are HTML.
fn tag(modules: &Modules, id: Id) -> Option<&str> {
    let tree = &modules.tree;
    if &*tree[id].kind == "JSXMemberExpression" {
        return tree.text(tree.child(id, "property")?, "name").map(|n| &**n);
    }
    let name = tree.text(id, "name")?;
    name.starts_with(|c: char| c.is_ascii_uppercase())
        .then_some(name)
}

/// Where a component is declared, or null outside the project.
fn declaration(modules: &Modules, id: Id) -> String {
    let tree = &modules.tree;
    let Some(found) = modules.resolve(Some(id)) else {
        return "null".into();
    };
    let own = tree.child(found.node, "id");
    let outer = tree[found.node]
        .parent
        .and_then(|parent| tree.child(parent, "id"));
    let id = own.or(outer).unwrap_or(found.node);
    match tree[id].file {
        None => "null".into(),
        // A template without markup has no position to point to.
        Some(file) if &*tree[id].kind == "Module" => {
            format!(r#"{{"file":{}}}"#, quote(&modules.list[file].file))
        }
        Some(_) => format!("{{{}}}", span(modules, id)),
    }
}

fn origin(modules: &Modules, origin: &Origin) -> String {
    let tokens = list(origin.tokens.iter().map(|token| quote(token)));
    let variant = origin.variant.as_ref();
    let variant = variant.map_or(String::new(), |v| format!(r#","variant":{}"#, object(v)));
    format!(
        r#"{{{},"tokens":{tokens}{variant}}}"#,
        span(modules, origin.node)
    )
}

fn span(modules: &Modules, id: Id) -> String {
    let (file, start, end) = modules.span(id).unwrap_or_default();
    format!(r#""file":{},"start":{start},"end":{end}"#, quote(file))
}

fn object(fields: &[(String, Value)]) -> String {
    let fields = fields.iter();
    let fields = fields.map(|(key, value)| format!("{}:{}", quote(key), json(value)));
    format!("{{{}}}", fields.collect::<Vec<_>>().join(","))
}

fn json(value: &Value) -> String {
    match value {
        Value::Bool(value) => value.to_string(),
        // JSON has no infinity.
        Value::Number(n) if n.parse().is_ok_and(f64::is_finite) => n.clone(),
        Value::Text(value) => quote(value),
        _ => "null".into(),
    }
}

fn text(name: Option<&Name>) -> String {
    name.map_or("null".into(), |name| quote(name))
}

fn list(items: impl Iterator<Item = String>) -> String {
    format!("[{}]", items.collect::<Vec<_>>().join(","))
}
