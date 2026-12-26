use crate::{json, Span};
use alloc::{format, string::String, vec::Vec};
use core::fmt::Write;

pub(super) fn quote(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '\0'..='\x1f' => write!(out, "\\u{:04x}", c as u32).unwrap(),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

fn range(span: Span) -> String {
    format!(
        r#"{{"source":{},"start":{},"end":{}}}"#,
        span.source, span.start, span.end
    )
}

fn failure(message: &str, span: Span, previous: Option<Span>) -> String {
    format!(
        r#"{{"ok":false,"message":{},"span":{},"previous":{}}}"#,
        quote(message),
        range(span),
        previous.map(range).unwrap_or_else(|| "null".into())
    )
}

/// Execute a JSON library request on native and WebAssembly targets.
/// Source spans refer to the decoded source string, in UTF-8 bytes.
pub fn request(input: &str) -> String {
    execute(input).unwrap_or_else(|e| failure(e.message, e.span, e.previous))
}

fn execute(input: &str) -> json::Result<String> {
    let req = json::parse(input, 0)?;
    let source = req.get("source")?.text()?;
    let root = json::parse(source, 0)?;
    use super::{CompileError, Format};
    let op = req.get("op")?.text()?;
    let format = match op {
        "contrast" => return contrast(&req, root),
        "palette" => return palette(&req, root),
        "merge" => {
            let doc = crate::Document::from_root(root)?.merge(req.get("patch")?.text()?)?;
            return Ok(format!(
                r#"{{"ok":true,"content":{},"warnings":[]}}"#,
                quote(&doc.export())
            ));
        }
        "resolve" => return resolve(&req, root),
        "import" => Format::Json,
        "compile" => match req.get("format")?.text()? {
            "css" => Format::Css,
            "tailwind" => Format::Tailwind,
            "tailwind-v3" => Format::TailwindV3,
            "json" => Format::Json,
            _ => return Err(root.span.error("unknown format")),
        },
        _ => return Err(root.span.error("unknown operation")),
    };
    let mut span = root.span;
    match super::compile_root(root, format, &mut span) {
        Ok(output) => {
            let content = if op == "import" {
                output.content.trim_end()
            } else {
                &output.content
            };
            Ok(format!(
                r#"{{"ok":true,"content":{},"warnings":[{}]}}"#,
                quote(content),
                warnings(&output.warnings)
            ))
        }
        Err(CompileError::Source(e)) => Err(e),
        Err(CompileError::Message(m)) => Ok(failure(&m, span, None)),
    }
}

fn warnings(messages: &[String]) -> String {
    messages
        .iter()
        .map(|m| quote(m))
        .collect::<Vec<_>>()
        .join(",")
}

fn resolve(req: &json::Node, root: json::Node) -> json::Result<String> {
    let path = req.get("path")?.text()?;
    let mut context = Vec::new();
    if let Some(axes) = req.find("context") {
        for (axis, choice) in axes.object()? {
            context.push((axis.text()?, choice.text()?));
        }
    }
    let viewport = req.find("viewportPx").map_or(Ok(1280.0), |v| {
        v.raw
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite() && *n > 0.0)
            .ok_or(root.span.error("invalid viewport"))
    })?;
    let mut span = root.span;
    let resolver = match super::resolver(root) {
        Ok(r) => r,
        Err(m) => return Ok(failure(&m, span, None)),
    };
    let tokens = crate::dtcg::Tokens {
        viewport: Some(viewport),
        ..Default::default()
    };
    Ok(match resolver.run(&context, path, tokens, &mut span) {
        Ok(out) => format!(
            r#"{{"ok":true,"tokenType":{},"content":{},"warnings":[{}]}}"#,
            quote(&out.value.token_type),
            quote(&out.value.json),
            warnings(&out.warnings)
        ),
        Err(m) => failure(&m, span, None),
    })
}

fn palette(req: &json::Node, root: json::Node) -> json::Result<String> {
    use crate::color::{Color, Endpoint, Scale};
    let seed = Color::hex(root.text()?).ok_or(root.span.error("invalid seed color"))?;
    let number = |name, limit: f64| {
        let node = req.get(name)?;
        node.raw
            .parse::<f64>()
            .ok()
            .filter(|n| (-limit..=limit).contains(n))
            .ok_or(node.span.error("invalid palette setting"))
    };
    let hue = number("hue", 180.)?;
    let chroma = number("chroma", 0.4)?;
    let scale = Scale {
        light: Endpoint {
            lightness: 0.96,
            chroma,
            hue_shift: -hue,
        },
        dark: Endpoint {
            lightness: 0.24,
            chroma,
            hue_shift: hue,
        },
    };
    let shades = scale
        .generate(seed)
        .ok_or(root.span.error("invalid chroma"))?;
    let values = shades
        .iter()
        .map(|(step, color)| format!(r#""{step}":"{}""#, color.to_hex().value))
        .collect::<Vec<_>>()
        .join(",");
    Ok(format!(
        r#"{{"ok":true,"content":{},"warnings":[]}}"#,
        quote(&format!("{{{values}}}"))
    ))
}

fn contrast(req: &json::Node, root: json::Node) -> json::Result<String> {
    use crate::{
        color::Color,
        contrast::{evaluate, Level},
    };
    let colors = root
        .array()?
        .iter()
        .map(|n| Color::hex(n.text()?).ok_or(n.span.error("expected hex color")))
        .collect::<json::Result<Vec<_>>>()?;
    let (text, layers) = colors
        .split_first()
        .ok_or(root.span.error("missing text color"))?;
    let level = match req.get("level")?.text()? {
        "A" => Level::A,
        "AA" => Level::AA,
        "AAA" => Level::AAA,
        _ => return Err(req.span.error("unknown WCAG level")),
    };
    let number = |key| {
        let n = req.get(key)?;
        n.raw
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite() && *v > 0.)
            .ok_or(n.span.error("expected positive number"))
    };
    let locks = req.get("locks")?.text()?;
    if !locks.chars().all(|c| "rgb".contains(c)) {
        return Err(req.span.error("unknown channel lock"));
    }
    let content = match evaluate(
        *text,
        layers,
        number("sizePx")?,
        number("weight")?,
        level,
        locks,
    ) {
        None => "null".into(),
        Some(result) => format!(
            r#"{{"ratio":{},"minimum":{},"suggestion":{}}}"#,
            result.ratio,
            result
                .minimum
                .map_or_else(|| String::from("null"), |v| format!("{v}")),
            result
                .suggestion
                .map_or_else(|| String::from("null"), |c| quote(&c.to_hex().value))
        ),
    };
    Ok(format!(
        r#"{{"ok":true,"content":{},"warnings":[]}}"#,
        quote(&content)
    ))
}
