//! Ordered JSON with source ranges and verbatim scalar spelling.
use alloc::{collections::BTreeMap, string::String, vec::Vec};
use core::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    /// Document merge number or file index in the CSS index.
    pub source: usize,
    /// Half-open UTF-8 byte offsets.
    pub start: usize,
    pub end: usize,
}

impl Span {
    pub fn range(self) -> Range<usize> {
        self.start..self.end
    }
    pub(crate) fn error(self, message: &'static str) -> Error {
        Error {
            message,
            span: self,
            previous: None,
        }
    }
}
#[derive(Debug)]
pub struct Error {
    pub message: &'static str,
    pub span: Span,
    pub previous: Option<Span>,
}
pub(crate) type Result<T> = core::result::Result<T, Error>;

#[derive(Debug, Clone)]
pub struct Node {
    pub span: Span,
    pub raw: String,
    pub(crate) kind: Kind,
}
#[derive(Debug, Clone)]
pub(crate) enum Kind {
    Object(Vec<(Node, Node)>),
    Array(Vec<Node>),
    Text(String),
    ImportedReference(String),
    Scalar,
}
impl Node {
    pub fn text(&self) -> Result<&str> {
        match &self.kind {
            Kind::Text(s) | Kind::ImportedReference(s) => Ok(s),
            _ => Err(self.span.error("expected string")),
        }
    }
    pub fn object(&self) -> Result<&[(Node, Node)]> {
        match &self.kind {
            Kind::Object(o) => Ok(o),
            _ => Err(self.span.error("expected object")),
        }
    }
    pub fn array(&self) -> Result<&[Node]> {
        match &self.kind {
            Kind::Array(a) => Ok(a),
            _ => Err(self.span.error("expected array")),
        }
    }
    pub fn find(&self, key: &str) -> Option<&Node> {
        self.object()
            .ok()?
            .iter()
            .find(|(k, _)| k.text().ok() == Some(key))
            .map(|(_, v)| v)
    }
    pub fn get(&self, key: &str) -> Result<&Node> {
        self.find(key)
            .ok_or(self.span.error("missing required field"))
    }
    pub fn write(&self, out: &mut String) {
        match &self.kind {
            Kind::Object(o) => {
                out.push('{');
                for (i, (k, v)) in o.iter().enumerate() {
                    if i > 0 {
                        out.push(',')
                    }
                    out.push_str(&k.raw);
                    out.push(':');
                    v.write(out);
                }
                out.push('}');
            }
            Kind::Array(a) => {
                out.push('[');
                for (i, v) in a.iter().enumerate() {
                    if i > 0 {
                        out.push(',')
                    }
                    v.write(out);
                }
                out.push(']');
            }
            // References are restricted to a validated scale name and decimal step.
            Kind::ImportedReference(s) => {
                out.push('"');
                out.push_str(s);
                out.push('"');
            }
            _ => out.push_str(&self.raw),
        }
    }
}

pub(crate) fn unique(names: &mut BTreeMap<String, Span>, name: String, span: Span) -> Result<()> {
    if let Some(previous) = names.insert(name, span) {
        let (previous, span) = if (previous.source, previous.start) > (span.source, span.start) {
            (span, previous)
        } else {
            (previous, span)
        };
        return Err(Error {
            message: "duplicate name or generated identifier",
            span,
            previous: Some(previous),
        });
    }
    Ok(())
}

pub fn parse(text: &str, source: usize) -> Result<Node> {
    document(text, source, false)
}

/// Parse a configuration file written for JavaScript tools, which accept a
/// repeated key and use its last value. Documents need [`parse`] instead.
pub fn parse_config(text: &str) -> Result<Node> {
    document(text, 0, true)
}

fn document(text: &str, source: usize, replace: bool) -> Result<Node> {
    let mut p = Parser {
        text,
        source,
        pos: 0,
        replace,
    };
    let root = p.value(0)?;
    p.space();
    if p.pos != text.len() {
        return Err(p.invalid());
    }
    Ok(root)
}

struct Parser<'a> {
    text: &'a str,
    source: usize,
    pos: usize,
    /// Whether a repeated key replaces the earlier one.
    replace: bool,
}
impl Parser<'_> {
    fn span(&self, start: usize) -> Span {
        Span {
            source: self.source,
            start,
            end: self.pos,
        }
    }
    fn invalid(&self) -> Error {
        self.span(self.pos).error("invalid JSON")
    }
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.pos).copied()
    }
    fn eat(&mut self, c: u8) -> bool {
        if self.peek() == Some(c) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1
        }
    }
    fn digits(&mut self) -> Result<()> {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1
        }
        if start == self.pos {
            return Err(self.invalid());
        }
        Ok(())
    }
    fn scalar(&mut self) -> Result<()> {
        for literal in ["true", "false", "null"] {
            if self.text[self.pos..].starts_with(literal) {
                self.pos += literal.len();
                return Ok(());
            }
        }
        self.eat(b'-');
        if !self.eat(b'0') {
            self.digits()?
        }
        if self.eat(b'.') {
            self.digits()?
        }
        if self.eat(b'e') || self.eat(b'E') {
            if !self.eat(b'+') {
                self.eat(b'-');
            }
            self.digits()?;
        }
        Ok(())
    }
    fn next(&mut self) -> Result<char> {
        let c = self.text[self.pos..]
            .chars()
            .next()
            .ok_or_else(|| self.invalid())?;
        self.pos += c.len_utf8();
        Ok(c)
    }
    fn hex4(&mut self) -> Result<u32> {
        let mut code = 0;
        for _ in 0..4 {
            code = code * 16 + self.next()?.to_digit(16).ok_or_else(|| self.invalid())?
        }
        Ok(code)
    }
    fn unicode(&mut self) -> Result<char> {
        let mut code = self.hex4()?;
        if (0xd800..=0xdbff).contains(&code) {
            if !self.eat(b'\\') || !self.eat(b'u') {
                return Err(self.invalid());
            }
            let low = self.hex4()?;
            if !(0xdc00..=0xdfff).contains(&low) {
                return Err(self.invalid());
            }
            code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        }
        char::from_u32(code).ok_or_else(|| self.invalid())
    }
    fn string(&mut self) -> Result<Node> {
        let start = self.pos;
        if !self.eat(b'"') {
            return Err(self.invalid());
        }
        let mut s = String::new();
        loop {
            match self.next()? {
                '"' => break,
                '\\' => s.push(match self.next()? {
                    c @ ('"' | '/' | '\\') => c,
                    'b' => '\x08',
                    'f' => '\x0c',
                    'n' => '\n',
                    'r' => '\r',
                    't' => '\t',
                    'u' => self.unicode()?,
                    _ => return Err(self.invalid()),
                }),
                c if c < ' ' => return Err(self.invalid()),
                c => s.push(c),
            }
        }
        Ok(Node {
            span: self.span(start),
            raw: self.text[start..self.pos].into(),
            kind: Kind::Text(s),
        })
    }
    fn value(&mut self, depth: usize) -> Result<Node> {
        self.space();
        if depth > 64 {
            return Err(self.span(self.pos).error("JSON nesting exceeds 64"));
        }
        let start = self.pos;
        let kind = match self.peek() {
            Some(b'"') => return self.string(),
            Some(b'{') => {
                self.pos += 1;
                self.space();
                let mut fields = Vec::new();
                let mut names = BTreeMap::new();
                if !self.eat(b'}') {
                    loop {
                        self.space();
                        let key = self.string()?;
                        let repeated = unique(&mut names, key.text()?.into(), key.span);
                        if !self.replace {
                            repeated?;
                        } else if repeated.is_err() {
                            fields.retain(|(k, _): &(Node, Node)| k.text().ok() != key.text().ok());
                        }
                        self.space();
                        if !self.eat(b':') {
                            return Err(self.invalid());
                        }
                        fields.push((key, self.value(depth + 1)?));
                        self.space();
                        if self.eat(b'}') {
                            break;
                        }
                        if !self.eat(b',') {
                            return Err(self.invalid());
                        }
                    }
                }
                Kind::Object(fields)
            }
            Some(b'[') => {
                self.pos += 1;
                self.space();
                let mut items = Vec::new();
                if !self.eat(b']') {
                    loop {
                        items.push(self.value(depth + 1)?);
                        self.space();
                        if self.eat(b']') {
                            break;
                        }
                        if !self.eat(b',') {
                            return Err(self.invalid());
                        }
                    }
                }
                Kind::Array(items)
            }
            _ => {
                self.scalar()?;
                Kind::Scalar
            }
        };
        Ok(Node {
            span: self.span(start),
            raw: self.text[start..self.pos].into(),
            kind,
        })
    }
}

impl Node {
    pub fn field_mut(&mut self, key: &str) -> Result<&mut Node> {
        let Kind::Object(fields) = &mut self.kind else {
            return Err(self.span.error("expected object"));
        };
        fields
            .iter_mut()
            .find(|(k, _)| k.text().ok() == Some(key))
            .map(|(_, v)| v)
            .ok_or(self.span.error("missing required field"))
    }
}
