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

    pub fn to_hex(self) -> Export<String> {
        let byte = |x: f64| (x * 255. + 0.5) as u8;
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

/// OKLCH endpoint with signed hue rotation in degrees from the anchor.
#[derive(Clone, Copy, Debug)]
pub struct Endpoint {
    pub lightness: f64,
    pub chroma: f64,
    pub hue_shift: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Scale {
    pub light: Endpoint,
    pub dark: Endpoint,
}

impl Scale {
    /// Interpolate toward 100 and 900 independently, preserving the original 500.
    pub fn generate(self, anchor: Color) -> Option<[(u16, Color); crate::PRIMITIVE_STEPS.len()]> {
        let [l, c, h] = anchor.convert(Space::Oklch).channels;
        for end in [self.light, self.dark] {
            if !(0.0..=1.).contains(&end.lightness)
                || end.chroma < 0.
                || !end.chroma.is_finite()
                || !end.hue_shift.is_finite()
            {
                return None;
            }
        }
        Some(crate::PRIMITIVE_STEPS.map(|step| {
            if step == 500 {
                return (step, anchor);
            }
            let end = if step < 500 { self.light } else { self.dark };
            let t = f64::from(step.abs_diff(500)) / 400.;
            let channels = [
                l * (1. - t) + end.lightness * t,
                c * (1. - t) + end.chroma * t,
                degrees(h + t * end.hue_shift),
            ];
            (
                step,
                Color {
                    space: Space::Oklch,
                    channels,
                    alpha: anchor.alpha,
                },
            )
        }))
    }
}
