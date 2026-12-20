use super::*;

fn field<'a>(node: &'a Node, name: &str) -> Result<&'a Node> {
    node.find(name).ok_or_else(|| format!("missing {name}"))
}

pub(super) fn number(node: &Node) -> Result<f64> {
    node.raw
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite())
        .ok_or_else(|| "expected finite number".into())
}

fn literal(json: String) -> Result<Node> {
    json::parse(&json, 0).map_err(|_| "invalid calculation result".into())
}

impl Tokens<'_> {
    pub(super) fn evaluate(
        &mut self,
        expr: &Node,
        ty: &str,
        stack: &mut Vec<String>,
        depth: usize,
    ) -> Result<(String, Node)> {
        if depth >= 64 {
            return Err("expression depth exceeded".into());
        }
        let op = field(expr, "op")?.text().map_err(|_| "invalid operator")?;
        let args = field(expr, "args")?
            .array()
            .map_err(|_| "expected arguments")?;
        let result = match (op, args, ty) {
            ("clamp", [a, b, start, end], "dimension") => {
                let width = self.viewport.unwrap();
                let min = number(
                    &self
                        .expand(start, Some("number"), stack, true, depth + 1)?
                        .1,
                )?;
                let max = number(&self.expand(end, Some("number"), stack, true, depth + 1)?.1)?;
                if !width.is_finite() || width < 0. || min < 0. || min >= max {
                    return Err("invalid viewport bounds or width".into());
                }
                let left = self.expand(a, Some(ty), stack, true, depth + 1)?.1;
                let right = self.expand(b, Some(ty), stack, true, depth + 1)?.1;
                let (x, unit) = quantity(&left)?;
                let (y, other) = quantity(&right)?;
                if unit != other || x > y {
                    return Err("invalid clamp units or limits".into());
                }
                let t = ((width - min) / (max - min)).clamp(0., 1.);
                measured(x * (1. - t) + y * t, unit)?
            }
            ("lighten" | "darken", [color, amount], "color") => {
                let base = self.expand(color, Some(ty), stack, true, depth + 1)?.1;
                let t = fraction(
                    &self
                        .expand(amount, Some("number"), stack, true, depth + 1)?
                        .1,
                )?;
                if field(&base, "colorSpace")?.text().ok() != Some("srgb") {
                    return Err("expected srgb color".into());
                }
                let [r, g, b] = field(&base, "components")?
                    .array()
                    .map_err(|_| "invalid components")?
                else {
                    return Err("expected three components".into());
                };
                let offset = if op == "lighten" { t } else { 0. };
                let mix = |n: &Node| fraction(n).map(|v| v * (1. - t) + offset);
                let alpha = match base.find("alpha") {
                    Some(a) => format!(r#","alpha":{}"#, fraction(a)?),
                    None => String::new(),
                };
                literal(format!(
                    r#"{{"colorSpace":"srgb","components":[{},{},{}]{alpha}}}"#,
                    mix(r)?,
                    mix(g)?,
                    mix(b)?
                ))?
            }
            (
                "add" | "subtract" | "multiply" | "divide",
                [a, b],
                "number" | "dimension" | "duration",
            ) => {
                let rhs = if matches!(op, "multiply" | "divide") {
                    "number"
                } else {
                    ty
                };
                let left = self.expand(a, Some(ty), stack, true, depth + 1)?.1;
                let right = self.expand(b, Some(rhs), stack, true, depth + 1)?.1;
                let (x, unit) = quantity(&left)?;
                let (y, other) = quantity(&right)?;
                if rhs == ty && unit != other {
                    return Err("incompatible units".into());
                }
                let n = match op {
                    "add" => x + y,
                    "subtract" => x - y,
                    "multiply" => x * y,
                    _ if y == 0. => return Err("division by zero".into()),
                    _ => x / y,
                };
                measured(n, unit)?
            }
            _ => return Err(format!("unsupported {op} expression or arguments for {ty}")),
        };
        checked(&result, Some(ty), true, stack.last().unwrap())
    }
}

fn quantity(node: &Node) -> Result<(f64, Option<&str>)> {
    if let Some(unit) = node.find("unit") {
        Ok((
            number(field(node, "value")?)?,
            Some(unit.text().map_err(|_| "invalid unit")?),
        ))
    } else {
        Ok((number(node)?, None))
    }
}

fn measured(n: f64, unit: Option<&str>) -> Result<Node> {
    match unit {
        Some(unit) => literal(format!(r#"{{"value":{n},"unit":"{unit}"}}"#)),
        None => literal(format!("{n}")),
    }
}

fn fraction(node: &Node) -> Result<f64> {
    let n = number(node)?;
    if (0.0..=1.0).contains(&n) {
        Ok(n)
    } else {
        Err("expected fraction between 0 and 1".into())
    }
}
