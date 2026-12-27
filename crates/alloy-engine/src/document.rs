use crate::color::{Color, Endpoint, Lock, Scale};
use crate::json::{self, Kind, Node, Result, Span};
use alloc::{collections::BTreeMap, format, string::String, vec::Vec};

/// Identity within a theme is independent of value, position and source.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Identity {
    Primitive(String, u64),
    Role(String),
    Typography(String),
    Breakpoint(String),
}
#[derive(Debug, PartialEq)]
pub enum Value {
    Color(String),
    Alias(Identity),
    Typography {
        size: String,
        line_height: String,
        letter_spacing: String,
        weight: f64,
    },
    Breakpoint(String),
}

#[derive(Debug)]
pub struct Token {
    pub id: Identity,
    pub value: Value,
    pub span: Span,
    pub original: String,
}

#[derive(Debug)]
pub struct Document {
    pub(crate) root: Node,
    source: usize,
    tokens: Vec<Token>,
}
impl Document {
    pub fn parse(text: &str) -> Result<Self> {
        let root = json::parse(text, 0)?;
        Self::from_root(root)
    }
    pub(crate) fn from_root(mut root: Node) -> Result<Self> {
        let tokens = read(&root)?;
        scale_sources(&mut root)?;
        Ok(Self {
            root,
            tokens,
            source: 0,
        })
    }
    pub fn tokens(&self) -> &[Token] {
        &self.tokens
    }
    pub fn token(&self, id: &Identity) -> Option<&Token> {
        self.tokens.iter().find(|t| t.id == *id)
    }
    pub fn export(&self) -> String {
        let mut out = String::new();
        self.root.write(&mut out);
        out
    }
}

fn step(s: &str, span: Span) -> Result<u64> {
    s.parse()
        .ok()
        .filter(|n: &u64| {
            *n <= 9_007_199_254_740_991
                && s.bytes().all(|c| c.is_ascii_digit())
                && (s == "0" || !s.starts_with('0'))
        })
        .ok_or(span.error("invalid step"))
}

fn read(root: &Node) -> Result<Vec<Token>> {
    let format = root.get("format")?;
    if format.text()? != "alloy/1" {
        return Err(format.span.error("unsupported format"));
    }
    let theme = root.get("theme")?;
    let title = theme.get("name")?;
    if title.text()?.trim().is_empty() {
        return Err(title.span.error("empty theme name"));
    }
    let font = theme.get("fontFamily")?;
    if font.text()?.is_empty()
        || !font
            .text()?
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b' ' | b'_' | b'-'))
    {
        return Err(font.span.error("invalid font family"));
    }
    let mut names = BTreeMap::new();
    let mut tokens = Vec::new();
    let mut add = |id, value, node: &Node| {
        tokens.push(Token {
            id,
            value,
            span: node.span,
            original: node.raw.clone(),
        });
    };
    for (scale, steps) in theme.get("primitives")?.object()? {
        name(scale)?;
        if steps.object()?.is_empty() {
            return Err(steps.span.error("empty scale"));
        }
        for (key, node) in steps.object()? {
            json::unique(
                &mut names,
                format!("--color-{}-{}", scale.text()?, key.text()?),
                key.span,
            )?;
            let id = Identity::Primitive(scale.text()?.into(), step(key.text()?, key.span)?);
            add(id, color(node)?, node);
        }
    }
    if theme.get("primitives")?.object()?.is_empty() {
        return Err(theme.get("primitives")?.span.error("no colors"));
    }
    for role in theme.get("semantics")?.array()? {
        let name = name(role.get("name")?)?;
        json::unique(
            &mut names,
            format!("--color-{name}"),
            role.get("name")?.span,
        )?;
        let node = role.get("value")?;
        let value = match node.text()?.split_once('.') {
            Some((scale, k)) => {
                let n = step(k, node.span)?;
                if theme
                    .get("primitives")?
                    .find(scale)
                    .and_then(|v| v.find(k))
                    .is_none()
                {
                    return Err(node.span.error("unresolved alias"));
                }
                Value::Alias(Identity::Primitive(scale.into(), n))
            }
            None => color(node)?,
        };
        add(Identity::Role(name.into()), value, node);
    }
    for (key, node) in theme.get("typography")?.object()? {
        for suffix in ["", "--line-height", "--letter-spacing"] {
            json::unique(
                &mut names,
                format!("--text-{}{suffix}", key.text()?),
                key.span,
            )?;
        }
        if let Some(sizes) = node.find("sizes") {
            for (at, size) in sizes.object()? {
                theme.get("breakpoints")?.get(at.text()?)?;
                dimension(size, "size")?;
            }
        }
        let weight = node.get("weight")?;
        let value = Value::Typography {
            size: dimension(node.get("size")?, "size")?,
            line_height: dimension(node.get("lineHeight")?, "lineHeight")?,
            letter_spacing: dimension(node.get("letterSpacing")?, "letterSpacing")?,
            weight: weight
                .raw
                .parse()
                .ok()
                .filter(|n| (1.0..=1000.0).contains(n))
                .ok_or(weight.span.error("invalid weight"))?,
        };
        add(Identity::Typography(name(key)?.into()), value, node);
    }
    for (key, node) in theme.get("breakpoints")?.object()? {
        add(
            Identity::Breakpoint(name(key)?.into()),
            Value::Breakpoint(dimension(node, "breakpoint")?),
            node,
        );
    }
    Ok(tokens)
}

/// The color a scale is generated from.
pub(crate) fn source_color(node: &Node) -> Result<Color> {
    Color::parse(node.text()?).ok_or(node.span.error("Unsupported source color. Use hex, color(srgb), color(display-p3), lab(), lch(), oklab() or oklch(). Percentages work only for lightness, RGB channels and alpha."))
}

/// Generation settings, spelled the same in a `palette` request and a stored source.
pub(crate) fn scale_settings(node: &Node) -> Result<Scale> {
    let number = |node: &Node, low: f64, high: f64| {
        node.raw
            .parse::<f64>()
            .ok()
            .filter(|n| (low..=high).contains(n))
            .ok_or(node.span.error("invalid palette setting"))
    };
    let optional = |name, low, high, default| {
        node.find(name)
            .map_or(Ok(default), |node| number(node, low, high))
    };
    let step = |node: &Node| {
        node.raw
            .parse::<u16>()
            .ok()
            .filter(|step| crate::PRIMITIVE_STEPS.contains(step))
            .ok_or(node.span.error("unknown scale step"))
    };
    let hue = number(node.get("hue")?, -180., 180.)?;
    let chroma = number(node.get("chroma")?, 0., 0.4)?;
    let lock = match node.find("lock") {
        None => None,
        Some(node) => {
            let background = node.get("background")?;
            Some(Lock {
                step: step(node.get("step")?)?,
                background: Color::hex(background.text()?)
                    .filter(|c| c.alpha() == 1.)
                    .ok_or(background.span.error("expected an opaque hex background"))?,
                minimum: number(node.get("minimum")?, 1., 21.)?,
            })
        }
    };
    Ok(Scale {
        anchor: node.find("anchor").map_or(Ok(500), step)?,
        light: Endpoint {
            lightness: optional("light", 0., 1., 0.96)?,
            chroma,
            hue_shift: -hue,
        },
        dark: Endpoint {
            lightness: optional("dark", 0., 1., 0.24)?,
            chroma,
            hue_shift: hue,
        },
        lock,
    })
}

/// Validate the optional `scaleSources` and keep only those that still produce
/// their scale. Whatever edits a shade or removes a scale, including versions of
/// Alloy that ignore this field, leaves a source that no longer matches.
fn scale_sources(root: &mut Node) -> Result<()> {
    let theme = root.field_mut("theme")?;
    let Some(sources) = theme.find("scaleSources") else {
        return Ok(());
    };
    let mut kept = Vec::new();
    for (key, source) in sources.object()? {
        let scale = name(key)?;
        if source.raw.len() > 1024 {
            return Err(source.span.error("scale source exceeds 1024 bytes"));
        }
        // Stored settings must not depend on the defaults of a request.
        for setting in ["anchor", "light", "dark"] {
            source.get(setting)?;
        }
        let seed = source_color(source.get("color")?)?;
        let settings = scale_settings(source)?;
        let shades = theme.get("primitives")?.find(scale);
        if shades.is_some_and(|shades| produces(settings, seed, shades)) {
            kept.push(String::from(scale));
        }
    }
    let Kind::Object(fields) = &mut theme.kind else {
        unreachable!()
    };
    fields.retain_mut(|(key, value)| {
        if key.text().ok() != Some("scaleSources") {
            return true;
        }
        if let Kind::Object(sources) = &mut value.kind {
            sources.retain(|(key, _)| key.text().is_ok_and(|k| kept.iter().any(|s| s == k)));
        }
        !kept.is_empty()
    });
    Ok(())
}

/// Whether every generated step has its exported color, however it is spelled.
fn produces(settings: Scale, seed: Color, shades: &Node) -> bool {
    let export = |color: Color| color.to_hex().value;
    settings.generate(seed).is_ok_and(|generated| {
        generated.into_iter().all(|(step, color)| {
            shades
                .find(&format!("{step}"))
                .and_then(|shade| Color::hex(shade.text().ok()?))
                .is_some_and(|shade| export(shade) == export(color))
        })
    })
}

fn name(node: &Node) -> Result<&str> {
    let s = node.text()?;
    if !s.starts_with(|c: char| c.is_ascii_alphabetic())
        || !s
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        || matches!(
            s,
            "constructor"
                | "toString"
                | "valueOf"
                | "toLocaleString"
                | "hasOwnProperty"
                | "isPrototypeOf"
                | "propertyIsEnumerable"
        )
    {
        return Err(node.span.error("invalid token name"));
    }
    Ok(s)
}
fn color(node: &Node) -> Result<Value> {
    let s = node.text()?;
    if !s.strip_prefix('#').is_some_and(|hex| {
        matches!(hex.len(), 3 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit())
    }) {
        return Err(node.span.error("invalid color"));
    }
    Ok(Value::Color(s.into()))
}
fn decimal(s: &str, trailing_dot: bool) -> bool {
    let (a, b) = s.split_once('.').unwrap_or(("", s));
    (!b.is_empty() || (trailing_dot && !a.is_empty()))
        && a.bytes().chain(b.bytes()).all(|c| c.is_ascii_digit())
}
fn dimension(node: &Node, field: &str) -> Result<String> {
    let raw = node.text()?;
    let s = if field == "letterSpacing" {
        raw.strip_prefix('-').unwrap_or(raw)
    } else {
        raw
    };
    let width = field == "breakpoint";
    if (!width && s == "0")
        || (field == "lineHeight" && decimal(s, false))
        || ["px", "em", "rem", "%"].iter().any(|unit| {
            (!width || *unit != "%") && s.strip_suffix(unit).is_some_and(|n| decimal(n, !width))
        })
    {
        Ok(raw.into())
    } else {
        Err(node.span.error("invalid dimension"))
    }
}

impl Document {
    /// Apply a direct theme patch or a validated portable theme atomically.
    /// The base retains its document metadata, role ordering and untouched tokens.
    pub fn merge(&self, text: &str) -> Result<Self> {
        let source = self.source + 1;
        let mut incoming = json::parse(text, source)?;
        let patch = if incoming.find("format").is_some() {
            read(&incoming)?;
            incoming.field_mut("theme")?
        } else {
            &mut incoming
        };
        normalize_patch(patch)?;
        let mut root = self.root.clone();
        let theme = root.field_mut("theme")?;
        let mut changed = false;
        for (key, value) in patch.object()? {
            let field = key.text()?;
            match field {
                "primitives" | "breakpoints" | "typography" => {
                    changed |= !value.object()?.is_empty();
                    overlay(theme.field_mut(field)?, value, field == "primitives")?;
                }
                "semantics" => {
                    changed |= !value.array()?.is_empty();
                    merge_roles(theme.field_mut(field)?, value)?;
                }
                // Sources describe shades and are not tokens on their own.
                "scaleSources" => match theme.field_mut(field) {
                    Ok(sources) => overlay(sources, value, false)?,
                    Err(_) => {
                        if let Kind::Object(fields) = &mut theme.kind {
                            fields.push((key.clone(), value.clone()));
                        }
                    }
                },
                "fontFamily" => *theme.field_mut(field)? = value.clone(),
                _ => {}
            }
        }
        if !changed {
            return Err(patch.span.error("no supported tokens"));
        }
        let tokens = read(&root)?;
        scale_sources(&mut root)?;
        Ok(Self {
            root,
            tokens,
            source,
        })
    }
}

fn overlay(target: &mut Node, patch: &Node, scales: bool) -> Result<()> {
    let Kind::Object(fields) = &mut target.kind else {
        return Err(target.span.error("expected object"));
    };
    for (key, value) in patch.object()? {
        if let Some(pair) = fields
            .iter_mut()
            .find(|(k, _)| k.text().ok() == key.text().ok())
        {
            if scales {
                overlay(&mut pair.1, value, false)?;
            } else {
                *pair = (key.clone(), value.clone());
            }
        } else {
            fields.push((key.clone(), value.clone()));
        }
    }
    Ok(())
}

fn merge_roles(target: &mut Node, patch: &Node) -> Result<()> {
    let Kind::Array(roles) = &mut target.kind else {
        return Err(target.span.error("expected array"));
    };
    let mut names = BTreeMap::new();
    for role in patch.array()? {
        let key = role.get("name")?;
        let id = name(key)?;
        json::unique(&mut names, id.into(), key.span)?;
        if let Some(existing) = roles
            .iter_mut()
            .find(|r| r.find("name").and_then(|n| n.text().ok()) == Some(id))
        {
            *existing = role.clone();
        } else {
            roles.push(role.clone());
        }
    }
    Ok(())
}

// Direct imports in src/utils/import.ts canonicalize collection keys. Portable
// documents read without a merge keep their exact names and references.
fn segment(s: &str) -> String {
    let mut out = String::new();
    let mut lower = false;
    for c in s.trim().chars() {
        if !c.is_ascii_alphanumeric() {
            if !out.is_empty() && !out.ends_with('-') {
                out.push('-')
            }
        } else {
            if lower && c.is_ascii_uppercase() {
                out.push('-')
            }
            out.push(c.to_ascii_lowercase());
        }
        lower = c.is_ascii_lowercase() || c.is_ascii_digit();
    }
    if out.ends_with('-') {
        out.pop();
    }
    out
}

fn reference(raw: &str) -> Option<String> {
    let s = raw.trim();
    let path = s
        .strip_prefix('{')
        .and_then(|v| v.strip_suffix('}'))
        .unwrap_or(s);
    if !path
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.' | b'/'))
    {
        return None;
    }
    let mut parts: Vec<_> = path.split(['.', '/']).map(segment).collect();
    let k = parts.pop()?;
    if parts.is_empty() || k.is_empty() || !k.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let containers = [
        "token",
        "tokens",
        "primitive",
        "primitives",
        "color",
        "colors",
        "semantic",
        "semantics",
        "theme",
        "themes",
        "foundation",
        "foundations",
        "core",
        "global",
        "globals",
    ];
    let scale = parts
        .iter()
        .skip_while(|p| containers.contains(&p.as_str()))
        .cloned()
        .collect::<Vec<_>>()
        .join("-");
    Some(format!("{scale}.{k}"))
}

fn normalize_patch(patch: &mut Node) -> Result<()> {
    let Kind::Object(fields) = &mut patch.kind else {
        return Err(patch.span.error("expected object"));
    };
    for (field, collection) in fields {
        match (field.text()?, &mut collection.kind) {
            (
                "primitives" | "scaleSources" | "breakpoints" | "typography",
                Kind::Object(entries),
            ) => {
                let mut names = BTreeMap::new();
                for (key, token) in entries {
                    if field.text()? == "typography" {
                        defaults(
                            token,
                            r#"{"lineHeight":"120%","letterSpacing":"0","weight":400}"#,
                        )?;
                    }
                    let normalized = segment(key.text()?);
                    json::unique(&mut names, normalized.clone(), key.span)?;
                    key.raw = format!("\"{normalized}\"");
                    key.kind = Kind::Text(normalized);
                }
            }
            ("semantics", Kind::Array(roles)) => {
                for role in roles {
                    defaults(role, r#"{"type":"color"}"#)?;
                    let value = role.field_mut("value")?;
                    if let Some(alias) = reference(value.text()?) {
                        value.kind = Kind::ImportedReference(alias);
                    }
                }
            }
            _ => {}
        }
    }
    Ok(())
}

// Generated fields have no input bytes. Anchor them at the enclosing object.
fn defaults(node: &mut Node, template: &str) -> Result<()> {
    let Kind::Object(fields) = &mut node.kind else {
        return Err(node.span.error("expected object"));
    };
    let anchor = Span {
        end: node.span.start,
        ..node.span
    };
    let Kind::Object(entries) = json::parse(template, anchor.source)?.kind else {
        unreachable!()
    };
    for (mut key, mut value) in entries {
        if !fields.iter().any(|(k, _)| k.text().ok() == key.text().ok()) {
            key.span = anchor;
            value.span = anchor;
            fields.push((key, value));
        }
    }
    Ok(())
}
