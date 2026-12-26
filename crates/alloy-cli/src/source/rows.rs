//! Style declarations from stylesheets and inline style objects.
use super::{
    classes::inline as evaluate,
    registry::{Location, Registry},
    sass::Source,
    tree::Value,
};

pub enum Place {
    Css(Source),
    Inline(Location),
}

pub struct Row {
    pub place: Place,
    /// Selectors and other rules, or the component and its classes.
    pub context: String,
    pub property: String,
    pub value: Value,
}

impl Place {
    pub fn file(&self) -> &str {
        match self {
            Self::Css(source) => &source.file,
            Self::Inline(location) => &location.file,
        }
    }

    pub fn start(&self) -> usize {
        match self {
            Self::Css(source) => source.start,
            Self::Inline(location) => location.start,
        }
    }

    pub fn json(&self) -> String {
        match self {
            Self::Css(source) => source.json(),
            Self::Inline(location) => format!("{{{}}}", location.json()),
        }
    }

    pub fn address(&self) -> String {
        match self {
            Self::Css(source) => source.address(),
            Self::Inline(location) => location.address(),
        }
    }
}

/// Static properties of every inline style.
pub fn inline(registry: &Registry) -> Vec<Row> {
    let modules = registry.modules;
    let mut rows = Vec::new();
    for module in &modules.list {
        for element in &module.elements {
            let (Some(_), Some(name)) = (element.node, element.name) else {
                continue;
            };
            for (attribute, value) in &element.attributes {
                if &**attribute != "style" {
                    continue;
                }
                let site = modules.attribute(*value);
                let range = &modules.tree[name];
                let mut context = match &element.component {
                    Some(component) => component.to_string(),
                    None => module.source[range.start..range.end].into(),
                };
                for (attribute, value) in &element.attributes {
                    if ["class", "className", "role"].contains(&&**attribute) {
                        if let Some(Value::Text(label)) = modules.literal(Some(*value)) {
                            context.push(' ');
                            context.push_str(label);
                        }
                    }
                }
                for (key, value) in evaluate(modules, *value).properties {
                    let mut property = String::new();
                    for c in key.chars() {
                        if c.is_ascii_uppercase() {
                            property.push('-');
                        }
                        property.push(c.to_ascii_lowercase());
                    }
                    rows.push(Row {
                        place: Place::Inline(registry.locate(site)),
                        context: context.clone(),
                        property,
                        value,
                    });
                }
            }
        }
    }
    rows
}
