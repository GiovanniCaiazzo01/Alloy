use alloy_engine::compiler::request;

#[test]
fn syntax_error_points_into_the_original_utf8_source() {
    let result = request(r#"{"op":"compile","format":"css","source":"{\"🎨\":"}"#);
    assert_eq!(
        result,
        r#"{"ok":false,"message":"invalid JSON","span":{"source":0,"start":8,"end":8},"previous":null}"#
    );
}

#[test]
fn import_validates_aliases_and_compilation_keeps_live_references() {
    let source =
        r#"{\"base\":{\"$type\":\"number\",\"$value\":2},\"gap\":{\"$value\":\"{base}\"}}"#;
    let run = |op| {
        request(&format!(
            r#"{{"op":"{op}","source":"{source}","format":"css"}}"#
        ))
    };
    assert_eq!(
        run("import"),
        format!(r#"{{"ok":true,"content":"{source}","warnings":[]}}"#)
    );
    assert!(run("compile").contains("--number-gap: var(--number-base)"));
    let bad = request(r#"{"op":"import","source":"{\"gap\":{\"$value\":\"{absent}\"}}"}"#);
    assert!(bad.contains("missing value: gap -> absent"), "{bad}");
    assert!(bad.contains(r#""start":7,"end":28"#), "{bad}");
}

#[test]
fn resolve_uses_selected_context_and_reports_token_type() {
    let source = r##"{"version":"2025.10","modifiers":{"mode":{"contexts":{"dark":[{"gap":{"$type":"number","$value":3}}]}}},"resolutionOrder":[{"$ref":"#/modifiers/mode"}]}"##;
    let input = format!(
        r#"{{"op":"resolve","source":{source:?},"path":"gap","context":{{"mode":"dark"}}}}"#
    );
    assert_eq!(
        request(&input),
        r#"{"ok":true,"tokenType":"number","content":"3","warnings":[]}"#
    );
}

#[test]
fn palette_reports_clipping_and_explains_an_impossible_lock() {
    let run = |fields: &str| {
        request(&format!(
            r#"{{"op":"palette","source":"\"color(display-p3 1 0 0 / 0.5)\"","hue":0,"chroma":0.04,{fields}}}"#
        ))
    };
    let result = run(r#""anchor":600"#);
    assert!(result.contains(r##"\"600\":\"#ff000080\""##), "{result}");
    assert!(result.contains("Clipped to sRGB: "), "{result}");
    assert!(result.contains("600"), "{result}");
    let lock = |step, minimum| {
        run(&format!(
            r##""anchor":600,"lock":{{"step":{step},"background":"#ffffff","minimum":{minimum}}}"##
        ))
    };
    let fixed = lock(600, 7);
    assert!(
        fixed.contains("Step 600 is the anchor and cannot change"),
        "{fixed}"
    );
    let far = lock(500, 7);
    assert!(far.contains("Step 500 cannot reach 7:1"), "{far}");
    assert!(far.contains("The source color is translucent"), "{far}");
    let opaque = request(
        r##"{"op":"palette","source":"\"#3388ff\"","hue":0,"chroma":0,"lock":{"step":400,"background":"#ffffff","minimum":7}}"##,
    );
    assert!(opaque.contains("Step 400 cannot reach 7:1"), "{opaque}");
    assert!(!opaque.contains("translucent"), "{opaque}");
    for bad in [
        r#""anchor":550"#,
        r#""anchor":600,"light":1.2"#,
        r##""anchor":600,"lock":{"step":700,"background":"#fff8","minimum":4.5}"##,
        r##""anchor":600,"lock":{"step":700,"background":"#fff","minimum":22}"##,
    ] {
        assert!(run(bad).contains(r#""ok":false"#), "{bad}");
    }
}

#[test]
fn palette_warns_when_an_end_reverses_the_order_from_light_to_dark() {
    let run = |fields: &str| request(&format!(r#"{{"op":"palette","hue":0,{fields}}}"#));
    let dark = r##""source":"\"#111111\"","chroma":0,"anchor":900"##;
    let result = run(dark);
    assert!(result.contains(r#""ok":true"#), "{result}");
    assert!(
        result.contains("Steps 900 to 950 get lighter instead of darker. Lower the dark end lightness to 0.17 or less."),
        "{result}"
    );
    let fixed = run(&format!(r#"{dark},"dark":0.17"#));
    assert!(fixed.contains(r#""warnings":[]"#), "{fixed}");

    let light = r##""source":"\"#fdfdfd\"","chroma":0,"anchor":100"##;
    let result = run(light);
    assert!(
        result.contains("Steps 50 to 100 get lighter instead of darker. Raise the light end lightness to 1.00 or more."),
        "{result}"
    );
    let fixed = run(&format!(r#"{light},"light":1"#));
    assert!(fixed.contains(r#""warnings":[]"#), "{fixed}");

    // An end without steps cannot be out of order, and white and black stay fixable.
    for fields in [
        r##""source":"\"#ffffff\"","chroma":0,"anchor":50"##,
        r##""source":"\"#000000\"","chroma":0,"anchor":950"##,
        r##""source":"\"#ffffff\"","chroma":0,"light":1"##,
        r##""source":"\"#000000\"","chroma":0,"dark":0"##,
    ] {
        let result = run(fields);
        assert!(result.contains(r#""warnings":[]"#), "{result}");
    }
}

#[test]
fn palette_names_the_accepted_formats_for_an_unsupported_source() {
    let result =
        request(r#"{"op":"palette","source":"\"oklch(62.5% 40% 30)\"","hue":0,"chroma":0}"#);
    assert!(
        result.contains("Unsupported source color. Use hex,"),
        "{result}"
    );
    assert!(result.contains("oklch()"), "{result}");
}

const BRANDS: &str = include_str!("../../../examples/brands/tokens.json");

fn inspect(context: &str) -> String {
    request(&format!(
        r#"{{"op":"inspect","source":{BRANDS:?},"context":{{{context}}}}}"#
    ))
    .replace("\\\"", "\"")
}

#[test]
fn inspect_applies_overlapping_layers_in_order_and_keeps_the_winning_extensions() {
    let accent = |context, target, owner, components| {
        let result = inspect(context);
        for expected in [
            format!(
                r#""authored":"{{palette.{target}}}","extensions":{{ "com.example": {{ "owner": "{owner}" }} }},"type":"color","typeFrom":"reference""#
            ),
            // The alias and the composite follow the winner too.
            format!(
                r#""authored":"{{accent}}","type":"color","typeFrom":"reference","value":{{"colorSpace":"srgb","components":{components}}}"#
            ),
            format!(r#""style":"solid","color":{{"colorSpace":"srgb","components":{components}}}"#),
        ] {
            assert!(
                result.contains(&expected),
                "{context}: {expected}\n{result}"
            );
        }
    };
    accent("", "sea", "sea team", "[0,0,1]");
    accent(r#""brand":"sun""#, "sun", "sun team", "[1,0.5,0]");
    // Mode follows brand in resolutionOrder, whatever the request order.
    for context in [
        r#""brand":"sun","mode":"dark""#,
        r#""mode":"dark","brand":"sun""#,
    ] {
        accent(context, "night", "dark mode", "[0.1,0.1,0.2]");
    }
}

#[test]
fn inspect_exercises_each_of_the_six_axes_alone() {
    let base = inspect("");
    for (axis, choice, expected) in [
        ("brand", "sun", r#""authored":"{palette.sun}""#),
        (
            "density",
            "compact",
            r#""typeFrom":"group","value":{"value":2,"unit":"px"}"#,
        ),
        ("mode", "dark", r#""authored":"{palette.night}""#),
        ("contrast", "high", r#""style":"double""#),
        ("motion", "reduce", r#""value":{"value":0,"unit":"ms"}"#),
        ("platform", "touch", r#""path":"target""#),
    ] {
        assert!(!base.contains(expected), "{axis}");
        assert!(
            base.contains(&format!(r#"{{"name":"{axis}","contexts":["#)),
            "{axis}"
        );
        let result = inspect(&format!(r#""{axis}":"{choice}""#));
        assert!(result.contains(expected), "{axis}: {result}");
    }
    assert!(inspect(r#""mode":"dusk""#).contains("unknown context mode=dusk"));
}

#[test]
fn inspect_reports_each_failure_at_its_source_and_keeps_unrelated_values() {
    let result = inspect("");
    for (message, declaration) in [
        (
            "cycle: draft.entry -> draft.loop -> draft.back -> draft.loop",
            r#"{ "$value": "{draft.back}" }"#,
        ),
        (
            "missing value: draft.lost -> palette.moon",
            r#"{ "$value": "{palette.moon}" }"#,
        ),
        (
            "draft.sizes.ratio -> ratio: expected dimension, found number",
            r#"{ "$value": "{ratio}" }"#,
        ),
    ] {
        let start = BRANDS.find(declaration).unwrap();
        let expected = format!(
            r#""message":"{message}","at":{{"source":0,"start":{start},"end":{}}}"#,
            start + declaration.len()
        );
        assert!(result.contains(&expected), "{expected}\n{result}");
    }
    assert!(result.contains(r#""path":"space.gap""#));
    assert!(result.contains(r#""typeFrom":"group","value":{"value":4,"unit":"px"}"#));
}

#[test]
fn spans_point_to_the_failing_declaration_behind_an_alias() {
    let cycle =
        r#"{\"a\":{\"$value\":\"{b}\"},\"b\":{\"$value\":\"{c}\"},\"c\":{\"$value\":\"{b}\"}}"#;
    let missing = r#"{\"a\":{\"$value\":\"{b}\"},\"b\":{\"$value\":\"{gone}\"}}"#;
    let extends = r#"{\"a\":{\"$extends\":\"{b}\"}}"#;
    for (source, span) in [
        (cycle, r#""start":26,"end":42"#),
        (missing, r#""start":26,"end":45"#),
        (extends, r#""start":6,"end":16"#),
    ] {
        for op in [r#""resolve","path":"a""#, r#""compile","format":"css""#] {
            let result = request(&format!(r#"{{"op":{op},"source":"{source}"}}"#));
            assert!(result.contains(span), "{op} {span}: {result}");
        }
    }
}
