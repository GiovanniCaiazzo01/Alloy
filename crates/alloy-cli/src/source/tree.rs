//! JavaScript and TypeScript syntax trees in the ESTree shape. Analysis follows
//! names between files, so every node of a scan lives in one list.
use oxc_allocator::Allocator;
use oxc_parser::Parser;
use oxc_span::SourceType;
use std::{
    borrow::Cow,
    collections::HashSet,
    hash::{BuildHasherDefault, Hasher},
    rc::Rc,
};

pub type Id = usize;
pub type Name = Rc<str>;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    /// JavaScript spelling.
    Number(String),
    Text(Name),
    /// A regular expression or a big integer.
    Other,
    Node(Id),
    List(Vec<Value>),
}

#[derive(Clone, Debug)]
pub struct Node {
    /// ESTree type, `Reference` for an import, `Module` for a template file, or
    /// empty for a plain object.
    pub kind: Name,
    /// UTF-8 byte range.
    pub start: usize,
    pub end: usize,
    pub file: Option<usize>,
    pub scope: Option<usize>,
    pub parent: Option<Id>,
    /// The module an import resolves to.
    pub target: Option<usize>,
    fields: Vec<(Name, Value)>,
}

#[derive(Default)]
pub struct Tree {
    nodes: Vec<Node>,
    names: HashSet<Name, BuildHasherDefault<Fnv>>,
}

/// Names come from the project itself and are short, so speed matters more
/// than resistance to crafted collisions.
struct Fnv(u64);

impl Default for Fnv {
    fn default() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }
}

impl Hasher for Fnv {
    fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 = (self.0 ^ u64::from(*byte)).wrapping_mul(0x100_0000_01b3);
        }
    }

    fn finish(&self) -> u64 {
        self.0
    }
}

impl Node {
    /// A copy whose children have other numbers.
    fn moved(&self, number: impl Fn(Id) -> Id + Copy) -> Self {
        fn value_of(value: &Value, number: impl Fn(Id) -> Id + Copy) -> Value {
            match value {
                Value::Node(id) => Value::Node(number(*id)),
                Value::List(items) => {
                    Value::List(items.iter().map(|item| value_of(item, number)).collect())
                }
                other => other.clone(),
            }
        }
        let fields = self.fields.iter();
        Self {
            fields: fields
                .map(|(key, field)| (key.clone(), value_of(field, number)))
                .collect(),
            kind: self.kind.clone(),
            ..*self
        }
    }
}

impl std::ops::Index<Id> for Tree {
    type Output = Node;
    fn index(&self, id: Id) -> &Node {
        &self.nodes[id]
    }
}

impl std::ops::IndexMut<Id> for Tree {
    fn index_mut(&mut self, id: Id) -> &mut Node {
        &mut self.nodes[id]
    }
}

impl Tree {
    pub fn add(&mut self, kind: &str, fields: Vec<(&str, Value)>) -> Id {
        let kind = self.name(kind);
        let fields = fields.into_iter();
        let fields = fields.map(|(key, value)| (self.name(key), value)).collect();
        self.nodes.push(Node {
            kind,
            fields,
            start: 0,
            end: 0,
            file: None,
            scope: None,
            parent: None,
            target: None,
        });
        self.nodes.len() - 1
    }

    pub fn len(&self) -> usize {
        self.nodes.len()
    }

    /// Share repeated field, type and variable names.
    pub fn name(&mut self, text: &str) -> Name {
        if let Some(name) = self.names.get(text) {
            return name.clone();
        }
        let name: Name = text.into();
        self.names.insert(name.clone());
        name
    }

    /// A field value. Absent fields are null.
    pub fn get(&self, id: Id, key: &str) -> &Value {
        let field = self[id].fields.iter().find(|(name, _)| &**name == key);
        field.map_or(&Value::Null, |(_, value)| value)
    }

    pub fn child(&self, id: Id, key: &str) -> Option<Id> {
        match self.get(id, key) {
            Value::Node(child) => Some(*child),
            _ => None,
        }
    }

    pub fn text(&self, id: Id, key: &str) -> Option<&Name> {
        match self.get(id, key) {
            Value::Text(text) => Some(text),
            _ => None,
        }
    }

    pub fn list(&self, id: Id, key: &str) -> &[Value] {
        match self.get(id, key) {
            Value::List(items) => items,
            _ => &[],
        }
    }

    pub fn set(&mut self, id: Id, key: &str, value: Value) {
        let key = self.name(key);
        let fields = &mut self[id].fields;
        fields.retain(|(name, _)| *name != key);
        fields.push((key, value));
    }

    /// Syntax nodes directly below this one, in field order.
    pub fn children(&self, id: Id) -> Vec<Id> {
        let mut found = Vec::new();
        for (_, value) in &self[id].fields {
            match value {
                Value::Node(child) => found.push(*child),
                Value::List(items) => found.extend(items.iter().filter_map(node)),
                _ => {}
            }
        }
        found.retain(|child| !self[*child].kind.is_empty());
        found
    }

    /// Nodes from `first` on, which must not refer to earlier ones.
    pub fn copy(&self, first: Id) -> Vec<Node> {
        let nodes = self.nodes[first..].iter();
        nodes.map(|node| node.moved(|id| id - first)).collect()
    }

    /// Add copied nodes and return the first one.
    pub fn paste(&mut self, nodes: &[Node]) -> Id {
        let first = self.nodes.len();
        let nodes = nodes.iter();
        self.nodes
            .extend(nodes.map(|node| node.moved(|id| id + first)));
        first
    }

    /// Parse one file and return its `Program`, or the first syntax error.
    pub fn parse(&mut self, source: &str, kind: SourceType) -> Result<Id, String> {
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, kind).parse();
        if let Some(error) = parsed.errors.first() {
            return Err(error.message.to_string());
        }
        if parsed.panicked {
            return Err("cannot parse this file".into());
        }
        let json = parsed.program.to_estree_ts_json(false);
        let mut reader = Reader {
            tree: self,
            text: &json,
            pos: 0,
        };
        match reader.value() {
            Value::Node(program) => Ok(program),
            _ => Err("cannot read the syntax tree".into()),
        }
    }
}

pub fn node(value: &Value) -> Option<Id> {
    match value {
        Value::Node(id) => Some(*id),
        _ => None,
    }
}

/// Reads the compact JSON that Oxc writes. It is always well formed.
struct Reader<'a, 't> {
    tree: &'t mut Tree,
    text: &'a str,
    pos: usize,
}

impl<'a> Reader<'a, '_> {
    fn peek(&self) -> u8 {
        self.text.as_bytes().get(self.pos).copied().unwrap_or(0)
    }

    fn eat(&mut self, byte: u8) -> bool {
        let found = self.peek() == byte;
        // Rust 1.85 miscompiles `self.pos += usize::from(found)` in release
        // builds: the position stays the same and reading never ends.
        if found {
            self.pos += 1;
        }
        found
    }

    fn value(&mut self) -> Value {
        match self.peek() {
            b'"' => {
                let text = self.string();
                Value::Text(self.tree.name(&text))
            }
            b'{' => self.object(),
            b'[' => {
                self.pos += 1;
                let mut items = Vec::new();
                while !self.eat(b']') && self.pos < self.text.len() {
                    items.push(self.value());
                    self.eat(b',');
                }
                Value::List(items)
            }
            _ => match self.word() {
                "null" => Value::Null,
                "true" => Value::Bool(true),
                "false" => Value::Bool(false),
                number => Value::Number(number.into()),
            },
        }
    }

    /// A number, `true`, `false` or `null`.
    fn word(&mut self) -> &'a str {
        let rest = &self.text[self.pos..];
        let mut bytes = rest.bytes();
        let end = bytes.position(|byte| matches!(byte, b',' | b']' | b'}'));
        let end = end.unwrap_or(rest.len());
        self.pos += end;
        &rest[..end]
    }

    fn object(&mut self) -> Value {
        self.pos += 1;
        let id = self.tree.add("", Vec::new());
        let mut fields = Vec::new();
        let mut other = false;
        while !self.eat(b'}') && self.pos < self.text.len() {
            let key = self.string();
            self.eat(b':');
            if matches!(&*key, "start" | "end") {
                let offset = self.word().parse().unwrap_or(0);
                let node = &mut self.tree[id];
                *(if key == "start" {
                    &mut node.start
                } else {
                    &mut node.end
                }) = offset;
                self.eat(b',');
                continue;
            }
            let value = self.value();
            self.eat(b',');
            match (&*key, value) {
                (_, Value::Null) => {}
                // An absent list is empty.
                (_, Value::List(items)) if items.is_empty() => {}
                ("type", Value::Text(kind)) => self.tree[id].kind = kind,
                (key, value) => {
                    other |= matches!(key, "regex" | "bigint");
                    fields.push((self.tree.name(key), value));
                }
            }
        }
        if other && &*self.tree[id].kind == "Literal" {
            fields.retain(|(key, _)| &**key != "value");
            fields.push((self.tree.name("value"), Value::Other));
        }
        self.tree[id].fields = fields;
        Value::Node(id)
    }

    fn string(&mut self) -> Cow<'a, str> {
        self.pos += 1;
        let mut out = String::new();
        loop {
            let rest = &self.text[self.pos..];
            let mut bytes = rest.bytes();
            let Some(end) = bytes.position(|byte| matches!(byte, b'"' | b'\\')) else {
                self.pos = self.text.len();
                return out.into();
            };
            if out.is_empty() && rest.as_bytes()[end] == b'"' {
                self.pos += end + 1;
                return rest[..end].into();
            }
            out.push_str(&rest[..end]);
            self.pos += end + 1;
            if rest.as_bytes()[end] == b'"' {
                return out.into();
            }
            let escape = self.peek();
            self.pos += 1;
            match escape {
                b'b' => out.push('\x08'),
                b'f' => out.push('\x0c'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' => {
                    let mut units = vec![self.unit()];
                    while self.text[self.pos..].starts_with("\\u") {
                        self.pos += 2;
                        units.push(self.unit());
                    }
                    // JavaScript strings can hold half of a surrogate pair.
                    out.push_str(&String::from_utf16_lossy(&units));
                }
                byte => out.push(char::from(byte)),
            }
        }
    }

    fn unit(&mut self) -> u16 {
        let digits = self.text.get(self.pos..self.pos + 4).unwrap_or("");
        self.pos += 4;
        u16::from_str_radix(digits, 16).unwrap_or(0xfffd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literals_keep_their_javascript_value() {
        let mut tree = Tree::default();
        let source = r#"f("\u00e9\n\"é", 1e3, .50, true, null, /x/u, 10n, "\ud800")"#;
        let program = tree.parse(source, SourceType::jsx()).unwrap();
        let statement = node(&tree.list(program, "body")[0]).unwrap();
        let call = tree.child(statement, "expression").unwrap();
        let arguments = tree.list(call, "arguments").iter().filter_map(node);
        let values: Vec<_> = arguments.map(|id| tree.get(id, "value").clone()).collect();
        assert_eq!(
            values,
            [
                Value::Text("é\n\"é".into()),
                Value::Number("1000".into()),
                Value::Number("0.5".into()),
                Value::Bool(true),
                Value::Null,
                Value::Other,
                Value::Other,
                Value::Text("\u{fffd}".into()),
            ]
        );
        assert!(tree.parse("const = 1", SourceType::jsx()).is_err());
    }
}
