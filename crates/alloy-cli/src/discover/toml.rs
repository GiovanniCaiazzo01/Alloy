//! The TOML that `alloy.toml` needs: tables, strings, arrays and inline tables.
//! Other scalars are kept as text. Unsupported syntax is an error, not a guess.
use std::iter::Peekable;
use std::str::Chars;

#[derive(Debug, PartialEq)]
pub enum Value {
    Text(String),
    Other(String),
    List(Vec<Value>),
    Table(Table),
}

pub type Table = Vec<(String, Value)>;

pub fn find<'a>(table: &'a Table, key: &str) -> Option<&'a Value> {
    table
        .iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value)
}

impl Value {
    pub fn table(&self) -> Option<&Table> {
        match self {
            Value::Table(table) => Some(table),
            _ => None,
        }
    }

    /// The strings in a list, or an error for any other value.
    pub fn strings(&self) -> Result<Vec<&str>, String> {
        let Value::List(items) = self else {
            return Err("expected a list of strings in alloy.toml".into());
        };
        items
            .iter()
            .map(|item| match item {
                Value::Text(text) => Ok(text.as_str()),
                _ => Err("expected a list of strings in alloy.toml".into()),
            })
            .collect()
    }
}

type Result<T, E = String> = std::result::Result<T, E>;

struct Parser<'a> {
    rest: Peekable<Chars<'a>>,
    line: usize,
}

pub fn parse(text: &str) -> Result<Table> {
    let mut parser = Parser {
        rest: text.chars().peekable(),
        line: 1,
    };
    let mut root = Table::new();
    let mut path = Vec::new();
    let mut declared: Vec<Vec<String>> = Vec::new();
    loop {
        parser.space(true)?;
        match parser.rest.peek() {
            None => return Ok(root),
            Some('[') => {
                parser.next();
                if parser.rest.peek() == Some(&'[') {
                    return Err(parser.error("arrays of tables are not supported"));
                }
                path = parser.keys()?;
                parser.expect(']')?;
                if declared.contains(&path) {
                    return Err(parser.error("this table is defined twice"));
                }
                descend(&mut root, &path).ok_or_else(|| parser.error("expected a table"))?;
                declared.push(path.clone());
            }
            Some(_) => {
                let table =
                    descend(&mut root, &path).ok_or_else(|| parser.error("expected a table"))?;
                parser.pair(table)?;
            }
        }
        parser.end_of_line()?;
    }
}

/// Find or create a nested table.
fn descend<'a>(mut table: &'a mut Table, path: &[String]) -> Option<&'a mut Table> {
    for key in path {
        let at = match table.iter().position(|(name, _)| name == key) {
            Some(at) => at,
            None => {
                table.push((key.clone(), Value::Table(Table::new())));
                table.len() - 1
            }
        };
        let Value::Table(next) = &mut table[at].1 else {
            return None;
        };
        table = next;
    }
    Some(table)
}

impl Parser<'_> {
    fn error(&self, message: &str) -> String {
        format!("alloy.toml line {}: {message}", self.line)
    }

    fn next(&mut self) -> Option<char> {
        let c = self.rest.next();
        if c == Some('\n') {
            self.line += 1;
        }
        c
    }

    fn eat(&mut self, expected: char) -> bool {
        self.rest.next_if_eq(&expected).is_some()
    }

    fn expect(&mut self, expected: char) -> Result<()> {
        self.space(false)?;
        if self.eat(expected) {
            return Ok(());
        }
        Err(self.error(&format!("expected `{expected}`")))
    }

    /// Skip blanks and comments, and line breaks where they are allowed.
    fn space(&mut self, lines: bool) -> Result<()> {
        while let Some(&c) = self.rest.peek() {
            match c {
                ' ' | '\t' => {}
                '\r' | '\n' if lines => {}
                '#' => {
                    while self.rest.next_if(|c| *c != '\n').is_some() {}
                    continue;
                }
                _ => break,
            }
            self.next();
        }
        Ok(())
    }

    fn end_of_line(&mut self) -> Result<()> {
        self.space(false)?;
        self.eat('\r');
        match self.next() {
            None | Some('\n') => Ok(()),
            Some(_) => Err(self.error("unexpected text after the value")),
        }
    }

    fn keys(&mut self) -> Result<Vec<String>> {
        let mut keys = Vec::new();
        loop {
            self.space(false)?;
            keys.push(match self.rest.peek() {
                Some('"' | '\'') => self.string()?,
                _ => {
                    let bare = |c: &char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-');
                    let key = self.word(bare);
                    if key.is_empty() {
                        return Err(self.error("expected a key"));
                    }
                    key
                }
            });
            self.space(false)?;
            if !self.eat('.') {
                return Ok(keys);
            }
        }
    }

    fn word(&mut self, accept: impl Fn(&char) -> bool) -> String {
        std::iter::from_fn(|| self.rest.next_if(&accept)).collect()
    }

    fn pair(&mut self, table: &mut Table) -> Result<()> {
        let mut path = self.keys()?;
        self.expect('=')?;
        let value = self.value()?;
        let key = path.pop().unwrap();
        let table = descend(table, &path).ok_or_else(|| self.error("expected a table"))?;
        if find(table, &key).is_some() {
            return Err(self.error(&format!("`{key}` is defined twice")));
        }
        table.push((key, value));
        Ok(())
    }

    fn value(&mut self) -> Result<Value> {
        self.space(false)?;
        match self.rest.peek() {
            Some('"' | '\'') => Ok(Value::Text(self.string()?)),
            Some('[') => {
                self.next();
                let mut items = Vec::new();
                loop {
                    self.space(true)?;
                    if self.eat(']') {
                        return Ok(Value::List(items));
                    }
                    items.push(self.value()?);
                    self.space(true)?;
                    if !self.eat(',') {
                        self.expect(']')?;
                        return Ok(Value::List(items));
                    }
                }
            }
            Some('{') => {
                self.next();
                let mut table = Table::new();
                self.space(false)?;
                if self.eat('}') {
                    return Ok(Value::Table(table));
                }
                loop {
                    self.pair(&mut table)?;
                    self.space(false)?;
                    if !self.eat(',') {
                        self.expect('}')?;
                        return Ok(Value::Table(table));
                    }
                }
            }
            _ => {
                let accept = |c: &char| {
                    c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '_' | '.' | ':')
                };
                let word = self.word(accept);
                if word.is_empty() {
                    return Err(self.error("expected a value"));
                }
                Ok(Value::Other(word))
            }
        }
    }

    fn string(&mut self) -> Result<String> {
        let quote = self.next().unwrap();
        let mut out = String::new();
        loop {
            match self.next() {
                None | Some('\n') => return Err(self.error("unclosed string")),
                Some(c) if c == quote => {
                    if out.is_empty() && self.rest.peek() == Some(&quote) {
                        return Err(self.error("multi-line strings are not supported"));
                    }
                    return Ok(out);
                }
                Some('\\') if quote == '"' => {
                    let escape = self.next();
                    out.push(match escape {
                        Some('b') => '\u{8}',
                        Some('t') => '\t',
                        Some('n') => '\n',
                        Some('f') => '\u{c}',
                        Some('r') => '\r',
                        Some('e') => '\u{1b}',
                        Some(c @ ('"' | '\\')) => c,
                        Some(c @ ('x' | 'u' | 'U')) => {
                            let size = match c {
                                'x' => 2,
                                'u' => 4,
                                _ => 8,
                            };
                            let digits: String = (0..size).filter_map(|_| self.next()).collect();
                            let valid = digits.len() == size
                                && digits.bytes().all(|b| b.is_ascii_hexdigit());
                            valid
                                .then(|| u32::from_str_radix(&digits, 16).ok())
                                .flatten()
                                .and_then(char::from_u32)
                                .ok_or_else(|| self.error("invalid character escape"))?
                        }
                        _ => return Err(self.error("invalid escape")),
                    });
                }
                Some(c) => out.push(c),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_supported_forms() {
        let table = parse(
            "roots = [ # members\r\n  \"apps/*\", 'C:\\raw',\r\n]\nlimit = 3\n\
             overrides.\".\" = { entries = [\"a\\u00e9.ts\"], storybook = [] }\n\
             [overrides.\"packages/ui\"] # one package\nframeworks = [\"react\"]\n",
        )
        .unwrap();
        let roots = find(&table, "roots").unwrap().strings().unwrap();
        assert_eq!(roots, ["apps/*", "C:\\raw"]);
        assert_eq!(find(&table, "limit"), Some(&Value::Other("3".into())));
        let overrides = find(&table, "overrides").unwrap().table().unwrap();
        let entries = |package| find(overrides, package).unwrap().table().unwrap();
        let strings = |package, key| find(entries(package), key).unwrap().strings().unwrap();
        assert_eq!(strings(".", "entries"), ["aé.ts"]);
        assert_eq!(strings("packages/ui", "frameworks"), ["react"]);
    }

    #[test]
    fn rejects_what_it_cannot_represent() {
        for (text, reason) in [
            ("a = 1\na = 2", "line 2: `a` is defined twice"),
            ("[a]\n[a]", "defined twice"),
            ("a = 1\n[a]", "expected a table"),
            ("[[a]]", "not supported"),
            ("a = \"\"\"x\"\"\"", "not supported"),
            ("a = \"x", "unclosed string"),
            ("a = \"\\q\"", "invalid escape"),
            ("a = [1", "expected `]`"),
            ("a = 1 b = 2", "unexpected text"),
            ("= 1", "expected a key"),
            ("a =", "expected a value"),
        ] {
            let error = parse(text).unwrap_err();
            assert!(error.contains(reason), "{text}: {error}");
        }
    }
}
