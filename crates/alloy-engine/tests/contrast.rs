use alloy_engine::{
    color::Color,
    contrast::{evaluate, Level},
};

fn color(hex: &str) -> Color {
    Color::hex(hex).unwrap()
}

#[test]
fn evaluates_text_over_known_layers_only() {
    let check = |layers: &[Color], size, weight, level| {
        evaluate(color("#0008"), layers, size, weight, level, "")
    };
    assert!(check(&[color("#fff8")], 16., 400., Level::AA).is_none());
    // Black at 8/15 opacity over white gives #777 behind the white text.
    let layered = evaluate(
        color("#fff"),
        &[color("#0008"), color("#fff")],
        16.,
        400.,
        Level::AA,
        "",
    )
    .unwrap();
    assert!((layered.ratio - 4.47809).abs() < 0.00001);
    let white = [color("#fff8"), color("#fff")];
    let normal = check(&white, 16., 400., Level::AA).unwrap();
    assert!((normal.ratio - 4.47809).abs() < 0.00001);
    assert_eq!(normal.minimum, Some(4.5));
    assert_eq!(
        check(&white, 24., 400., Level::AA).unwrap().minimum,
        Some(3.)
    );
    assert_eq!(
        check(&white, 18.67, 700., Level::AAA).unwrap().minimum,
        Some(4.5)
    );
    assert_eq!(
        check(&white, 18.66, 700., Level::AAA).unwrap().minimum,
        Some(7.)
    );
    assert_eq!(check(&white, 16., 400., Level::A).unwrap().minimum, None);
    assert_eq!(
        check(&[color("#000")], 16., 400., Level::AA).unwrap().ratio,
        1.
    );
}

#[test]
fn rechecks_exported_alternatives_on_light_and_dark_surfaces() {
    for (surface, expected) in [("#fff", "#767676"), ("#000", "#959595")] {
        let level = if surface == "#fff" {
            Level::AA
        } else {
            Level::AAA
        };
        let check = |text| evaluate(text, &[color(surface)], 16., 400., level, "").unwrap();
        let result = check(color("#777"));
        assert!(result.ratio < result.minimum.unwrap());
        let next = result.suggestion.unwrap().to_hex().value;
        assert_eq!(next, expected);
        let checked = check(color(&next));
        assert!(checked.ratio >= checked.minimum.unwrap());
        assert!(checked.suggestion.is_none());
    }
}

#[test]
fn locks_channels_and_reports_impossible_alpha_or_channel_constraints() {
    let check = |hex, locks| {
        evaluate(color(hex), &[color("#fff")], 16., 400., Level::AA, locks)
            .unwrap()
            .suggestion
    };
    let next = check("#999999ee", "r").unwrap();
    assert_eq!(next.coordinates()[0], 0.6);
    assert_eq!(next.alpha(), color("#999999ee").alpha());
    assert!(check("#999999ee", "rgb").is_none());
    assert!(check("#0002", "").is_none());
}
