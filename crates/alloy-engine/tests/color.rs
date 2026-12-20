use alloy_engine::color::{Color, Space::*};

#[test]
fn transparent_hex_keeps_hidden_rgb_and_alpha() {
    let c = Color::hex("#f800").unwrap();
    assert_eq!(c.coordinates(), [1., 136. / 255., 0.]);
    assert_eq!(c.alpha(), 0.);
    assert_eq!(c.to_hex().value, "#ff880000");
    assert_eq!(Color::hex("#AbC").unwrap().to_hex().value, "#aabbcc");
    assert_eq!(Color::hex("#01020380").unwrap().to_hex().value, "#01020380");
    assert!(Color::hex("#12xz").is_none());
    assert!(Color::new(Rgb, [0.; 3], 1.1).is_none());
}

fn near(actual: [f64; 3], expected: [f64; 3], epsilon: f64) {
    for (x, y) in actual.into_iter().zip(expected) {
        assert!((x - y).abs() < epsilon, "{actual:?} vs {expected:?}");
    }
}

#[test]
fn hsl_wraps_degrees_and_roundtrips_transparent_colors() {
    let c = Color::new(Hsl, [-150., 0.5, 0.4], 0.).unwrap();
    let rgb = c.convert(Rgb);
    near(rgb.coordinates(), [0.2, 0.4, 0.6], 1e-12);
    near(rgb.convert(Hsl).coordinates(), [210., 0.5, 0.4], 1e-12);
    assert_eq!(rgb.to_hex().value, "#33669900");
    assert_eq!(
        Color::hex("#fff").unwrap().convert(Hsl).coordinates(),
        [0., 0., 1.]
    );
}

#[test]
fn display_p3_red_only_clips_on_srgb_export() {
    let red = Color::new(DisplayP3, [1., 0., 0.], 0.5).unwrap();
    let rgb = red.convert(Rgb);
    near(
        rgb.coordinates(),
        [1.093066, -0.226742, -0.150135],
        0.000002,
    );
    near(rgb.convert(DisplayP3).coordinates(), [1., 0., 0.], 1e-10);
    assert!(!red.export(DisplayP3).unwrap().clipped);
    let bounded = red.export(Rgb).unwrap();
    assert!(bounded.clipped);
    assert_eq!(bounded.value.coordinates(), [1., 0., 0.]);
    assert!(red.to_hex().clipped);
    assert_eq!(red.to_hex().value, "#ff000080");
    assert_eq!(red.space(), DisplayP3);
    assert_eq!(red.coordinates(), [1., 0., 0.]);
}

#[test]
fn red_matches_d50_lab_and_oklab_references() {
    let red = Color::hex("#ff0000").unwrap();
    near(
        red.convert(Lab).coordinates(),
        [54.29054, 80.80492, 69.89099],
        0.0001,
    );
    near(
        red.convert(Oklab).coordinates(),
        [0.627955, 0.224863, 0.125846],
        1e-6,
    );
    for space in [Lab, Oklab] {
        let back = red.convert(space).convert(Rgb);
        near(back.coordinates(), red.coordinates(), 1e-10);
        assert!(!back.to_hex().clipped);
    }
}

#[test]
fn polar_spaces_cover_all_quadrants_and_neutrals() {
    let red = Color::hex("#f00").unwrap();
    near(
        red.convert(Lch).coordinates(),
        [54.29054, 106.83719, 40.85767],
        0.0001,
    );
    near(
        red.convert(Oklch).coordinates(),
        [0.627955, 0.257683, 29.23389],
        0.00002,
    );
    for space in [Lch, Oklch] {
        assert_eq!(
            Color::hex("#888").unwrap().convert(space).coordinates()[2],
            0.
        );
        for h in [0., 45., 90., 135., 180., 225., 270., 315., 359.] {
            let c = Color::new(space, [0.65, 0.18, h], 0.25).unwrap();
            let rgb = c.convert(Rgb);
            near(rgb.convert(space).coordinates(), c.coordinates(), 1e-8);
            assert_eq!(rgb.alpha(), 0.25);
        }
    }
}

#[test]
fn scale_interpolates_oklch_from_the_exact_500_anchor() {
    use alloy_engine::color::{Endpoint, Scale};
    let anchor = Color::new(Oklch, [0.6, 0.2, 350.], 0.4).unwrap();
    let config = Scale {
        light: Endpoint {
            lightness: 0.96,
            chroma: 0.04,
            hue_shift: 40.,
        },
        dark: Endpoint {
            lightness: 0.2,
            chroma: 0.1,
            hue_shift: -60.,
        },
    };
    let shades = config.generate(anchor).unwrap();
    assert_eq!(shades, config.generate(anchor).unwrap());
    assert_eq!(shades.map(|(step, _)| step), alloy_engine::PRIMITIVE_STEPS);
    assert_eq!(shades[4], (500, anchor));
    near(shades[0].1.coordinates(), [0.96, 0.04, 30.], 1e-12);
    near(shades[2].1.coordinates(), [0.78, 0.12, 10.], 1e-12);
    near(shades[6].1.coordinates(), [0.4, 0.15, 320.], 1e-12);
    near(shades[8].1.coordinates(), [0.2, 0.1, 290.], 1e-12);
    assert!(shades.iter().all(|(_, c)| c.alpha() == 0.4));
    let p3 = Color::new(DisplayP3, [1., 0., 0.], 0.).unwrap();
    assert_eq!(config.generate(p3).unwrap()[4].1, p3);
}

#[test]
fn reversible_conversions_bound_channel_error_and_preserve_alpha() {
    for source in [
        "#000",
        "#fff",
        "#0080ff00",
        "#00ff00",
        "#12345678",
        "#0a0b0c",
        "#808080",
    ] {
        let color = Color::hex(source).unwrap();
        for space in [Hsl, DisplayP3, Lab, Lch, Oklab, Oklch] {
            let converted = color.convert(space);
            let back = converted.convert(Rgb);
            near(back.coordinates(), color.coordinates(), 1e-9);
            assert_eq!(back.alpha(), color.alpha());
            assert_eq!(converted.to_hex(), color.to_hex());
        }
    }
    let p3 = Color::new(DisplayP3, [0., 1., 0.], 0.25).unwrap();
    for space in [Rgb, Hsl, Lab, Lch, Oklab, Oklch] {
        let back = p3.convert(space).convert(DisplayP3);
        near(back.coordinates(), p3.coordinates(), 1e-9);
        assert_eq!(back.alpha(), 0.25);
        assert!(!back.export(DisplayP3).unwrap().clipped);
    }
}

#[test]
fn polar_conversion_retains_authored_lightness_exactly() {
    for (rectangular, cylindrical) in [(Lab, Lch), (Oklab, Oklch)] {
        let color = Color::new(rectangular, [0.65, -0.17, 0.12], 1.).unwrap();
        let polar = color.convert(cylindrical);
        assert_eq!(polar.coordinates()[0], 0.65);
        assert_eq!(polar.convert(rectangular).coordinates()[0], 0.65);
    }
}
