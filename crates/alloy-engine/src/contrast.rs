//! WCAG 2.2 text contrast on flat sRGB layers.
use crate::color::{decode, Color, Space};

#[derive(Clone, Copy)]
pub enum Level {
    A,
    AA,
    AAA,
}

pub struct Evaluation {
    pub ratio: f64,
    pub suggestion: Option<Color>,
    pub minimum: Option<f64>,
}

type Rgb = [f64; 3];

fn over(fg: Color, bg: Rgb) -> Rgb {
    let rgb = fg.convert(Space::Rgb).coordinates();
    core::array::from_fn(|i| rgb[i] * fg.alpha() + bg[i] * (1. - fg.alpha()))
}

fn luminance(rgb: Rgb) -> f64 {
    let [r, g, b] = rgb.map(decode);
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

pub(crate) fn ratio(text: Color, bg: Rgb) -> f64 {
    let a = luminance(over(text, bg)) + 0.05;
    let b = luminance(bg) + 0.05;
    a.max(b) / a.min(b)
}

/// Supply backgrounds nearest first. Missing opaque backing means unknown.
pub fn evaluate(
    text: Color,
    layers: &[Color],
    size_px: f64,
    weight: f64,
    level: Level,
    locks: &str,
) -> Option<Evaluation> {
    let end = layers.iter().position(|c| c.alpha() == 1.)?;
    let bg = layers[..=end]
        .iter()
        .rev()
        .fold([0.; 3], |bg, &c| over(c, bg));
    let large = size_px >= 24. || (weight >= 700. && size_px >= 14. * 4. / 3.);
    let minimum = match level {
        Level::A => None,
        Level::AA => Some(if large { 3. } else { 4.5 }),
        Level::AAA => Some(if large { 4.5 } else { 7. }),
    };
    let measured = ratio(text, bg);
    let suggestion = minimum
        .filter(|&min| measured < min)
        .and_then(|min| closest(text, bg, min, locks));
    Some(Evaluation {
        ratio: measured,
        minimum,
        suggestion,
    })
}

// Rank quantized colors along constant OKLab a/b and sRGB shade/tint
// paths. The latter also reach both luminance extremes.
fn closest(text: Color, bg: Rgb, min: f64, locks: &str) -> Option<Color> {
    let lab = text.convert(Space::Oklab).coordinates();
    let rgb = text.convert(Space::Rgb).coordinates();
    let mut best = None;
    let mut distance = f64::INFINITY;
    for step in 0..=512 {
        let t = f64::from(step) / 512.;
        let shifted =
            Color::new(Space::Oklab, [t, lab[1], lab[2]], text.alpha())?.convert(Space::Rgb);
        for channels in [
            shifted.coordinates(),
            rgb.map(|c| c * t),
            rgb.map(|c| 1. - (1. - c) * t),
        ] {
            let mut bytes = channels.map(|c| f64::from((c * 255. + 0.5) as u8) / 255.);
            for (i, key) in "rgb".chars().enumerate() {
                if locks.contains(key) {
                    bytes[i] = rgb[i];
                }
            }
            let candidate = Color::new(Space::Rgb, bytes, text.alpha())?;
            if ratio(candidate, bg) < min {
                continue;
            }
            let delta = candidate
                .convert(Space::Oklab)
                .coordinates()
                .iter()
                .zip(lab)
                .map(|(x, y)| (x - y) * (x - y))
                .sum();
            if delta < distance {
                best = Some(candidate);
                distance = delta;
            }
        }
    }
    best
}
