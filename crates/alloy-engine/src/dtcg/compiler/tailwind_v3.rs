use super::*;

// Longer prefixes come first so font-weight-* never lands in fontFamily.
const SECTIONS: [(&str, &str); 9] = [
    ("background-image-", "backgroundImage"),
    ("font-weight-", "fontWeight"),
    ("breakpoint-", "screens"),
    ("spacing-", "spacing"),
    ("opacity-", "opacity"),
    ("radius-", "borderRadius"),
    ("shadow-", "boxShadow"),
    ("color-", "colors"),
    ("font-", "fontFamily"),
];

pub(super) struct Override {
    pub(super) px: f64,
    pub(super) width: String,
    pub(super) name: String,
    pub(super) size: String,
}

struct Text {
    name: String,
    size: String,
    line: String,
    spacing: String,
    weight: String,
}

/// A Tailwind v3 preset. Version 3 reads literal theme values, so aliases
/// resolve here instead of staying live as in the version 4 output.
#[derive(Default)]
pub(super) struct Preset {
    variables: BTreeMap<String, String>,
    sections: BTreeMap<&'static str, Vec<(String, String)>>,
    text: Vec<Text>,
    pub(super) overrides: Vec<Override>,
}

impl Preset {
    /// Returns false when Tailwind v3 has no theme key for the variable.
    pub(super) fn insert(&mut self, name: &str, value: &str) -> bool {
        self.variables.insert(name.into(), value.into());
        if name.starts_with("text-") {
            return true;
        }
        let Some((key, section)) = SECTIONS
            .iter()
            .find_map(|(prefix, section)| Some((name.strip_prefix(prefix)?, *section)))
        else {
            return false;
        };
        self.sections
            .entry(section)
            .or_default()
            .push((key.into(), value.into()));
        true
    }

    pub(super) fn typography(
        &mut self,
        name: &str,
        size: &str,
        line: &str,
        spacing: &str,
        weight: &str,
    ) {
        self.text.push(Text {
            name: name.into(),
            size: size.into(),
            line: line.into(),
            spacing: spacing.into(),
            weight: weight.into(),
        });
    }

    fn literal<'a>(&'a self, value: &'a str) -> Result<&'a str> {
        let mut value = value;
        // Validated documents have no cycles. The bound keeps a defect finite.
        for _ in 0..=self.variables.len() {
            let Some(name) = value
                .strip_prefix("var(--")
                .and_then(|v| v.strip_suffix(')'))
            else {
                return Ok(value);
            };
            value = self
                .variables
                .get(name)
                .ok_or_else(|| format!("unknown variable --{name}"))?;
        }
        Err("cyclic variable".into())
    }

    fn section(&self, out: &mut String, indent: &str, section: &str) -> Result<()> {
        let Some(entries) = self.sections.get(section) else {
            return Ok(());
        };
        let mut rows = Vec::new();
        for (key, value) in entries {
            rows.push((key, self.literal(value)?));
        }
        if section == "screens" {
            // Version 3 emits media queries in configuration order.
            let mut sorted = Vec::new();
            for (key, value) in rows {
                sorted.push((pixels(value)?, key, value));
            }
            sorted.sort_by(|a, b| a.0.total_cmp(&b.0));
            rows = sorted.into_iter().map(|(_, k, v)| (k, v)).collect();
        }
        writeln!(out, "{indent}{section}: {{").unwrap();
        for (key, value) in rows {
            writeln!(out, "{indent}  {}: {},", quote(key), quote(value)).unwrap();
        }
        writeln!(out, "{indent}}},").unwrap();
        Ok(())
    }

    pub(super) fn render(self) -> Result<String> {
        let mut out = String::from(
            "/* Alloy tokens */\n/** @type {import('tailwindcss').Config} */\nexport default {\n  content: [],\n  theme: {\n",
        );
        // Replacing the default screens keeps the combined order ascending.
        self.section(&mut out, "    ", "screens")?;
        out.push_str("    extend: {\n");
        for section in self.sections.keys().filter(|key| **key != "screens") {
            self.section(&mut out, "      ", section)?;
        }
        if !self.text.is_empty() {
            out.push_str("      fontSize: {\n");
            for t in &self.text {
                let size = if self.overrides.iter().any(|o| o.name == t.name) {
                    format!("var(--text-{})", t.name)
                } else {
                    self.literal(&t.size)?.into()
                };
                writeln!(
                    out,
                    "        {}: [{}, {{ lineHeight: {}, letterSpacing: {}, fontWeight: {} }}],",
                    quote(&t.name),
                    quote(&size),
                    quote(self.literal(&t.line)?),
                    quote(self.literal(&t.spacing)?),
                    quote(self.literal(&t.weight)?),
                )
                .unwrap();
            }
            out.push_str("      },\n");
        }
        out.push_str("    },\n  },\n");
        self.responsive(&mut out)?;
        out.push_str("};\n");
        Ok(out)
    }

    // Font sizes cannot vary by screen in a version 3 theme. A base rule sets
    // the variable that the affected sizes read.
    fn responsive(&self, out: &mut String) -> Result<()> {
        if self.overrides.is_empty() {
            return Ok(());
        }
        out.push_str("  plugins: [\n    ({ addBase }) => addBase([\n");
        for t in &self.text {
            if self.overrides.iter().any(|o| o.name == t.name) {
                writeln!(
                    out,
                    "      {{ \":root\": {{ {}: {} }} }},",
                    quote(&format!("--text-{}", t.name)),
                    quote(self.literal(&t.size)?)
                )
                .unwrap();
            }
        }
        for o in &self.overrides {
            writeln!(
                out,
                "      {{ {}: {{ \":root\": {{ {}: {} }} }} }},",
                quote(&format!("@media (min-width: {})", o.width)),
                quote(&format!("--text-{}", o.name)),
                quote(&o.size)
            )
            .unwrap();
        }
        out.push_str("    ]),\n  ],\n");
        Ok(())
    }
}
