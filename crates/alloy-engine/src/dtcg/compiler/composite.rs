use super::*;

fn family(v: &Node) -> Result<String> {
    let name = text(v)?;
    if name.trim().is_empty() || name.contains(char::is_control) {
        return Err("invalid font family".into());
    }
    Ok(match name {
        "serif" | "sans-serif" | "monospace" | "system-ui" | "cursive" | "fantasy" => name.into(),
        _ => format!(
            "\"{}\"",
            name.replace('\\', "\\\\")
                .replace('"', "\\\"")
                .replace('<', "\\3c ")
        ),
    })
}

fn items(v: &Node) -> Result<&[Node]> {
    v.array()
        .ok()
        .filter(|a| !a.is_empty())
        .ok_or_else(|| "expected nonempty list".into())
}

impl Renderer<'_> {
    pub(super) fn part(&mut self, raw: &Node, v: &Node, key: &str, ty: &str) -> Result<String> {
        let value = field(v, key)?;
        self.value(ty, raw.find(key).unwrap_or(value), value)
    }
    pub(super) fn typography(&mut self, key: &str, raw: &Node, v: &Node) -> Result<()> {
        // Browsers discard the whole declaration for these.
        if number(field(field(v, "fontSize")?, "value")?)? < 0.0 {
            return Err("fontSize must not be negative".into());
        }
        if number(field(v, "lineHeight")?)? < 0.0 {
            return Err("lineHeight must not be negative".into());
        }
        let target = reference(raw);
        let mut property = |field: &str, ty: &str, suffix: &str| -> Result<String> {
            if let Some(target) = &target {
                return Ok(format!(
                    "var(--{}{suffix})",
                    self.names
                        .get(target)
                        .ok_or("unknown typography reference")?
                ));
            }
            self.part(raw, v, field, ty)
        };
        let size = property("fontSize", "dimension", "")?;
        let height = property("lineHeight", "number", "--line-height")?;
        let spacing = property("letterSpacing", "dimension", "--letter-spacing")?;
        let family = property("fontFamily", "fontFamily", "--font-family")?;
        let weight = property("fontWeight", "fontWeight", "--font-weight")?;
        self.sheet
            .variable(&format!("{key}--font-family"), &family)?;
        self.sheet
            .variable(&format!("{key}--font-weight"), &weight)?;
        self.sheet.typography(
            &key[5..],
            &format!("var(--{key}--font-family)"),
            &size,
            &height,
            &spacing,
            &format!("var(--{key}--font-weight)"),
        )
    }
    pub(super) fn composite(&mut self, ty: &str, raw: &Node, v: &Node) -> Result<String> {
        match ty {
            "strokeStyle" => match text(v).map_err(|_| "unsupported stroke style object")? {
                s @ ("solid" | "dashed" | "dotted" | "double" | "groove" | "ridge" | "inset"
                | "outset" | "none") => Ok(s.into()),
                _ => Err("unsupported stroke style".into()),
            },
            "border" => Ok(format!(
                "{} {} {}",
                self.part(raw, v, "width", "dimension")?,
                self.part(raw, v, "style", "strokeStyle")?,
                self.part(raw, v, "color", "color")?
            )),
            "shadow" | "fontFamily" if v.array().is_ok() => {
                let mut list = Vec::new();
                for (i, item) in items(v)?.iter().enumerate() {
                    let source = raw.array().ok().and_then(|a| a.get(i)).unwrap_or(item);
                    list.push(self.value(ty, source, item)?);
                }
                Ok(list.join(", "))
            }
            "shadow" => {
                let mut parts = Vec::new();
                match v.find("inset").map(|n| n.raw.as_str()) {
                    Some("true") => parts.push("inset".into()),
                    Some("false") | None => (),
                    _ => return Err("invalid inset".into()),
                }
                for k in ["offsetX", "offsetY", "blur", "spread"] {
                    parts.push(self.part(raw, v, k, "dimension")?);
                }
                parts.push(self.part(raw, v, "color", "color")?);
                Ok(parts.join(" "))
            }
            "gradient" => {
                let mut stops = Vec::new();
                for (i, stop) in items(v)?.iter().enumerate() {
                    let source = raw.array().ok().and_then(|a| a.get(i)).unwrap_or(stop);
                    let color = self.part(source, stop, "color", "color")?;
                    let pos = field(stop, "position")?;
                    let n = number(pos)?;
                    if !(0.0..=1.0).contains(&n) {
                        return Err("invalid stop position".into());
                    }
                    let scalar = self.part(source, stop, "position", "number")?;
                    let position = if scalar.starts_with("var(") {
                        format!("calc({scalar} * 100%)")
                    } else {
                        format!("{}%", 100.0 * n)
                    };
                    stops.push(format!("{color} {position}"));
                }
                if stops.len() < 2 {
                    return Err("gradient needs at least two stops".into());
                }
                Ok(format!("linear-gradient({})", stops.join(", ")))
            }
            "fontFamily" => family(v),
            "fontWeight" => match v.text().ok() {
                Some("thin" | "hairline") => Ok("100".into()),
                Some("extra-light" | "ultra-light") => Ok("200".into()),
                Some("light") => Ok("300".into()),
                Some("normal" | "regular" | "book") => Ok("400".into()),
                Some("medium") => Ok("500".into()),
                Some("semi-bold" | "demi-bold") => Ok("600".into()),
                Some("bold") => Ok("700".into()),
                Some("extra-bold" | "ultra-bold") => Ok("800".into()),
                Some("black" | "heavy") => Ok("900".into()),
                None if (1.0..=1000.0).contains(&number(v)?) => Ok(number(v)?.to_string()),
                _ => Err("invalid font weight".into()),
            },
            _ => Err(format!("unsupported CSS type {ty}")),
        }
    }
}
