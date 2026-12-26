//! Which class names and inline styles an expression can produce.
use super::{
    modules::{Found, Modules},
    template::space,
    tree::{node, Id, Name, Value},
};
use std::collections::HashSet;

/// Condition of a variant, as ordered names and values.
pub type Variant = Vec<(String, Value)>;

pub struct Origin {
    pub node: Id,
    pub tokens: Vec<String>,
    pub variant: Option<Variant>,
}

/// Object entries by name. A repeated name keeps its place and its last value.
#[derive(Default)]
struct Fields(Vec<(String, Id)>);

impl Fields {
    fn get(&self, key: &str) -> Option<Id> {
        self.0
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, id)| *id)
    }

    fn insert(&mut self, key: String, property: Id) {
        match self.0.iter_mut().find(|(name, _)| *name == key) {
            Some(entry) => entry.1 = property,
            None => self.0.push((key, property)),
        }
    }
}

/// A variant chosen by a call.
enum Choice {
    Unknown,
    /// Neither the call nor the defaults choose one.
    Unset,
    Is(Id),
}

#[derive(Default)]
pub struct Classes {
    pub origins: Vec<Origin>,
    pub unknown: bool,
    /// Axes and names of the recipe variants a call can choose.
    pub choices: Vec<(String, String)>,
    /// Keys of a finite map, with the name of the variable that selects one.
    pub maps: Vec<(Name, Vec<String>)>,
    seen: HashSet<Id>,
}

pub fn classes(modules: &Modules, expression: Id) -> Classes {
    let mut result = Classes::default();
    result.visit(modules, Some(expression), None, false);
    result
}

impl Modules {
    pub fn kind(&self, id: Id) -> &str {
        &self.tree[id].kind
    }

    pub fn known(&self, id: Option<Id>) -> Option<Id> {
        self.resolve(id).map(|found| found.node)
    }

    /// The value of an expression that resolves to a literal.
    pub fn literal(&self, id: Option<Id>) -> Option<&Value> {
        let id = self.known(id).filter(|id| self.kind(*id) == "Literal")?;
        Some(self.tree.get(id, "value"))
    }

    pub fn value(&self, property: Id) -> Option<Id> {
        self.tree.child(property, "value")
    }

    /// Static name of an object property.
    pub fn key(&self, property: Id) -> Option<String> {
        let tree = &self.tree;
        let key = tree.child(property, "key")?;
        if tree.get(property, "computed") == &Value::Bool(true) {
            return None;
        }
        tree.text(key, "name")
            .map(|name| name.to_string())
            .or_else(|| spelling(tree.get(key, "value")))
    }

    /// The class helper called here: `cva`, `cx` or a package name.
    fn helper(&self, call: Id) -> Option<&str> {
        let Found { node, member } = self.resolve(self.tree.child(call, "callee"))?;
        if self.kind(node) != "Reference" || self.tree[node].target.is_some() {
            return None;
        }
        let source = &**self.tree.text(node, "source")?;
        let name = member
            .as_deref()
            .or(self.tree.text(node, "name").map(|n| &**n))?;
        match (source, name) {
            ("class-variance-authority", "cva") => Some("cva"),
            ("class-variance-authority", "cx") => Some("cx"),
            ("clsx", "default" | "clsx")
            | ("classnames", "default" | "classNames")
            | ("tailwind-merge", "twMerge") => Some(source),
            _ => None,
        }
    }

    /// Accept only a wrapper that passes all its arguments to known helpers.
    fn forwards(&self, function: Id) -> bool {
        let tree = &self.tree;
        let [Value::Node(rest)] = tree.list(function, "params") else {
            return false;
        };
        let (true, Some(mut body)) = (
            self.kind(*rest) == "RestElement",
            tree.child(function, "body"),
        ) else {
            return false;
        };
        if self.kind(body) == "BlockStatement" {
            let [Value::Node(statement)] = tree.list(body, "body") else {
                return false;
            };
            let returned = tree.child(*statement, "argument");
            match returned.filter(|_| self.kind(*statement) == "ReturnStatement") {
                Some(value) => body = value,
                None => return false,
            }
        }
        if self.kind(body) != "CallExpression" {
            return false;
        }
        while self.kind(body) == "CallExpression" {
            let [Value::Node(argument)] = tree.list(body, "arguments") else {
                return false;
            };
            if self.helper(body).is_none_or(|kind| kind == "cva") {
                return false;
            }
            body = *argument;
            if self.kind(body) == "SpreadElement" {
                match tree.child(body, "argument") {
                    Some(value) => body = value,
                    None => return false,
                }
            }
        }
        let name = tree
            .child(*rest, "argument")
            .and_then(|id| tree.text(id, "name"));
        self.kind(body) == "Identifier" && name.is_some() && tree.text(body, "name") == name
    }
}

/// A primitive written the way JavaScript turns it into a property name.
pub fn spelling(value: &Value) -> Option<String> {
    match value {
        Value::Null => Some("null".into()),
        Value::Bool(value) => Some(value.to_string()),
        Value::Number(value) => Some(value.clone()),
        Value::Text(value) => Some(value.to_string()),
        _ => None,
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null | Value::Bool(false) => false,
        Value::Number(value) => value.parse() != Ok(0.0),
        Value::Text(value) => !value.is_empty(),
        _ => true,
    }
}

impl Classes {
    fn record(&mut self, node: Id, text: &str, variant: Option<&Variant>) {
        let tokens = text.split(space).filter(|token| !token.is_empty());
        let tokens: Vec<_> = tokens.map(String::from).collect();
        if !tokens.is_empty() {
            self.origins.push(Origin {
                node,
                tokens,
                variant: variant.cloned(),
            });
        }
    }

    fn fields(&mut self, modules: &Modules, expression: Option<Id>) -> Fields {
        let mut fields = Fields::default();
        let object = modules.known(expression);
        let Some(object) = object.filter(|id| modules.kind(*id) == "ObjectExpression") else {
            self.unknown = true;
            return fields;
        };
        for property in modules
            .tree
            .list(object, "properties")
            .iter()
            .filter_map(node)
        {
            match modules.key(property) {
                Some(key) => fields.insert(key, property),
                None => {
                    // A spread or computed name can replace anything before it.
                    self.unknown = true;
                    fields = Fields::default();
                }
            }
        }
        fields
    }

    /// Follow a class-variance-authority recipe and one call of it.
    fn recipe(&mut self, modules: &Modules, factory: Id, call: Id) {
        let tree = &modules.tree;
        let argument = |call, index| tree.list(call, "arguments").get(index).and_then(node);
        if let Some(base) = argument(factory, 0) {
            self.visit(modules, Some(base), None, true);
        }
        let given = argument(call, 0);
        let options = given.map_or_else(Fields::default, |id| self.fields(modules, Some(id)));
        let config = argument(factory, 1);
        let settings = config.map_or_else(Fields::default, |id| self.fields(modules, Some(id)));
        let defaults = match settings.get("defaultVariants") {
            Some(property) => self.fields(modules, modules.value(property)),
            None => Fields::default(),
        };
        // An unreadable argument can choose any variant.
        let open = given.is_some()
            && modules.known(given).is_none_or(|input| {
                let mut properties = tree.list(input, "properties").iter().filter_map(node);
                modules.kind(input) != "ObjectExpression"
                    || properties.any(|property| modules.key(property).is_none())
            });
        let selected = |key: &str| {
            let choice = match (options.get(key), open, defaults.get(key)) {
                (Some(property), ..) | (None, false, Some(property)) => property,
                (None, true, _) => return Choice::Unknown,
                (None, false, None) => return Choice::Unset,
            };
            let choice = modules.known(modules.value(choice));
            choice
                .filter(|id| modules.kind(*id) == "Literal")
                .map_or(Choice::Unknown, Choice::Is)
        };
        let axes = match settings.get("variants") {
            Some(property) => self.fields(modules, modules.value(property)),
            None => Fields::default(),
        };
        for (axis, group) in &axes.0 {
            let wanted = match selected(axis) {
                Choice::Unset => continue,
                Choice::Unknown => None,
                Choice::Is(id) => match tree.get(id, "value") {
                    Value::Null => continue,
                    value => Some(spelling(value).unwrap_or_default()),
                },
            };
            for (choice, property) in self.fields(modules, modules.value(*group)).0 {
                if wanted.as_ref().is_some_and(|wanted| *wanted != choice) {
                    continue;
                }
                self.choices.push((axis.clone(), choice.clone()));
                let variant = vec![(axis.clone(), Value::Text(choice.as_str().into()))];
                self.visit(modules, modules.value(property), Some(&variant), true);
            }
        }
        if let Some(property) = settings.get("compoundVariants") {
            let list = modules.known(modules.value(property));
            match list.filter(|id| modules.kind(*id) == "ArrayExpression") {
                None => self.unknown = true,
                Some(list) => {
                    for item in tree.list(list, "elements") {
                        let fields = self.fields(modules, node(item));
                        let mut conditions = Variant::new();
                        let mut possible = true;
                        for (key, property) in &fields.0 {
                            if key == "class" || key == "className" {
                                continue;
                            }
                            let Some(value) = modules.literal(modules.value(*property)) else {
                                self.unknown = true;
                                continue;
                            };
                            conditions.push((key.clone(), value.clone()));
                            possible &= match selected(key) {
                                Choice::Unknown => true,
                                Choice::Unset => false,
                                Choice::Is(id) => tree.get(id, "value") == value,
                            };
                        }
                        if possible {
                            self.extras(modules, &fields, Some(&conditions));
                        }
                    }
                }
            }
        }
        self.extras(modules, &options, None);
    }

    fn extras(&mut self, modules: &Modules, fields: &Fields, variant: Option<&Variant>) {
        for key in ["class", "className"] {
            if let Some(property) = fields.get(key) {
                self.visit(modules, modules.value(property), variant, true);
            }
        }
    }

    /// `wrapped` arguments of a class helper can also be arrays and objects.
    fn visit(
        &mut self,
        modules: &Modules,
        expression: Option<Id>,
        variant: Option<&Variant>,
        wrapped: bool,
    ) {
        let id = modules.known(expression);
        let Some(id) = id.filter(|id| self.seen.insert(*id)) else {
            self.unknown = true;
            return;
        };
        let tree = &modules.tree;
        let child = |key| tree.child(id, key);
        match modules.kind(id) {
            "Literal" => match tree.get(id, "value") {
                Value::Text(text) => self.record(id, text, variant),
                Value::Null | Value::Bool(_) => {}
                _ => self.unknown = true,
            },
            "TemplateLiteral" => {
                let quasi = tree.list(id, "quasis").first().and_then(node);
                let text = quasi
                    .and_then(|quasi| tree.child(quasi, "value"))
                    .and_then(|value| tree.text(value, "cooked"));
                match text.filter(|_| tree.list(id, "expressions").is_empty()) {
                    Some(text) => self.record(id, text, variant),
                    None => self.unknown = true,
                }
            }
            "ConditionalExpression" => {
                let test = modules.literal(child("test")).map(truthy);
                if test != Some(false) {
                    self.visit(modules, child("consequent"), variant, wrapped);
                }
                if test != Some(true) {
                    self.visit(modules, child("alternate"), variant, wrapped);
                }
            }
            "LogicalExpression" => {
                let and = tree.text(id, "operator").is_some_and(|op| &**op == "&&");
                let or = tree.text(id, "operator").is_some_and(|op| &**op == "||");
                if let Some(left) = modules.literal(child("left")) {
                    let right = match (and, or) {
                        (true, _) => truthy(left),
                        (_, true) => !truthy(left),
                        _ => *left == Value::Null,
                    };
                    let side = if right { "right" } else { "left" };
                    self.visit(modules, child(side), variant, wrapped);
                } else {
                    if !and {
                        self.visit(modules, child("left"), variant, wrapped);
                    }
                    self.visit(modules, child("right"), variant, wrapped);
                }
            }
            "ArrayExpression" if wrapped => {
                for item in tree.list(id, "elements") {
                    self.visit(modules, node(item), variant, wrapped);
                }
            }
            "ObjectExpression" if wrapped => {
                for (key, property) in self.fields(modules, Some(id)).0 {
                    let flag = modules.literal(modules.value(property));
                    if flag.is_none_or(truthy) {
                        let name = tree.child(property, "key").unwrap_or(property);
                        self.record(name, &key, variant);
                    }
                }
            }
            "MemberExpression" => {
                let map = self.fields(modules, child("object"));
                let key = if tree.get(id, "computed") == &Value::Bool(true) {
                    modules
                        .literal(child("property"))
                        .filter(|key| **key != Value::Null)
                } else {
                    child("property").map(|name| tree.get(name, "name"))
                };
                match key {
                    // Any entry of a finite map can be chosen.
                    None => {
                        let name = child("property").filter(|id| modules.kind(*id) == "Identifier");
                        if let Some(name) = name.and_then(|id| tree.text(id, "name")) {
                            let keys = map.0.iter().map(|(key, _)| key.clone());
                            self.maps.push((name.clone(), keys.collect()));
                        }
                        for (_, property) in map.0 {
                            self.visit(modules, modules.value(property), variant, wrapped);
                        }
                    }
                    Some(key) => match spelling(key).and_then(|key| map.get(&key)) {
                        Some(property) => {
                            self.visit(modules, modules.value(property), variant, wrapped);
                        }
                        None => self.unknown = true,
                    },
                }
            }
            "CallExpression" => {
                let factory = modules.known(child("callee"));
                let recipe = factory.filter(|id| {
                    modules.kind(*id) == "CallExpression" && modules.helper(*id) == Some("cva")
                });
                if let Some(factory) = recipe {
                    self.recipe(modules, factory, id);
                } else if modules.helper(id).is_some_and(|kind| kind != "cva")
                    || factory.is_some_and(|id| modules.forwards(id))
                {
                    for argument in tree.list(id, "arguments") {
                        self.visit(modules, node(argument), variant, true);
                    }
                } else {
                    self.unknown = true;
                }
            }
            _ => self.unknown = true,
        }
        self.seen.remove(&id);
    }
}

/// Static properties of an inline style object.
#[derive(Default)]
pub struct Inline {
    pub properties: Vec<(String, Value)>,
    pub unknown: bool,
    seen: HashSet<Id>,
}

pub fn inline(modules: &Modules, expression: Id) -> Inline {
    let mut result = Inline::default();
    result.visit(modules, Some(expression));
    result
}

impl Inline {
    fn visit(&mut self, modules: &Modules, expression: Option<Id>) {
        let tree = &modules.tree;
        let id = modules.known(expression);
        let id = id.filter(|id| modules.kind(*id) == "ObjectExpression");
        let Some(id) = id.filter(|id| self.seen.insert(*id)) else {
            self.unknown = true;
            self.properties.clear();
            return;
        };
        for property in tree.list(id, "properties").iter().filter_map(node) {
            if modules.kind(property) == "SpreadElement" {
                self.visit(modules, tree.child(property, "argument"));
                continue;
            }
            let Some(key) = modules.key(property) else {
                self.properties.clear();
                self.unknown = true;
                continue;
            };
            let known = self.properties.iter().position(|(name, _)| *name == key);
            match modules.literal(modules.value(property)) {
                Some(value @ (Value::Text(_) | Value::Number(_))) => match known {
                    Some(index) => self.properties[index].1 = value.clone(),
                    None => self.properties.push((key, value.clone())),
                },
                _ => {
                    known.map(|index| self.properties.remove(index));
                    self.unknown = true;
                }
            }
        }
        self.seen.remove(&id);
    }
}
