//! Static CSS observations. Context retains enclosing rules in outermost-first order.
use crate::{Error, Span};
use alloc::vec::Vec;

#[derive(Default, Debug)]
pub struct Index<'a> {
    pub paths: Vec<&'a str>,
    pub declarations: Vec<Declaration<'a>>,
    pub references: Vec<Reference<'a>>,
    pub utilities: Vec<Utility<'a>>,
    pub diagnostics: Vec<Error>,
}

#[derive(Debug)]
pub struct Declaration<'a> {
    pub name: &'a str,
    pub value: &'a str,
    pub span: Span,
    pub context: Vec<&'a str>,
}
impl Declaration<'_> {
    pub fn is_theme(&self) -> bool {
        self.context
            .iter()
            .any(|rule| rule.split_whitespace().next() == Some("@theme"))
    }
}

#[derive(Debug)]
pub struct Utility<'a> {
    pub raw: &'a str,
    pub span: Span,
    pub context: Vec<&'a str>,
}

#[derive(Debug)]
pub struct Reference<'a> {
    pub fallback: Option<&'a str>,
    pub name: &'a str,
    pub span: Span,
    pub context: Vec<&'a str>,
}

impl<'a> Index<'a> {
    /// All possible bindings in encounter order, without inferring cascade priority.
    pub fn definitions<'b>(&'b self, name: &'b str) -> impl Iterator<Item = &'b Declaration<'a>> {
        self.declarations
            .iter()
            .filter(move |d| d.name.starts_with("--") && d.name == name)
    }

    pub fn add(&mut self, path: &'a str, text: &'a str) {
        let source = self.paths.len();
        self.paths.push(path);
        if !path.ends_with(".css") {
            self.markup(text, source);
            return;
        }
        let mut context = Vec::new();
        let mut start = 0;
        let (mut code, comment) = mask(text);
        // Keep separators inside balanced functions (e.g. data URLs).
        let mut depth = 0;
        let mut open = 0;
        for i in 0..code.len() {
            match code[i] {
                b'{' | b'}' => depth = 0,
                b'(' => {
                    if depth == 0 {
                        open = i;
                    }
                    depth += 1;
                }
                b')' if depth > 0 => {
                    depth -= 1;
                    if depth == 0 {
                        for ch in &mut code[open..i] {
                            if *ch == b';' {
                                *ch = b'_';
                            }
                        }
                    }
                }
                _ => (),
            }
        }
        // Semicolons and closing braces synchronize even after an unfinished function.
        for (i, ch) in code.iter().copied().chain([0]).enumerate() {
            if start == i && ch == b' ' {
                start += 1;
                continue;
            }
            if i < text.len() && !matches!(ch, b'{' | b'}' | b';') {
                continue;
            }
            let part = text[start..i].trim_end();
            if ch == b'{' {
                context.push(part);
            } else {
                if !part.is_empty() {
                    // An empty property in an editor can lack even its semicolon.
                    // Recover only when the next line starts another property.
                    let mut pending = part;
                    while let Some((line, tail)) = pending.split_once('\n') {
                        let line = line.trim_end();
                        let tail = tail.trim_start();
                        if !line.ends_with(':')
                            || !tail.split_once(':').is_some_and(|(key, _)| {
                                let key = key.trim_end();
                                !key.is_empty() && key.bytes().all(ident)
                            })
                        {
                            break;
                        }
                        self.statement(text, source, line, &context);
                        pending = tail;
                    }
                    self.statement(text, source, pending, &context);
                }
                if ch == b'}' && context.pop().is_none() {
                    self.diagnostics
                        .push(locate(text, source, &text[i..=i]).error("unexpected closing brace"));
                }
            }
            start = i + 1;
        }
        if let Some(offset) = comment {
            self.diagnostics
                .push(locate(text, source, &text[offset..]).error("unclosed comment"));
        }
        for rule in context {
            self.diagnostics
                .push(locate(text, source, rule).error("unclosed block"));
        }
    }

    fn statement(&mut self, text: &'a str, source: usize, part: &'a str, context: &[&'a str]) {
        if let Some(classes) = part.strip_prefix("@apply") {
            self.classes(text, source, classes, context);
            return;
        }
        if part.starts_with('@') {
            return;
        }
        let span = locate(text, source, part);
        let invalid = span.error("incomplete declaration");
        let (code, _) = mask(part);
        let Some(colon) = code.iter().position(|&b| b == b':') else {
            self.diagnostics.push(invalid);
            return;
        };
        let name = trimmed(part, &code, 0, colon);
        let value = trimmed(part, &code, colon + 1, part.len());
        let first = self.references.len();
        if name.is_empty() || value.is_empty() || !self.scan_value(text, source, value, context) {
            self.references.truncate(first);
            self.diagnostics.push(invalid);
            return;
        }
        self.declarations.push(Declaration {
            name,
            value,
            span,
            context: context.to_vec(),
        });
    }

    fn markup(&mut self, text: &'a str, source: usize) {
        for (start, _) in text.match_indices("class") {
            if start > 0 && ident(text.as_bytes()[start - 1]) {
                continue;
            }
            let tail = &text[start + 5..];
            let Some(rhs) = tail
                .strip_prefix("Name")
                .unwrap_or(tail)
                .trim_start()
                .strip_prefix('=')
            else {
                continue;
            };
            let rhs = rhs.trim_start().trim_start_matches('{').trim_start();
            let Some(quote @ ('"' | '\'' | '`')) = rhs.chars().next() else {
                continue;
            };
            if let Some((classes, _)) = rhs[1..].split_once(quote) {
                self.classes(text, source, classes, &[]);
            }
        }
    }

    fn classes(&mut self, text: &'a str, source: usize, classes: &'a str, context: &[&'a str]) {
        for raw in classes.split_ascii_whitespace() {
            let candidate = raw.trim_end_matches('!');
            let shorthand = candidate
                .rsplit_once("-(")
                .and_then(|(_, v)| v.strip_suffix(')'));
            if !(candidate.contains('[') && candidate.contains(']')) && shorthand.is_none() {
                continue;
            }
            let span = locate(text, source, raw);
            let first = self.references.len();
            if !self.scan_value(text, source, raw, context) {
                self.references.truncate(first);
                self.diagnostics.push(span.error("incomplete utility"));
                continue;
            }
            if let Some(arg) = shorthand {
                let name = arg.rsplit(':').next().unwrap_or(arg);
                if name.starts_with("--") {
                    self.references.push(Reference {
                        name,
                        fallback: None,
                        span: locate(text, source, name),
                        context: context.to_vec(),
                    });
                }
            }
            self.utilities.push(Utility {
                raw,
                span,
                context: context.to_vec(),
            });
        }
    }

    fn scan_value(
        &mut self,
        text: &'a str,
        source: usize,
        value: &'a str,
        context: &[&'a str],
    ) -> bool {
        let (code, _) = mask(value);
        let mut stack = Vec::new();
        let first = self.references.len();
        for (i, &ch) in code.iter().enumerate() {
            match ch {
                BAD_STRING => return false,
                b'(' => stack.push(i),
                b')' => {
                    let Some(open) = stack.pop() else {
                        return false;
                    };
                    if open < 3
                        || !code[open - 3..open].eq_ignore_ascii_case(b"var")
                        || (open > 3 && ident(code[open - 4]))
                    {
                        continue;
                    }
                    let start = open + 1;
                    let comma = code[start..i]
                        .iter()
                        .position(|&b| b == b',')
                        .map_or(i, |n| start + n);
                    let name = trimmed(value, &code, start, comma);
                    let fallback = (comma < i).then(|| value[comma + 1..i].trim());
                    if !name.starts_with("--")
                        || name.len() == 2
                        || name.contains(char::is_whitespace)
                    {
                        return false;
                    }
                    self.references.push(Reference {
                        name,
                        fallback,
                        span: locate(text, source, &value[open - 3..=i]),
                        context: context.to_vec(),
                    });
                }
                _ => (),
            }
        }
        self.references[first..].sort_unstable_by_key(|r| r.span.start);
        stack.is_empty()
    }
}

fn ident(ch: u8) -> bool {
    ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_') || ch >= 128
}

// Trim comments as well as whitespace, retaining the original spelling.
fn trimmed<'a>(text: &'a str, code: &[u8], mut start: usize, mut end: usize) -> &'a str {
    while start < end && code[start] == b' ' {
        start += 1;
    }
    while end > start && code[end - 1] == b' ' {
        end -= 1;
    }
    &text[start..end]
}

const BAD_STRING: u8 = 0;

// Hide punctuation in comments, strings and escapes without shifting offsets.
// Return the start of any unterminated trailing comment.
fn mask(text: &str) -> (Vec<u8>, Option<usize>) {
    let mut code = text.as_bytes().to_vec();
    let mut i = 0;
    while i < code.len() {
        let start = i;
        let ch = code[i];
        i += 1;
        match ch {
            b'/' if code.get(i) == Some(&b'*') => {
                i += 1;
                let Some(end) = text[i..].find("*/") else {
                    code[start..].fill(b' ');
                    return (code, Some(start));
                };
                i += end + 2;
                code[start..i].fill(b' ');
            }
            b'\'' | b'"' => {
                let mut closed = false;
                while i < code.len() {
                    let c = code[i];
                    if matches!(c, b'\r' | b'\n' | 12) {
                        break;
                    }
                    i += 1;
                    if c == ch {
                        closed = true;
                        break;
                    }
                    if c == b'\\' && i < code.len() {
                        i += 1;
                    }
                }
                code[start..i].fill(b'_');
                if !closed {
                    code[start] = BAD_STRING;
                }
            }
            b'\\' if i < code.len() => {
                code[i] = b'_';
                i += 1;
            }
            _ if ch.is_ascii_whitespace() => code[start] = b' ',
            _ => (),
        }
    }
    (code, None)
}

// All slices come directly from the same input buffer.
fn locate(text: &str, source: usize, slice: &str) -> Span {
    let start = slice.as_ptr() as usize - text.as_ptr() as usize;
    Span {
        source,
        start,
        end: start + slice.len(),
    }
}
