use alloy_engine::Resolver;

#[test]
fn nearest_type_and_chained_aliases_preserve_source_extensions() {
    let source = r#"{"$type":"color","scale":{"$type":"number","nested":{"small":{"$value":2}}},"gap":{"$type":"number","$value":"{scale.nested.small}"},"layout":{"$type":"number","$value":"{gap}","$extensions":{"vendor":{"ref":"{unresolved}"}}}}"#;
    let resolver = Resolver::from_tokens(source).unwrap();
    let value = resolver.resolve(&[], "layout").unwrap();
    assert_eq!(value.token_type, "number");
    assert_eq!(value.json, "2");
    assert_eq!(resolver.export(), source);
}

#[test]
fn diagnostics_explain_reference_paths_and_incompatible_types() {
    let r=Resolver::from_tokens(r#"{"a":{"$value":"{b}"},"b":{"$value":"{c}"},"c":{"$value":"{a}"},"lost":{"$value":"{empty}"},"empty":{"$type":"number"},"size":{"$type":"dimension","$value":"{weight}"},"weight":{"$type":"number","$value":400},"none":{"$type":"number","$value":null},"bad":{"$type":"number","$value":"oops"}}"#).unwrap();
    for (path, reason) in [
        ("a", "cycle: a -> b -> c -> a"),
        ("lost", "missing value: lost -> empty"),
        ("size", "size -> weight: expected dimension, found number"),
        ("none", "missing value: none"),
        ("bad", "bad: expected number"),
    ] {
        assert!(r.resolve(&[], path).unwrap_err().contains(reason), "{path}");
    }
}

#[test]
fn composite_properties_follow_aliases_and_local_json_pointers() {
    let r=Resolver::from_tokens(r##"{
 "unit":{"$type":"dimension","$value":{"value":4,"unit":"px"}},
 "edge":{"$type":"border","$value":{"width":"{unit}","style":"solid","color":{"colorSpace":"srgb","components":[0,0,1]}}},
 "copy":{"$value":"{edge}"},
 "width":{"$type":"number","$value":{"$ref":"#/copy/$value/width/value"}},
 "stops":{"$type":"gradient","$value":[{"position":"{width}","color":{"$ref":"#/edge/$value/color"}}]},
 "bad":{"$type":"border","$value":{"width":"{width}"}}
 }"##).unwrap();
    assert_eq!(
        r.resolve(&[], "copy").unwrap().json,
        r#"{"width":{"value":4,"unit":"px"},"style":"solid","color":{"colorSpace":"srgb","components":[0,0,1]}}"#
    );
    assert_eq!(
        r.resolve(&[], "stops").unwrap().json,
        r#"[{"position":4,"color":{"colorSpace":"srgb","components":[0,0,1]}}]"#
    );
    assert!(r
        .resolve(&[], "bad")
        .unwrap_err()
        .contains("expected dimension, found number"));
}

#[test]
fn shared_palette_resolves_only_the_requested_brand_and_mode() {
    let source = r##"{
 "version":"2025.10",
 "sets":{"base":{"sources":[{"palette":{"$type":"color","blue":{"$value":{"colorSpace":"srgb","components":[0,0,1]}},"red":{"$value":{"colorSpace":"srgb","components":[1,0,0]}}},"action":{"$value":"{accent}"}}]}},
 "modifiers":{
 "brand":{"default":"sea","contexts":{"sea":[{"accent":{"$value":"{palette.blue}"}}],"sun":[{"accent":{"$value":"{palette.red}"}}],"broken":[{"accent":{"$value":"{accent}"}}]}},
 "mode":{"contexts":{"dark":[{"palette":{"red":{"$type":"color","$value":{"colorSpace":"srgb","components":[0.5,0,0]}}}}]}}
 },
 "resolutionOrder":[{"$ref":"#/sets/base"},{"$ref":"#/modifiers/brand"},{"$ref":"#/modifiers/mode"}]
 }"##;
    let r = Resolver::parse(source).unwrap();
    let blue = r#"{"colorSpace":"srgb","components":[0,0,1]}"#;
    assert_eq!(r.resolve(&[], "action").unwrap().json, blue);
    assert_eq!(
        r.resolve(&[("mode", "dark"), ("brand", "sun")], "action")
            .unwrap()
            .json,
        r#"{"colorSpace":"srgb","components":[0.5,0,0]}"#
    );
    assert_eq!(
        r.resolve(&[("brand", "sun")], "action").unwrap().json,
        r#"{"colorSpace":"srgb","components":[1,0,0]}"#
    );
    assert_eq!(
        r.resolve(&[("brand", "sea"), ("mode", "dark")], "action")
            .unwrap()
            .json,
        blue
    );
    assert!(r
        .resolve(&[("mode", "typo")], "action")
        .unwrap_err()
        .contains("typo"));
}

#[test]
fn resolution_order_controls_all_six_axes_and_later_sources_win() {
    let r=Resolver::parse(r##"{"version":"2025.10","modifiers":{
 "brand":{"contexts":{"sun":[{"n":{"$type":"number","$value":1}}]}},
 "density":{"contexts":{"compact":[{"n":{"$type":"number","$value":2}}]}},
 "mode":{"contexts":{"dark":[{"n":{"$type":"number","$value":3}}]}},
 "contrast":{"contexts":{"high":[{"n":{"$type":"number","$value":4}}]}},
 "motion":{"contexts":{"reduce":[{"n":{"$type":"number","$value":5}}]}},
 "platform":{"contexts":{"web":[{"n":{"$type":"number","$value":0}},{"n":{"$type":"number","$value":6}}]}}
 },"resolutionOrder":[{"$ref":"#/modifiers/brand"},{"$ref":"#/modifiers/density"},{"$ref":"#/modifiers/mode"},{"$ref":"#/modifiers/contrast"},{"$ref":"#/modifiers/motion"},{"$ref":"#/modifiers/platform"}]}"##).unwrap();
    let choices = [
        ("platform", "web"),
        ("motion", "reduce"),
        ("contrast", "high"),
        ("mode", "dark"),
        ("density", "compact"),
        ("brand", "sun"),
    ];
    for (i, expected) in ["6", "5", "4", "3", "2", "1"].iter().enumerate() {
        assert_eq!(r.resolve(&choices[i..], "n").unwrap().json, *expected);
    }
}

#[test]
fn unsupported_constructs_are_reported_and_extensions_remain_opaque() {
    for (source, reason) in [
        (
            r#"{"a":{"$extends":"{b}","$extensions":{"vendor":{"$extends":"ok"}}}}"#,
            "$extends",
        ),
        (
            r#"{"a":{"$type":"number","$value":1,"nested":{"$value":2}}}"#,
            "nested",
        ),
        (r#"{"a":{"$value":{"$ref":"other.json"}}}"#, "other.json"),
        (r#"{"a":{"$type":"custom","$value":1}}"#, "custom"),
        (
            r#"{"a":{"$type":"number","$value":1},"a.b":{"$value":2}}"#,
            "a.b",
        ),
    ] {
        let r = Resolver::from_tokens(source).unwrap();
        assert!(
            r.resolve(&[], "a").unwrap_err().contains(reason),
            "{reason}"
        );
        assert_eq!(r.export(), source);
    }
}

#[test]
fn root_tokens_and_incomplete_composites_have_distinct_diagnostics() {
    let r=Resolver::from_tokens(r#"{"space":{"$type":"dimension","$root":{"$value":{"value":8,"unit":"px"}},"bad":{"$value":{"unit":"px"}}},"copy":{"$value":"{space.$root}"},"alias":{"$value":"{space}"}}"#).unwrap();
    assert_eq!(r.resolve(&[], "copy").unwrap().token_type, "dimension");
    assert!(r
        .resolve(&[], "alias")
        .unwrap_err()
        .contains("alias -> space"));
    assert!(r
        .resolve(&[], "space.bad")
        .unwrap_err()
        .contains("space.bad.value"));
}

#[test]
fn nested_aliases_have_a_combined_expansion_limit() {
    let mut source = String::from(r#"{"base":{"$type":"fontFamily","$value":"Inter"}"#);
    let mut prev = String::from("base");
    for i in 0..34 {
        source.push_str(&format!(
            r#","f{i}":{{"$type":"fontFamily","$value":["{{{prev}}}"]}}"#
        ));
        prev = format!("f{i}");
    }
    source.push('}');
    let r = Resolver::from_tokens(&source).unwrap();
    assert!(r
        .resolve(&[], &prev)
        .unwrap_err()
        .contains("depth exceeded"));
}

#[test]
fn repeated_references_cannot_expand_without_bound() {
    let mut source = format!(
        r#"{{"base":{{"$type":"fontFamily","$value":"{}"}}"#,
        "x".repeat(4096)
    );
    let mut prev = String::from("base");
    for i in 0..11 {
        source.push_str(&format!(
            r#","f{i}":{{"$type":"fontFamily","$value":["{{{prev}}}","{{{prev}}}"]}}"#
        ));
        prev = format!("f{i}");
    }
    source.push('}');
    let r = Resolver::from_tokens(&source).unwrap();
    assert!(r.resolve(&[], &prev).is_err());
}

/// Keep in step with the coverage table in docs/dtcg-research.md.
#[test]
fn every_2025_10_construct_resolves_or_names_what_is_unsupported() {
    let px = r#"{"value":1,"unit":"px"}"#;
    let ms = r#"{"value":1,"unit":"ms"}"#;
    let ink = r##"{"colorSpace":"srgb","components":[0,0,0],"alpha":0.5,"hex":"#000000"}"##;
    for (ty, value) in [
        ("color", ink.into()),
        ("dimension", px.into()),
        ("fontFamily", r#"["Inter","serif"]"#.into()),
        ("fontWeight", r#""bold""#.into()),
        ("duration", ms.into()),
        ("cubicBezier", "[0,0,1,1]".into()),
        ("number", "1".into()),
        ("strokeStyle", r#""dashed""#.into()),
        (
            "strokeStyle",
            format!(r#"{{"dashArray":[{px}],"lineCap":"round"}}"#),
        ),
        (
            "border",
            format!(r#"{{"color":{ink},"width":{px},"style":"solid"}}"#),
        ),
        (
            "transition",
            format!(r#"{{"duration":{ms},"delay":{ms},"timingFunction":[0,0,1,1]}}"#),
        ),
        (
            "shadow",
            format!(r#"{{"color":{ink},"offsetX":{px},"offsetY":{px},"blur":{px},"spread":{px}}}"#),
        ),
        ("gradient", format!(r#"[{{"color":{ink},"position":0}}]"#)),
        (
            "typography",
            format!(
                r#"{{"fontFamily":"Inter","fontSize":{px},"fontWeight":400,"letterSpacing":{px},"lineHeight":1}}"#
            ),
        ),
    ] {
        let source = format!(
            r#"{{"g":{{"$type":"{ty}","$description":"d","$deprecated":true,"$root":{{"$value":{value}}},"copy":{{"$value":"{{g.$root}}"}}}}}}"#
        );
        let r = Resolver::from_tokens(&source).unwrap();
        let copy = r.resolve(&[], "g.copy").unwrap();
        assert_eq!((copy.token_type.as_str(), &copy.json), (ty, &value));
        assert_eq!(r.export(), source);
    }

    let manifest = |order: &str, sources: &str| {
        format!(
            r##"{{"version":"2025.10","sets":{{"a":{{"sources":[{{"n":{{"$type":"number","$value":1}}}}]}},"b":{{"sources":[{sources}]}}}},"resolutionOrder":[{order}]}}"##
        )
    };
    let set = r##"{"$ref":"#/sets/b"}"##;
    for (source, reason) in [
        (
            r#"{"n":{"$extends":"{b}"}}"#.into(),
            "unsupported field $extends at n",
        ),
        (
            r##"{"n":{"$ref":"#/b"}}"##.into(),
            "unsupported field $ref at n",
        ),
        (
            r#"{"n":{"$type":"vendor","$value":1}}"#.into(),
            "unsupported type vendor at n",
        ),
        (
            r#"{"n":{"$value":{"$ref":"b.json#/n"}}}"#.into(),
            "unsupported reference b.json#/n at n",
        ),
        (
            manifest(set, r#"{"$ref":"b.json"}"#),
            r#"unsupported source reference "b.json" in b"#,
        ),
        (
            manifest(set, r##"{"$ref":"#/sets/a"}"##),
            r##"unsupported source reference "#/sets/a" in b"##,
        ),
        (
            manifest(r#"{"$ref":"b.json"}"#, ""),
            "unsupported reference b.json",
        ),
        (
            manifest(r#"{"type":"set","name":"c","sources":[]}"#, ""),
            "unsupported inline entry in resolutionOrder",
        ),
    ] {
        let r = if source.contains("resolutionOrder") {
            Resolver::parse(&source)
        } else {
            Resolver::from_tokens(&source)
        }
        .unwrap();
        let error = r.resolve(&[], "n").unwrap_err();
        assert!(error.contains(reason), "{reason}: {error}");
    }
}
