//! Deterministic stylesheet and reference-preserving token exports.
mod library;
use crate::{json, Document, Identity, Value};
use alloc::{
    collections::BTreeSet,
    format,
    string::{String, ToString},
    vec::Vec,
};
use core::fmt::Write;
use library::quote;
pub use library::request;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Css,
    Tailwind,
    TailwindV3,
    Scss,
    Json,
}
pub struct Output {
    pub content: String,
    pub warnings: Vec<String>,
}
type Result<T> = core::result::Result<T, String>;

fn diagnostic(e: crate::Error) -> String {
    let mut message = located(e.message, e.span);
    if let Some(crate::Span { start, end, .. }) = e.previous {
        write!(message, ", previously at bytes {start}..{end}").unwrap();
    }
    message
}

fn located(message: &str, span: crate::Span) -> String {
    format!("{message} at bytes {}..{}", span.start, span.end)
}

/// Errors end with the half-open UTF-8 byte range that library requests return as `span`.
pub fn compile(source: &str, format: Format) -> Result<Output> {
    let root = json::parse(source, 0).map_err(diagnostic)?;
    let mut span = root.span;
    compile_root(root, format, &mut span).map_err(|e| match e {
        CompileError::Source(e) => diagnostic(e),
        CompileError::Message(m) => located(&m, span),
    })
}

enum CompileError {
    Source(crate::Error),
    Message(String),
}

fn compile_root(
    root: Node,
    format: Format,
    span: &mut crate::Span,
) -> core::result::Result<Output, CompileError> {
    if root.find("format").and_then(|v| v.text().ok()).is_some() {
        return portable(
            &Document::from_root(root).map_err(CompileError::Source)?,
            format,
        )
        .map_err(CompileError::Message);
    }
    dtcg(resolver(root).map_err(CompileError::Message)?, format, span)
        .map_err(CompileError::Message)
}

fn resolver(root: Node) -> Result<super::Resolver> {
    let manifest = match root.find("version").and_then(|n| n.text().ok()) {
        Some("2025.10") => true,
        Some(_) => return Err("unsupported resolver version".into()),
        None => false,
    };
    Ok(super::Resolver { root, manifest })
}

mod scss;
mod tailwind_v3;

#[derive(Default)]
struct Sheet {
    scss: Option<scss::Variables>,
    preset: Option<tailwind_v3::Preset>,
    names: BTreeSet<String>,
    declarations: String,
    utilities: String,
    tailwind: bool,
    warnings: BTreeSet<String>,
}
impl Sheet {
    fn new(format: Format) -> Self {
        Self {
            scss: (format == Format::Scss).then(scss::Variables::default),
            preset: (format == Format::TailwindV3).then(tailwind_v3::Preset::default),
            tailwind: format == Format::Tailwind,
            ..Self::default()
        }
    }
    fn variable(&mut self, name: &str, value: &str) -> Result<()> {
        if let Some(vars) = &mut self.scss {
            if !self.names.insert(name.replace('_', "-")) {
                return Err(format!("duplicate SCSS variable ${name}"));
            }
            return vars.insert(name, value);
        }
        if !self.names.insert(name.into()) {
            return Err(format!("duplicate CSS variable --{name}"));
        }
        if let Some(preset) = &mut self.preset {
            if !preset.insert(name, value) {
                self.warnings
                    .insert(format!("--{name}: no Tailwind v3 theme key, token omitted"));
            }
            return Ok(());
        }
        writeln!(self.declarations, "  --{name}: {value};").unwrap();
        Ok(())
    }
    fn typography(
        &mut self,
        name: &str,
        family: &str,
        size: &str,
        line: &str,
        spacing: &str,
        weight: &str,
    ) -> Result<()> {
        let base = format!("text-{name}");
        self.variable(&base, size)?;
        self.variable(&format!("{base}--line-height"), line)?;
        self.variable(&format!("{base}--letter-spacing"), spacing)?;
        if self.scss.is_some() {
            return Ok(());
        }
        if let Some(preset) = &mut self.preset {
            if family != "var(--font-sans)" {
                self.warnings.insert(format!(
                    "{base}: Tailwind v3 font sizes omit the font family, add a font-* utility"
                ));
            }
            preset.typography(name, size, line, spacing, weight);
            return Ok(());
        }
        let prefix = if self.tailwind { "@utility " } else { "." };
        writeln!(self.utilities,"{prefix}type-{name} {{\n  font-family: {family};\n  font-size: var(--{base});\n  line-height: var(--{base}--line-height);\n  letter-spacing: var(--{base}--letter-spacing);\n  font-weight: {weight};\n}}").unwrap();
        Ok(())
    }
    fn render(self, font: Option<&str>) -> Result<Output> {
        if let Some(vars) = self.scss {
            return Ok(Output {
                content: vars.render()?,
                warnings: self.warnings.into_iter().collect(),
            });
        }
        if let Some(preset) = self.preset {
            return Ok(Output {
                content: preset.render()?,
                warnings: self.warnings.into_iter().collect(),
            });
        }
        let mut content = String::new();
        if self.tailwind {
            content.push_str("/* Alloy tokens */\n@import \"tailwindcss\";\n");
            if let Some(font) = font {
                writeln!(content,"@import url(\"https://fonts.googleapis.com/css2?family={}:wght@300;400;500;600;700;800&display=swap\");",font.replace(' ',"%20")).unwrap();
            }
            content.push_str("\n@theme {\n");
        } else {
            content.push_str(":root {\n");
        }
        content.push_str(self.declarations.trim_end());
        content.push_str("\n}\n");
        if !self.utilities.is_empty() {
            content.push('\n');
            content.push_str(&self.utilities);
        }
        Ok(Output {
            content,
            warnings: self.warnings.into_iter().collect(),
        })
    }
}

fn portable(doc: &Document, format: Format) -> Result<Output> {
    if format == Format::Json {
        return Ok(Output {
            content: doc.export() + "\n",
            warnings: Vec::new(),
        });
    }
    let font = doc
        .root
        .get("theme")
        .and_then(|t| t.get("fontFamily"))
        .and_then(|f| f.text())
        .map_err(diagnostic)?;
    let mut sheet = Sheet::new(format);
    sheet.variable("font-sans", &format!("\"{font}\", sans-serif"))?;
    // Document retains Studio group order. Sort only the numeric steps within each scale.
    for section in doc.tokens().chunk_by(|a, b| match (&a.id, &b.id) {
        (Identity::Primitive(a, _), Identity::Primitive(b, _)) => a == b,
        _ => core::mem::discriminant(&a.id) == core::mem::discriminant(&b.id),
    }) {
        sheet.declarations.push('\n');
        let mut section: Vec<_> = section.iter().collect();
        if matches!(section[0].id, Identity::Primitive(..)) {
            section.sort_by_key(|t| &t.id);
        }
        for t in section {
            match (&t.id, &t.value) {
                (Identity::Primitive(scale, step), Value::Color(c)) => {
                    sheet.variable(&format!("color-{scale}-{step}"), c)?
                }
                (Identity::Role(name), Value::Color(c)) => {
                    sheet.variable(&format!("color-{name}"), c)?
                }
                (Identity::Role(name), Value::Alias(Identity::Primitive(scale, step))) => sheet
                    .variable(
                        &format!("color-{name}"),
                        &format!("var(--color-{scale}-{step})"),
                    )?,
                (
                    Identity::Typography(name),
                    Value::Typography {
                        size,
                        line_height,
                        letter_spacing,
                        weight,
                    },
                ) => {
                    if sheet.scss.is_some() {
                        sheet.variable(&format!("text-{name}--font-family"), "var(--font-sans)")?;
                        sheet
                            .variable(&format!("text-{name}--font-weight"), &weight.to_string())?;
                    }
                    sheet.typography(
                        name,
                        "var(--font-sans)",
                        size,
                        line_height,
                        letter_spacing,
                        &weight.to_string(),
                    )?
                }
                (Identity::Breakpoint(name), Value::Breakpoint(v)) => {
                    sheet.variable(&format!("breakpoint-{name}"), v)?
                }
                _ => return Err("unexpected portable token".into()),
            }
        }
    }
    if format == Format::Scss {
        return sheet.render(Some(font));
    }
    let theme = field(&doc.root, "theme")?;
    let mut overrides = Vec::new();
    for (name, token) in field(theme, "typography")?.object().map_err(diagnostic)? {
        if let Some(sizes) = token.find("sizes") {
            for (at, size) in sizes.object().map_err(diagnostic)? {
                let width = text(field(field(theme, "breakpoints")?, text(at)?)?)?;
                overrides.push(tailwind_v3::Override {
                    px: pixels(width)?,
                    width: width.into(),
                    name: text(name)?.into(),
                    size: text(size)?.into(),
                });
            }
        }
    }
    overrides.sort_by(|a, b| a.px.total_cmp(&b.px));
    if let Some(preset) = &mut sheet.preset {
        preset.overrides = overrides;
        return sheet.render(Some(font));
    }
    let mut output = sheet.render(Some(font))?;
    for o in overrides {
        let (width, name, size) = (o.width, o.name, o.size);
        writeln!(
            output.content,
            "@media (min-width: {width}) {{
  :root {{ --text-{name}: {size}; }}
}}"
        )
        .unwrap();
    }
    Ok(output)
}

// Match Studio's 16px media-query baseline for em and rem.
fn pixels(width: &str) -> Result<f64> {
    let n = width.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let factor = if width.ends_with("px") { 1.0 } else { 16.0 };
    Ok(n.parse::<f64>().map_err(|_| "invalid width")? * factor)
}

mod composite;
use super::{expressions::number, Tokens};
use crate::json::Node;
use alloc::collections::BTreeMap;

fn field<'a>(node: &'a Node, key: &str) -> Result<&'a Node> {
    node.find(key).ok_or_else(|| format!("missing {key}"))
}
fn text(node: &Node) -> Result<&str> {
    node.text().map_err(|_| "expected string".into())
}

fn name(path: &str, ty: &str, token: &Node) -> Result<String> {
    let first = path.split('.').next().unwrap();
    let category = token
        .find("$extensions")
        .and_then(|n| n.find("alloy"))
        .and_then(|n| n.find("category"))
        .and_then(|n| n.text().ok())
        .unwrap_or(first);
    let prefix = match (ty, category) {
        ("dimension", "spacing" | "space") => "spacing",
        ("dimension", "radii" | "radius") => "radius",
        ("dimension", "breakpoint" | "breakpoints") => "breakpoint",
        ("number", "opacity") => "opacity",
        ("typography", _) => "text",
        ("fontFamily", _) => "font",
        ("fontWeight", _) => "font-weight",
        ("strokeStyle", _) => "stroke-style",
        ("gradient", _) => "background-image",
        _ => ty,
    };
    let (head, rest) = path.split_once('.').unwrap_or(("", path));
    let strip = head == prefix
        || head.strip_suffix('s') == Some(prefix)
        || matches!(
            (prefix, head),
            ("radius", "radii")
                | ("spacing", "space")
                | ("text", "typography")
                | ("background-image", "gradient" | "gradients")
                | ("font", "fontFamily")
                | ("font-weight", "fontWeight")
        );
    let key = if strip { rest } else { path };
    let key = key.strip_suffix(".$root").unwrap_or(key).replace('.', "-");
    if key.is_empty()
        || !key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err(format!("invalid CSS name at {path}"));
    }
    Ok(format!("{prefix}-{key}"))
}

fn reference(v: &Node) -> Option<String> {
    if let Ok(s) = v.text() {
        return Some(s.strip_prefix('{')?.strip_suffix('}')?.into());
    }
    let ptr = v.find("$ref")?.text().ok()?;
    Some(
        ptr.strip_prefix("#/")?
            .strip_suffix("/$value")?
            .split('/')
            .map(super::unescape)
            .collect::<Vec<_>>()
            .join("."),
    )
}

struct Renderer<'a> {
    names: &'a BTreeMap<String, String>,
    path: &'a str,
    sheet: &'a mut Sheet,
}
impl Renderer<'_> {
    fn value(&mut self, ty: &str, raw: &Node, v: &Node) -> Result<String> {
        if let Some(target) = reference(raw) {
            let key = self
                .names
                .get(&target)
                .ok_or_else(|| format!("unknown reference {target}"))?;
            return Ok(format!("var(--{key})"));
        }
        if let Some(pointer) = raw.find("$ref") {
            // Typography exposes individual variables for all five components.
            if let Some((path, field)) = text(pointer)?
                .strip_prefix("#/")
                .and_then(|p| p.split_once("/$value/"))
            {
                let path = path
                    .split('/')
                    .map(super::unescape)
                    .collect::<Vec<_>>()
                    .join(".");
                if let Some(key) = self.names.get(&path).filter(|k| k.starts_with("text-")) {
                    let suffix = match field {
                        "fontSize" => "",
                        "fontFamily" => "--font-family",
                        "fontWeight" => "--font-weight",
                        "lineHeight" => "--line-height",
                        "letterSpacing" => "--letter-spacing",
                        _ => return self.flatten_pointer(ty, v),
                    };
                    return Ok(format!("var(--{key}{suffix})"));
                }
            }
            return self.flatten_pointer(ty, v);
        }
        self.literal(ty, raw, v)
    }
    fn flatten_pointer(&mut self, ty: &str, v: &Node) -> Result<String> {
        self.sheet
            .warnings
            .insert(format!("{}: component pointer flattened", self.path));
        self.literal(ty, v, v)
    }
    fn literal(&mut self, ty: &str, raw: &Node, v: &Node) -> Result<String> {
        match ty {
            "dimension" => {
                let unit = text(field(v, "unit")?)?;
                let n = self.part(raw, v, "value", "number")?;
                if n.starts_with("var(") {
                    Ok(format!("calc({n} * 1{unit})"))
                } else {
                    Ok(format!("{n}{unit}"))
                }
            }
            "number" => Ok(number(v)?.to_string()),
            "color" => {
                let space = text(field(v, "colorSpace")?)?;
                let components = field(v, "components")?
                    .array()
                    .map_err(|_| "expected color channels")?;
                if components.len() != 3 {
                    return Err("expected three color channels".into());
                }
                let mut parts = Vec::new();
                let sources = raw.find("components").and_then(|a| a.array().ok());
                for (i, c) in components.iter().enumerate() {
                    let source = sources.and_then(|a| a.get(i)).unwrap_or(c);
                    number(c)?;
                    parts.push(self.value("number", source, c)?);
                }
                let mut channels = parts.join(" ");
                if let Some(a) = v.find("alpha") {
                    let alpha = number(a)?;
                    if !(0.0..=1.0).contains(&alpha) {
                        return Err("invalid alpha".into());
                    }
                    write!(channels, " / {}", self.part(raw, v, "alpha", "number")?).unwrap();
                }
                match space {
                    "srgb" | "display-p3" | "srgb-linear" | "a98-rgb" | "prophoto-rgb"
                    | "rec2020" | "xyz-d50" | "xyz-d65" => Ok(format!("color({space} {channels})")),
                    "oklab" | "oklch" | "lab" | "lch" => Ok(format!("{space}({channels})")),
                    _ => Err(format!("unsupported color space {space}")),
                }
            }
            _ => self.composite(ty, raw, v),
        }
    }
}

fn dtcg(resolver: super::Resolver, format: Format, span: &mut crate::Span) -> Result<Output> {
    let mut tokens = Tokens {
        viewport: Some(1280.0),
        ..Tokens::default()
    };
    if let Err(e) = resolver.select(&[], &mut tokens) {
        *span = tokens.at.unwrap_or(*span);
        return Err(e);
    }
    if tokens.definitions.is_empty() {
        return Err("no tokens".into());
    }
    let mut sheet = Sheet::new(format);
    let mut names = BTreeMap::new();
    let mut resolved = BTreeMap::new();
    for (path, (_, token)) in tokens.definitions.clone() {
        *span = token.span;
        let result = tokens.lookup(&path, &mut Vec::new(), 0);
        // An alias can fail in a declaration it reaches.
        *span = tokens.at.unwrap_or(*span);
        let (ty, value) = result?;
        if format != Format::Json {
            names.insert(path.clone(), name(&path, &ty, token)?);
            let expression = token
                .find("$extensions")
                .and_then(|n| n.find("alloy"))
                .and_then(|n| n.find("expression"))
                .is_some();
            let raw = if expression {
                sheet.warnings.insert(format!(
                    "{path}: Alloy expression flattened at a 1280px viewport"
                ));
                &value
            } else {
                field(token, "$value")?
            };
            resolved.insert(path, (ty, raw.clone(), value));
        }
    }
    if format == Format::Json {
        return Ok(Output {
            content: resolver.export() + "\n",
            warnings: Vec::new(),
        });
    }
    // JSON keeps the authored metadata. CSS projects only the selected context.
    if resolver.manifest {
        sheet
            .warnings
            .insert("resolver manifest flattened to default context".into());
    }
    let mut omitted: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for (path, (ty, raw, v)) in resolved {
        let token = tokens.definitions[&path].1;
        *span = token.span;
        for field in ["$description", "$deprecated", "$extensions"] {
            // Alloy's own extension is applied or reported above.
            let lost = token.find(field).is_some_and(|value| {
                field != "$extensions"
                    || value.object().map_or(true, |keys| {
                        keys.iter().any(|(key, _)| key.text().ok() != Some("alloy"))
                    })
            });
            if lost {
                omitted.entry(field).or_default().push(path.clone());
            }
        }
        let key = &names[&path];
        // A version 3 theme takes literals, so every alias uses its resolved value.
        let raw = if format == Format::TailwindV3 {
            v.clone()
        } else {
            raw
        };
        if key.starts_with("opacity-") && !(0.0..=1.0).contains(&number(&v)?) {
            return Err(format!("{path}: opacity must be between 0 and 1"));
        }
        let mut renderer = Renderer {
            names: &names,
            path: &path,
            sheet: &mut sheet,
        };
        if ty == "typography" {
            renderer
                .typography(key, &raw, &v)
                .map_err(|e| format!("{path}: {e}"))?;
            continue;
        }
        let flatten = format == Format::Tailwind
            && key.starts_with("breakpoint-")
            && (reference(&raw).is_some()
                || raw.find("$ref").is_some()
                || raw.find("value").and_then(reference).is_some());
        if flatten {
            renderer.sheet.warnings.insert(format!(
                "{path}: breakpoint alias flattened for media queries"
            ));
        }
        let value = renderer
            .value(&ty, if flatten { &v } else { &raw }, &v)
            .map_err(|e| format!("{path}: {e}"))?;
        sheet.variable(key, &value)?;
    }
    for (field, paths) in omitted {
        sheet
            .warnings
            .insert(format!("{field} omitted from {}", paths.join(", ")));
    }
    sheet.render(None)
}
