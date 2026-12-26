//! Unpremultiplied colors. Only export bounds channels to the display gamut.
use alloc::{format, string::String};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Space {
    Rgb,
    Hsl,
    DisplayP3,
    Lab,
    Oklab,
    Lch,
    Oklch,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Color {
    space: Space,
    channels: [f64; 3],
    alpha: f64,
}

#[derive(Debug, PartialEq)]
pub struct Export<T> {
    pub value: T,
    pub clipped: bool,
}

impl Color {
    pub fn new(space: Space, channels: [f64; 3], alpha: f64) -> Option<Self> {
        (channels.iter().all(|v| v.is_finite()) && (0.0..=1.0).contains(&alpha)).then_some(Self {
            space,
            channels,
            alpha,
        })
    }
    pub fn coordinates(self) -> [f64; 3] {
        self.channels
    }
    pub fn alpha(self) -> f64 {
        self.alpha
    }
    pub fn space(self) -> Space {
        self.space
    }

    pub fn hex(input: &str) -> Option<Self> {
        let digits = input.strip_prefix('#')?;
        let width = match digits.len() {
            3 | 4 => 1,
            6 | 8 => 2,
            _ => return None,
        };
        if !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let mut rgba = [1.; 4];
        for (i, v) in rgba.iter_mut().take(digits.len() / width).enumerate() {
            let byte = u8::from_str_radix(&digits[i * width..(i + 1) * width], 16).ok()?;
            *v = f64::from(byte) / if width == 1 { 15. } else { 255. };
        }
        let [r, g, b, a] = rgba;
        Self::new(Space::Rgb, [r, g, b], a)
    }

    /// Read hex, `color(srgb | display-p3 ...)`, `lab()`, `lch()`, `oklab()` or
    /// `oklch()` without converting it. Percentages work for lightness, RGB
    /// channels and alpha.
    pub fn parse(input: &str) -> Option<Self> {
        let input = input.trim().to_ascii_lowercase();
        if input.starts_with('#') {
            return Self::hex(&input);
        }
        let (name, args) = input.strip_suffix(')')?.split_once('(')?;
        let (args, alpha) = match args.split_once('/') {
            Some((args, alpha)) => (args, number(alpha.trim(), 1.)?),
            None => (args, 1.),
        };
        let mut parts = args.split_whitespace();
        let space = match name {
            "color" => match parts.next()? {
                "srgb" => Space::Rgb,
                "display-p3" => Space::DisplayP3,
                _ => return None,
            },
            "lab" => Space::Lab,
            "lch" => Space::Lch,
            "oklab" => Space::Oklab,
            "oklch" => Space::Oklch,
            _ => return None,
        };
        let (a, b, c) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        let channels = match space {
            Space::Lab => [number(a, 100.)?, b.parse().ok()?, c.parse().ok()?],
            Space::Oklab => [number(a, 1.)?, b.parse().ok()?, c.parse().ok()?],
            Space::Lch | Space::Oklch => [
                number(a, if space == Space::Lch { 100. } else { 1. })?,
                b.parse().ok().filter(|chroma| *chroma >= 0.)?,
                c.strip_suffix("deg").unwrap_or(c).parse().ok()?,
            ],
            _ => [number(a, 1.)?, number(b, 1.)?, number(c, 1.)?],
        };
        Self::new(space, channels, alpha)
    }

    /// The sRGB color that `to_hex` writes, with channels rounded to bytes.
    fn exported(self) -> Self {
        let round = |x: f64| f64::from(byte(x)) / 255.;
        let color = self.export(Space::Rgb).unwrap().value;
        Self {
            channels: color.channels.map(round),
            alpha: round(color.alpha),
            ..color
        }
    }

    pub fn to_hex(self) -> Export<String> {
        let Export { value, clipped } = self.export(Space::Rgb).unwrap();
        let channels = value.channels;
        let [r, g, b] = channels.map(byte);
        let mut value = format!("#{r:02x}{g:02x}{b:02x}");
        if self.alpha < 1. {
            value.push_str(&format!("{:02x}", byte(self.alpha)))
        }
        Export { value, clipped }
    }
}

fn byte(channel: f64) -> u8 {
    (channel * 255. + 0.5) as u8
}

/// A number, or a percentage of `full`.
fn number(text: &str, full: f64) -> Option<f64> {
    match text.strip_suffix('%') {
        Some(percent) => Some(percent.parse::<f64>().ok()? * full / 100.),
        None => text.parse().ok(),
    }
}

fn degrees(h: f64) -> f64 {
    let h = h % 360.;
    if h < 0. {
        h + 360.
    } else {
        h
    }
}

fn from_hsl([h, s, l]: [f64; 3]) -> [f64; 3] {
    let amplitude = s * l.min(1. - l);
    [0., 8., 4.].map(|n| {
        let k = (n + degrees(h) / 30.) % 12.;
        l - amplitude * (k - 3.).min(9. - k).clamp(-1., 1.)
    })
}

fn to_hsl([r, g, b]: [f64; 3]) -> [f64; 3] {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let delta = max - min;
    let l = (max + min) / 2.;
    if delta < 1e-12 {
        return [0., 0., l];
    }
    let h = if max == r {
        (g - b) / delta
    } else if max == g {
        2. + (b - r) / delta
    } else {
        4. + (r - g) / delta
    };
    let s = if l == 0. || l == 1. {
        0.
    } else {
        delta / (2. * l.min(1. - l))
    };
    [degrees(h * 60.), s, l]
}

impl Color {
    pub fn convert(self, space: Space) -> Self {
        if space == self.space {
            return self;
        }
        use Space::*;
        let direct = match (self.space, space) {
            (Rgb, Hsl) => Some(to_hsl(self.channels)),
            (Hsl, Rgb) => Some(from_hsl(self.channels)),
            (Lab, Lch) | (Oklab, Oklch) => Some(polar(self.channels)),
            (Lch, Lab) | (Oklch, Oklab) => Some(cartesian(self.channels)),
            _ => None,
        };
        if let Some(channels) = direct {
            return Self {
                space,
                channels,
                ..self
            };
        }
        let linear = match self.space {
            Rgb => self.channels.map(decode),
            Hsl => from_hsl(self.channels).map(decode),
            DisplayP3 => P3_TO_RGB.apply(self.channels.map(decode)),
            Lab => from_lab(self.channels),
            Oklab => from_oklab(self.channels),
            Lch => from_lab(cartesian(self.channels)),
            Oklch => from_oklab(cartesian(self.channels)),
        };
        let channels = match space {
            Rgb => linear.map(encode),
            Hsl => to_hsl(linear.map(encode)),
            DisplayP3 => P3_TO_RGB.inverse().apply(linear).map(encode),
            Lab => to_lab(linear),
            Oklab => to_oklab(linear),
            Lch => polar(to_lab(linear)),
            Oklch => polar(to_oklab(linear)),
        };
        Self {
            space,
            channels,
            ..self
        }
    }

    /// Bound encoded RGB channels. Other spaces have no display gamut here.
    pub fn export(self, target: Space) -> Option<Export<Self>> {
        if !matches!(target, Space::Rgb | Space::DisplayP3) {
            return None;
        }
        let mut value = self.convert(target);
        let clipped = value
            .channels
            .iter()
            .any(|&v| !(-1e-10..=1. + 1e-10).contains(&v));
        value.channels = value.channels.map(|v| v.clamp(0., 1.));
        Some(Export { value, clipped })
    }
}

// Positive integer powers and roots for the rational sRGB transfer exponents.
// Scale to [1, 2^n) before Newton iteration so the initial guess is within 2x.
fn power(x: f64, n: u32) -> f64 {
    (0..n).fold(1., |p, _| p * x)
}
fn root(mut x: f64, n: u32) -> f64 {
    if x == 0. || !x.is_finite() {
        return x;
    }
    let sign = x.signum();
    x = x.abs();
    let base = power(2., n);
    let mut scale = sign;
    while x < 1. {
        x *= base;
        scale *= 0.5
    }
    while x >= base {
        x /= base;
        scale *= 2.
    }
    let mut y = 2.;
    for _ in 0..24 {
        let next = y + (x / power(y, n - 1) - y) / f64::from(n);
        if next == y {
            break;
        }
        y = next;
    }
    scale * y
}

pub(crate) fn decode(v: f64) -> f64 {
    if v.abs() <= 0.04045 {
        v / 12.92
    } else {
        v.signum() * power(root((v.abs() + 0.055) / 1.055, 5), 12)
    }
}
fn encode(v: f64) -> f64 {
    if v.abs() <= 0.0031308 {
        12.92 * v
    } else {
        v.signum() * (1.055 * power(root(v.abs(), 12), 5) - 0.055)
    }
}

struct Matrix([[f64; 3]; 3]);
impl Matrix {
    fn apply(&self, [x, y, z]: [f64; 3]) -> [f64; 3] {
        self.0.map(|[a, b, c]| a * x + b * y + c * z)
    }
    fn inverse(&self) -> Self {
        let [[a, b, c], [d, e, f], [g, h, i]] = self.0;
        let adj = [
            [e * i - f * h, c * h - b * i, b * f - c * e],
            [f * g - d * i, a * i - c * g, c * d - a * f],
            [d * h - e * g, b * g - a * h, a * e - b * d],
        ];
        let det = a * adj[0][0] + b * adj[1][0] + c * adj[2][0];
        Self(adj.map(|row| row.map(|v| v / det)))
    }
}

// Linear Display P3 to linear sRGB via XYZ D65 (CSS Color 4).
const P3_TO_RGB: Matrix = Matrix([
    [1.22494017628056, -0.22494017628056, 0.],
    [-0.042056954709688, 1.042056954709688, 0.],
    [-0.019637554590334, -0.078636045550632, 1.098273600140966],
]);

// Linear sRGB -> XYZ D65 -> Bradford D50, normalized by D50 white.
const D50: Matrix = Matrix([
    [0.45221165824248066, 0.39941225394293384, 0.1483760878145855],
    [0.2224931771105652, 0.7168870130944824, 0.060619809794952344],
    [
        0.016875340921386844,
        0.11765941425612081,
        0.8654652448224923,
    ],
]);
const DELTA: f64 = 6. / 29.;
fn to_lab(rgb: [f64; 3]) -> [f64; 3] {
    let [x, y, z] = D50.apply(rgb).map(|v| {
        if v > power(DELTA, 3) {
            root(v, 3)
        } else {
            v / (3. * DELTA * DELTA) + 4. / 29.
        }
    });
    [116. * y - 16., 500. * (x - y), 200. * (y - z)]
}
fn from_lab([l, a, b]: [f64; 3]) -> [f64; 3] {
    let y = (l + 16.) / 116.;
    D50.inverse()
        .apply([y + a / 500., y, y - b / 200.].map(|v| {
            if v > DELTA {
                power(v, 3)
            } else {
                3. * DELTA * DELTA * (v - 4. / 29.)
            }
        }))
}

// Ottosson's Oklab matrices with row sums normalized for neutral colors.
const LMS: Matrix = Matrix([
    [0.4122214708, 0.5363325363, 0.0514459929],
    [0.2119034982, 0.6806995451, 0.1073969567],
    [0.0883024619, 0.2817188376, 0.6299787005],
]);
const OK: Matrix = Matrix([
    [0.2104542553, 0.7936177850, -0.0040720403],
    [1.9779984951, -2.4285922050, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.8086758033],
]);
fn to_oklab(rgb: [f64; 3]) -> [f64; 3] {
    OK.apply(LMS.apply(rgb).map(|x| root(x, 3)))
}
fn from_oklab(lab: [f64; 3]) -> [f64; 3] {
    LMS.inverse()
        .apply(OK.inverse().apply(lab).map(|x| power(x, 3)))
}

// Reduce to the first quadrant before evaluating the cosine series.
fn cosine(h: f64) -> f64 {
    let h = degrees(h);
    let h = h.min(360. - h);
    let x = h.min(180. - h).to_radians();
    let mut term = 1.;
    let mut sum = 1.;
    for i in 1..=12 {
        term *= -x * x / f64::from(2 * i * (2 * i - 1));
        sum += term;
    }
    if h > 90. {
        -sum
    } else {
        sum
    }
}
fn cartesian([l, c, h]: [f64; 3]) -> [f64; 3] {
    [l, c * cosine(h), c * cosine(90. - degrees(h))]
}

fn polar([l, a, b]: [f64; 3]) -> [f64; 3] {
    let c = root(a * a + b * b, 2);
    if c < 1e-12 {
        return [l, 0., 0.];
    }
    // Half-angle identity twice gives |t| <= tan(pi/8) for atan's series.
    let half = b.abs() / (c + a.abs());
    let t = half / (1. + root(1. + half * half, 2));
    let mut term = t;
    let mut angle = t;
    for i in 1..=20 {
        term *= -t * t;
        angle += term / f64::from(2 * i + 1);
    }
    let mut h = 4. * angle.to_degrees();
    if a < 0. {
        h = 180. - h
    }
    if b < 0. {
        h = 360. - h
    }
    [l, c, if h >= 360. - 1e-10 { 0. } else { h }]
}

/// OKLCH endpoint with signed hue rotation in degrees from the seed.
#[derive(Clone, Copy, Debug)]
pub struct Endpoint {
    pub lightness: f64,
    pub chroma: f64,
    pub hue_shift: f64,
}

/// Minimum contrast that one exported step must keep on an opaque background.
#[derive(Clone, Copy, Debug)]
pub struct Lock {
    pub step: u16,
    pub background: Color,
    pub minimum: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Scale {
    /// Step that holds the seed.
    pub anchor: u16,
    pub light: Endpoint,
    pub dark: Endpoint,
    pub lock: Option<Lock>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ScaleError {
    /// A step, endpoint or lock is outside its allowed range.
    Invalid,
    /// The lock targets the anchor, whose contrast is fixed by the seed.
    Anchor { ratio: f64 },
    /// No lightness between the anchor and the endpoint meets the lock.
    Unreachable { best: f64 },
}

type Shades = [(u16, Color); crate::PRIMITIVE_STEPS.len()];

impl Scale {
    /// Interpolate toward 50 and 950 independently, preserving the seed at the
    /// anchor. A lock changes lightness only, on its own side of the anchor.
    pub fn generate(self, seed: Color) -> Result<Shades, ScaleError> {
        let valid = |end: Endpoint| {
            (0.0..=1.).contains(&end.lightness)
                && end.chroma >= 0.
                && end.chroma.is_finite()
                && end.hue_shift.is_finite()
        };
        let known = |step| crate::PRIMITIVE_STEPS.contains(&step);
        if !known(self.anchor) || !valid(self.light) || !valid(self.dark) {
            return Err(ScaleError::Invalid);
        }
        let knot = match self.lock {
            Some(lock) => self.hold(lock, seed)?,
            None => None,
        };
        Ok(crate::PRIMITIVE_STEPS.map(|step| {
            let lightness = knot
                .filter(|&(at, _)| (at < self.anchor) == (step < self.anchor))
                .map(|(at, held)| self.bend(seed, step, at, held));
            (step, self.shade(seed, step, lightness))
        }))
    }

    /// The end on this step's side and the distance covered toward it.
    fn toward(self, step: u16) -> (Endpoint, f64) {
        let (end, last) = if step < self.anchor {
            (self.light, crate::PRIMITIVE_STEPS[0])
        } else {
            (
                self.dark,
                crate::PRIMITIVE_STEPS[crate::PRIMITIVE_STEPS.len() - 1],
            )
        };
        let t = f64::from(step.abs_diff(self.anchor)) / f64::from(last.abs_diff(self.anchor));
        (end, t)
    }

    fn shade(self, seed: Color, step: u16, lightness: Option<f64>) -> Color {
        if step == self.anchor {
            return seed;
        }
        let [l, c, h] = seed.convert(Space::Oklch).channels;
        let (end, t) = self.toward(step);
        Color {
            space: Space::Oklch,
            channels: [
                lightness.unwrap_or(l * (1. - t) + end.lightness * t),
                c * (1. - t) + end.chroma * t,
                degrees(h + t * end.hue_shift),
            ],
            alpha: seed.alpha,
        }
    }

    /// Lightness of a step when the ramp passes through `held` at step `at`.
    fn bend(self, seed: Color, step: u16, at: u16, held: f64) -> f64 {
        let [l, ..] = seed.convert(Space::Oklch).channels;
        let (end, t) = self.toward(step);
        let (_, middle) = self.toward(at);
        if t <= middle {
            l + (held - l) * t / middle
        } else {
            held + (end.lightness - held) * (t - middle) / (1. - middle)
        }
    }

    /// Find the lightness nearest to the free ramp that meets the lock, or
    /// `None` when the free ramp already does. Ratios use exported hex values.
    fn hold(self, lock: Lock, seed: Color) -> Result<Option<(u16, f64)>, ScaleError> {
        if !crate::PRIMITIVE_STEPS.contains(&lock.step)
            || lock.background.alpha != 1.
            || !(1.0..=21.).contains(&lock.minimum)
        {
            return Err(ScaleError::Invalid);
        }
        let background = lock.background.exported().channels;
        let ratio = |c: Color| crate::contrast::ratio(c.exported(), background);
        let free = self.shade(seed, lock.step, None);
        let measured = ratio(free);
        if measured >= lock.minimum {
            return Ok(None);
        }
        if lock.step == self.anchor {
            return Err(ScaleError::Anchor { ratio: measured });
        }
        let [start, ..] = seed.convert(Space::Oklch).channels;
        let (end, _) = self.toward(lock.step);
        let distance = |l: f64| (l - free.channels[0]).abs();
        let mut best = measured;
        let mut nearest: Option<f64> = None;
        for i in 0..=1024 {
            let l = start + (end.lightness - start) * f64::from(i) / 1024.;
            let reached = ratio(self.shade(seed, lock.step, Some(l)));
            best = best.max(reached);
            if reached >= lock.minimum && nearest.is_none_or(|n| distance(l) < distance(n)) {
                nearest = Some(l);
            }
        }
        nearest
            .map(|l| Some((lock.step, l)))
            .ok_or(ScaleError::Unreachable { best })
    }
}
