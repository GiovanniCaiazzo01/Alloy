use super::*;

// Sass evaluates variables at declaration time. Order generated references
// before their consumers, including references inside composite values.
#[derive(Default)]
pub(super) struct Variables(BTreeMap<String, (String, Vec<String>)>);

impl Variables {
    pub(super) fn insert(&mut self, name: &str, value: &str) -> Result<()> {
        if value.contains("#{") {
            return Err(format!("unsupported SCSS interpolation in {name}"));
        }
        let mut refs = Vec::new();
        let mut result = String::new();
        let mut chars = value.chars();
        let mut quoted = false;
        while let Some(c) = chars.next() {
            if c == '"' {
                quoted = !quoted;
            }
            if !quoted && c == 'v' && chars.as_str().starts_with("ar(--") {
                let (key, rest) = chars.as_str()[5..]
                    .split_once(')')
                    .ok_or("invalid variable")?;
                refs.push(key.to_string());
                write!(result, "${key}").unwrap();
                chars = rest.chars();
            } else {
                result.push(c);
                if quoted && c == '\\' {
                    result.push(chars.next().ok_or("invalid escape")?);
                }
            }
        }
        self.0.insert(name.into(), (result, refs));
        Ok(())
    }

    pub(super) fn render(self) -> Result<String> {
        let mut content = String::new();
        let mut emitted = BTreeSet::new();
        for key in self.0.keys() {
            self.emit(key, &mut emitted, &mut content, 0)?;
        }
        Ok(content)
    }

    fn emit<'a>(
        &'a self,
        key: &'a str,
        emitted: &mut BTreeSet<&'a str>,
        content: &mut String,
        depth: usize,
    ) -> Result<()> {
        if emitted.contains(key) {
            return Ok(());
        }
        if depth > 256 {
            return Err("SCSS reference depth exceeded".into());
        }
        let (value, refs) = self
            .0
            .get(key)
            .ok_or_else(|| format!("unknown SCSS variable ${key}"))?;
        for dependency in refs {
            self.emit(dependency, emitted, content, depth + 1)?;
        }
        writeln!(content, "${key}: {value};").unwrap();
        emitted.insert(key);
        Ok(())
    }
}
