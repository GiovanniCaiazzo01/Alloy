use alloy_engine::Resolver;

#[test]
fn spacing_multiple_is_opt_in_and_exports_a_portable_value() {
    let source = r#"{"$type":"dimension","base":{"$value":{"value":4,"unit":"px"}},"gap":{"$value":{"value":6,"unit":"px"},"$extensions":{"alloy":{"expression":{"op":"multiply","args":["{base}",3]}},"vendor":{"op":"unknown"}}}}"#;
    let r = Resolver::from_tokens(source).unwrap();
    assert_eq!(
        r.resolve(&[], "gap").unwrap().json,
        r#"{"value":6,"unit":"px"}"#
    );
    let out = r.export_resolved(&[], "gap", 800., "dtcg").unwrap();
    assert_eq!(out.value.token_type, "dimension");
    assert_eq!(out.value.json, r#"{"value":12,"unit":"px"}"#);
    assert!(out.warnings.iter().any(|w| w.contains("expression")));
    assert_eq!(r.export(), source);
}

#[test]
fn recursive_calculations_follow_the_alias_chain() {
    let r = Resolver::from_tokens(
        r#"{"$type":"number",
    "a":{"$value":0,"$extensions":{"alloy":{"expression":{"op":"add","args":["{b}",1]}}}},
    "b":{"$value":"{c}"},
    "c":{"$value":0,"$extensions":{"alloy":{"expression":{"op":"divide","args":[5,"{a}"]}}}}}"#,
    )
    .unwrap();
    assert!(r
        .export_resolved(&[], "a", 800., "dtcg")
        .unwrap_err()
        .contains("cycle: a -> b -> c -> a"));
}

#[test]
fn units_and_numeric_operations_are_checked_before_export() {
    for (ty, unit) in [("duration", "px"), ("dimension", "ms"), ("dimension", "vw")] {
        let source =
            format!(r#"{{"bad":{{"$type":"{ty}","$value":{{"value":2,"unit":"{unit}"}}}}}}"#);
        assert!(Resolver::from_tokens(&source)
            .unwrap()
            .resolve(&[], "bad")
            .unwrap_err()
            .contains("unit"));
    }
    let r = Resolver::from_tokens(r#"{"$type":"dimension",
    "mixed":{"$value":{"value":0,"unit":"px"},"$extensions":{"alloy":{"expression":{"op":"add","args":[{"value":1,"unit":"px"},{"value":2,"unit":"rem"}]}}}},
    "zero":{"$type":"number","$value":0,"$extensions":{"alloy":{"expression":{"op":"divide","args":[1,0]}}}},
    "code":{"$type":"number","$value":0,"$extensions":{"alloy":{"expression":{"op":"eval","args":["1+1"]}}}}}"#).unwrap();
    assert!(r
        .export_resolved(&[], "mixed", 800., "dtcg")
        .unwrap_err()
        .contains("unit"));
    for key in ["zero", "code"] {
        assert!(r.export_resolved(&[], key, 800., "dtcg").is_err());
    }
}

#[test]
fn fluid_font_size_clamps_at_both_viewport_bounds() {
    let r = Resolver::from_tokens(r#"{
    "size":{"$type":"dimension","$value":{"value":16,"unit":"px"},"$extensions":{"alloy":{"expression":{"op":"clamp","args":[{"value":16,"unit":"px"},{"value":24,"unit":"px"},320,1120]}}}},
    "body":{"$type":"typography","$value":{"fontFamily":"Inter","fontWeight":400,"fontSize":"{size}","lineHeight":1.5,"letterSpacing":{"value":0,"unit":"px"}}}}"#).unwrap();
    for (width, px) in [(200., 16), (320., 16), (720., 20), (1120., 24), (1440., 24)] {
        let out = r.export_resolved(&[], "body", width, "dtcg").unwrap();
        assert!(out
            .value
            .json
            .contains(&format!(r#""fontSize":{{"value":{px},"unit":"px"}}"#)));
    }
    assert!(r.export_resolved(&[], "size", f64::NAN, "dtcg").is_err());
}

#[test]
fn transition_resolves_duration_and_easing_and_reports_format_loss() {
    let r = Resolver::from_tokens(r#"{
    "fast":{"$type":"duration","$value":{"value":100,"unit":"ms"},"$extensions":{"alloy":{"expression":{"op":"divide","args":[{"value":300,"unit":"ms"},2]}}}},
    "ease":{"$type":"cubicBezier","$value":[0.25,-1,0.5,2]},
    "fade":{"$type":"transition","$value":{"duration":"{fast}","delay":{"value":0,"unit":"s"},"timingFunction":"{ease}"},"$extensions":{"alloy":{"category":"entrance"}}},
    "short":{"$type":"cubicBezier","$value":[0,1]},
    "bad":{"$type":"cubicBezier","$value":[0,1,2,1]}}"#).unwrap();
    let out = r.export_resolved(&[], "fade", 800., "legacy").unwrap();
    assert_eq!(
        out.value.json,
        r#"{"duration":{"value":150,"unit":"ms"},"delay":{"value":0,"unit":"s"},"timingFunction":[0.25,-1,0.5,2]}"#
    );
    assert!(out
        .warnings
        .iter()
        .any(|w| w.contains("unsupported format legacy") && w.contains("DTCG")));
    assert!(out
        .warnings
        .iter()
        .any(|w| w.contains("category") && w.contains("entrance")));
    for key in ["short", "bad"] {
        assert!(r.resolve(&[], key).is_err());
    }
}

#[test]
fn srgb_transforms_chain_without_exporting_stale_hex() {
    let r = Resolver::from_tokens(r##"{"$type":"color",
    "base":{"$value":{"colorSpace":"srgb","components":[1,0,0],"alpha":0.5,"hex":"#ff0000"}},
    "tint":{"$value":"{base}","$extensions":{"alloy":{"expression":{"op":"lighten","args":["{base}",0.5]}}}},
    "shade":{"$value":"{base}","$extensions":{"alloy":{"expression":{"op":"darken","args":["{tint}",0.5]}}}},
    "bad":{"$value":"{base}","$extensions":{"alloy":{"expression":{"op":"darken","args":["{base}",2]}}}}}"##).unwrap();
    assert_eq!(
        r.export_resolved(&[], "shade", 800., "dtcg")
            .unwrap()
            .value
            .json,
        r#"{"colorSpace":"srgb","components":[0.5,0.25,0.25],"alpha":0.5}"#
    );
    assert!(r.export_resolved(&[], "bad", 800., "dtcg").is_err());
}

#[test]
fn deeply_chained_calculations_obey_the_expansion_limit() {
    let mut source = String::from(r#"{"$type":"number","n0":{"$value":0}"#);
    for i in 1..=70 {
        source.push_str(&format!(r#","n{i}":{{"$value":0,"$extensions":{{"alloy":{{"expression":{{"op":"add","args":["{{n{}}}",1]}}}}}}}}"#,i-1));
    }
    source.push('}');
    let r = Resolver::from_tokens(&source).unwrap();
    assert!(r
        .export_resolved(&[], "n70", 800., "dtcg")
        .unwrap_err()
        .contains("depth"));
}
