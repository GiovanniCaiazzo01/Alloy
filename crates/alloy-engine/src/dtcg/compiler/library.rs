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
        "inspect" => return inspect(&req, root),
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

type Selection<'a> = (Vec<(&'a str, &'a str)>, f64);

/// The optional context and viewport shared by `resolve` and `inspect`.
fn selection(req: &json::Node, root: Span) -> json::Result<Selection<'_>> {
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
            .ok_or(root.error("invalid viewport"))
    })?;
    Ok((context, viewport))
}

/// Resolve every token of one context. A failing token keeps its own diagnostic.
fn inspect(req: &json::Node, root: json::Node) -> json::Result<String> {
    let (context, viewport) = selection(req, root.span)?;
    let mut span = root.span;
    let resolver = match super::resolver(root) {
        Ok(r) => r,
        Err(m) => return Ok(failure(&m, span, None)),
    };
    let mut tokens = crate::dtcg::Tokens {
        viewport: Some(viewport),
        ..Default::default()
    };
    if let Err(m) = resolver.select(&context, &mut tokens) {
        span = tokens.at.unwrap_or(span);
        return Ok(failure(&m, span, None));
    }
    let mut rows = Vec::new();
    for (path, (ty, token)) in tokens.definitions.clone() {
        let origin = match (token.find("$type"), ty) {
            (Some(_), _) => "token",
            (None, Some(_)) => "group",
            (None, None) => "reference",
        };
        tokens.expanded_bytes = 0;
        let mut row = format!(
            r#"{{"path":{},"span":{},"authored":{}"#,
            quote(&path),
            range(token.span),
            token.find("$value").unwrap().raw
        );
        if let Some(extensions) = token.find("$extensions") {
            write!(row, r#","extensions":{}"#, extensions.raw).unwrap();
        }
        match tokens.lookup(&path, &mut Vec::new(), 0) {
            Ok((ty, value)) => write!(
                row,
                r#","type":{},"typeFrom":"{origin}","value":{}}}"#,
                quote(&ty),
                crate::dtcg::encode(&value)
            ),
            Err(m) => write!(
                row,
                r#","message":{},"at":{}}}"#,
                quote(&m),
                range(tokens.at.take().unwrap_or(token.span))
            ),
        }
        .unwrap();
        rows.push(row);
    }
    let mut notes = core::mem::take(&mut tokens.warnings);
    notes.sort();
    notes.dedup();
    Ok(format!(
        r#"{{"ok":true,"content":{},"warnings":[{}]}}"#,
        quote(&format!(
            r#"{{"axes":[{}],"tokens":[{}]}}"#,
            resolver.axes().join(","),
            rows.join(",")
        )),
        warnings(&notes)
    ))
}

fn resolve(req: &json::Node, root: json::Node) -> json::Result<String> {
    let path = req.get("path")?.text()?;
    let (context, viewport) = selection(req, root.span)?;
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
    use crate::color::{Color, Endpoint, Lock, Scale, ScaleError, Space};
    let seed = Color::parse(root.text()?).ok_or(root.span.error("Unsupported source color. Use hex, color(srgb), color(display-p3), lab(), lch(), oklab() or oklch(). Percentages work only for lightness, RGB channels and alpha."))?;
    let number = |node: &json::Node, low: f64, high: f64| {
        node.raw
            .parse::<f64>()
            .ok()
            .filter(|n| (low..=high).contains(n))
            .ok_or(node.span.error("invalid palette setting"))
    };
    let optional = |name, low, high, default| {
        req.find(name)
            .map_or(Ok(default), |node| number(node, low, high))
    };
    let step = |node: &json::Node| {
        node.raw
            .parse::<u16>()
            .ok()
            .filter(|step| crate::PRIMITIVE_STEPS.contains(step))
            .ok_or(node.span.error("unknown scale step"))
    };
    let hue = number(req.get("hue")?, -180., 180.)?;
    let chroma = number(req.get("chroma")?, 0., 0.4)?;
    let lock = match req.find("lock") {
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
    let scale = Scale {
        anchor: req.find("anchor").map_or(Ok(500), step)?,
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
    };
    let shades = match (scale.generate(seed), lock) {
        (Ok(shades), _) => shades,
        (Err(ScaleError::Anchor { ratio }), Some(lock)) => {
            let message = format!(
                "Step {} is the anchor and cannot change. Its contrast is {}:1, below {}:1. Lock another step or change the source color.",
                lock.step, floor(ratio), lock.minimum
            );
            return Ok(failure(&message, root.span, None));
        }
        (Err(ScaleError::Unreachable { best }), Some(lock)) => {
            let translucent = if seed.alpha() < 1. {
                " The source color is translucent, which also limits contrast."
            } else {
                ""
            };
            let message = format!(
                "Step {} cannot reach {}:1 between the anchor and the end of the scale. The best available is {}:1. Change the end lightness, the anchor or the background.{translucent}",
                lock.step, lock.minimum, floor(best)
            );
            return Ok(failure(&message, root.span, None));
        }
        (Err(_), _) => return Err(root.span.error("invalid palette setting")),
    };
    let mut clipped = Vec::new();
    let mut values = Vec::new();
    for (step, color) in shades {
        let hex = color.to_hex();
        if hex.clipped {
            clipped.push(format!("{step}"));
        }
        values.push(format!(r#""{step}":"{}""#, hex.value));
    }
    let mut notes = Vec::new();
    if !clipped.is_empty() {
        notes.push(format!("Clipped to sRGB: {}", clipped.join(", ")));
    }
    // Each side runs straight from the seed to its end, so the ends decide the order.
    let [lightness, ..] = seed.convert(Space::Oklch).coordinates();
    let (first, last) = (shades[0].0, shades[shades.len() - 1].0);
    if scale.anchor != first && scale.light.lightness < lightness - 1e-6 {
        notes.push(format!(
            "Steps {first} to {} get lighter instead of darker. Raise the light end lightness to {:.2} or more.",
            scale.anchor,
            1. - floor(1. - lightness + 1e-6)
        ));
    }
    if scale.anchor != last && scale.dark.lightness > lightness + 1e-6 {
        notes.push(format!(
            "Steps {} to {last} get lighter instead of darker. Lower the dark end lightness to {:.2} or less.",
            scale.anchor,
            floor(lightness + 1e-6)
        ));
    }
    Ok(format!(
        r#"{{"ok":true,"content":{},"warnings":[{}]}}"#,
        quote(&format!("{{{}}}", values.join(","))),
        warnings(&notes)
    ))
}

/// Two decimals, never rounded up to a value that was not reached.
fn floor(ratio: f64) -> f64 {
    f64::from((ratio * 100.) as u32) / 100.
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
