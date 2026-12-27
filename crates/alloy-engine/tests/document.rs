use alloy_engine::{Document, Identity, Value};

const CUSTOM: &str = r##"{"format":"alloy/1","extra":[null,true,false,1e2,"\ud83c\udfa8"],
"theme":{"id":"a","name":"🎨","emoji":"🎨","fontFamily":"Inter",
"primitives":{"ink":{"0":"#AbC","725":"#12345678"}},
"semantics":[{"name":"link","type":"color","value":"ink.725","note":"kept"}],
"typography":{"link":{"size":"1rem","lineHeight":"1.5","letterSpacing":"-.1em","weight":450}},
"breakpoints":{"link":"40em"}}}"##;

#[test]
fn custom_steps_and_aliases_keep_identity_and_original_values() {
    let doc = Document::parse(CUSTOM).unwrap();
    let primitive = Identity::Primitive("ink".into(), 725);
    let shade = doc.token(&primitive).unwrap();
    assert_eq!(shade.value, Value::Color("#12345678".into()));
    assert_eq!(&CUSTOM[shade.span.range()], r##""#12345678""##);
    let link = doc.token(&Identity::Role("link".into())).unwrap();
    assert_eq!(link.value, Value::Alias(primitive));
    assert_eq!(link.original, r#""ink.725""#);
    assert_eq!(doc.tokens().len(), 5);
    let exported = doc.export();
    assert!(exported.contains(r#""extra":[null,true,false,1e2,"\ud83c\udfa8"]"#));
    assert!(exported.contains(r#""note":"kept""#));
    assert_eq!(Document::parse(&exported).unwrap().export(), exported);
}

#[test]
fn collisions_report_both_declarations() {
    let style = r#"{"size":"0","lineHeight":"1","letterSpacing":"0","weight":400}"#;
    for (input, first, last) in [
        (
            CUSTOM.replace(r#""725":"#, r##""725":"#abc","\u003725":"##),
            r#""725""#,
            r#""\u003725""#,
        ),
        (
            CUSTOM.replace(
                r#""semantics":["#,
                r##""semantics":[{"name":"link","value":"#fff"},"##,
            ),
            r#""link""#,
            r#""link""#,
        ),
        (
            CUSTOM.replace(r#""name":"link""#, r#""name":"ink-725""#),
            r#""725""#,
            r#""ink-725""#,
        ),
        (
            CUSTOM.replace(
                r#""typography":{"#,
                &format!(r#""typography":{{"link--line-height":{style},"#),
            ),
            r#""link--line-height""#,
            r#""link""#,
        ),
    ] {
        let error = Document::parse(&input).unwrap_err();
        let prior = error.previous.unwrap();
        assert_eq!(&input[prior.range()], first);
        assert_eq!(&input[error.span.range()], last);
        assert!(prior.start < error.span.start);
    }
}

#[test]
fn rejects_invalid_portable_values_at_the_offending_field() {
    for (old, new) in [
        ("ink.725", "ink.724"),
        ("#AbC", "#12"),
        ("1rem", "px"),
        ("40em", "20%"),
        ("450", "1001"),
        ("725", "0725"),
        ("link", "constructor"),
        ("Inter", "a,b"),
        ("alloy/1", "alloy/2"),
    ] {
        let input = CUSTOM.replacen(old, new, 1);
        let err = Document::parse(&input).unwrap_err();
        assert!(input[err.span.range()].contains(new), "{err:?}");
    }
    for bad in ["{", "[]", "1.", "false true", "[1,]", r#""\ud800""#] {
        assert!(Document::parse(bad).is_err());
    }
}

#[test]
fn patch_keeps_neighbors_and_source_identity() {
    let base = Document::parse(CUSTOM).unwrap();
    let patch = r##"{"primitives":{"ink":{"725":"#fff"}},"semantics":[{"name":"new","type":"color","value":"ink.0"}]}"##;
    let next = base.merge(patch).unwrap();
    let id = Identity::Primitive("ink".into(), 725);
    let shade = next.token(&id).unwrap();
    assert_eq!(shade.span.source, 1);
    assert_eq!(&patch[shade.span.range()], r##""#fff""##);
    assert_eq!(base.token(&id).unwrap().span.source, 0);
    let role = next.token(&Identity::Role("link".into())).unwrap();
    assert_eq!(role.span.source, 0);
    assert_eq!(role.value, Value::Alias(id));
    assert_eq!(next.tokens().len(), 6);
    assert!(next.export().contains(r#""note":"kept""#));
    assert!(next.merge(r#"{"name":"alone"}"#).is_err());
    let duplicate =
        r##"{"semantics":[{"name":"link","value":"#fff"},{"name":"link","value":"#000"}]}"##;
    let err = next.merge(duplicate).unwrap_err();
    assert_eq!(err.span.source, 2);
    assert_eq!(err.previous.unwrap().source, 2);
}

#[test]
fn patch_collision_points_to_new_declaration_even_when_processed_first() {
    let base = Document::parse(&CUSTOM.replace(r#""name":"link""#, r#""name":"blue-5""#)).unwrap();
    let err = base
        .merge(r##"{"primitives":{"blue":{"5":"#abc"}}}"##)
        .unwrap_err();
    assert_eq!(err.span.source, 1);
    assert_eq!(err.previous.unwrap().source, 0);
}

const SOURCE: &str = r##"{"color":"color(display-p3 1 0 0 / 0.5)","anchor":600,"light":0.96,"dark":0.24,"hue":12,"chroma":0.04,"lock":{"step":400,"background":"#000000","minimum":3}}"##;

/// A theme whose `red` scale comes from `SOURCE`, with one step of its own.
fn sourced() -> String {
    let settings = SOURCE.replacen(r#"{"color":"color(display-p3 1 0 0 / 0.5)","#, "", 1);
    let request =
        format!(r#"{{"op":"palette","source":"\"color(display-p3 1 0 0 / 0.5)\"",{settings}"#);
    let reply = alloy_engine::parse_json(&alloy_engine::compiler::request(&request), 0).unwrap();
    let shades = reply.get("content").unwrap().text().unwrap();
    let scale = shades.replacen('{', r##"{"725":"#abc","##, 1);
    CUSTOM
        .replace(
            r#""primitives":{"#,
            &format!(r#""primitives":{{"red":{scale},"#),
        )
        .replace(
            r#""breakpoints""#,
            &format!(r#""scaleSources":{{"red":{SOURCE}}},"breakpoints""#),
        )
}

fn compact(text: &str) -> String {
    Document::parse(text).unwrap().export()
}

#[test]
fn a_matching_scale_source_survives_verbatim_and_stays_out_of_stylesheets() {
    use alloy_engine::compiler::{compile, Format};
    let with = sourced();
    let without = with.replace(&format!(r#""scaleSources":{{"red":{SOURCE}}},"#), "");
    assert!(!without.contains("scaleSources"));
    assert_eq!(compact(&with), with.replace('\n', ""));
    assert_eq!(compact(&without), without.replace('\n', ""));
    for format in [
        Format::Css,
        Format::Tailwind,
        Format::TailwindV3,
        Format::Scss,
    ] {
        let [a, b] = [&with, &without].map(|text| compile(text, format).unwrap());
        assert_eq!(a.content, b.content);
        assert_eq!(a.warnings, b.warnings);
    }
    // Spelling does not matter, and steps the settings never made are not compared.
    for (old, new) in [("#ff000080", "#FF000080"), ("#abc", "#def")] {
        assert_ne!(with.replacen(old, new, 1), with);
        assert!(compact(&with.replacen(old, new, 1)).contains(SOURCE));
    }
}

#[test]
fn a_scale_source_that_no_longer_matches_is_dropped() {
    let text = sourced();
    let edits = [
        // Any generated shade, not only the anchor.
        text.replacen("#ff000080", "#ff000081", 1),
        text.replacen(r#""950":"#, r##""951":"##, 1),
        // The scale was renamed or removed.
        text.replacen(r#""red":{"725""#, r#""crimson":{"725""#, 1),
        // Settings that produce another scale, or none.
        text.replacen(r#""hue":12"#, r#""hue":13"#, 1),
        text.replacen(r#""minimum":3"#, r#""minimum":21"#, 1),
    ];
    for edited in edits {
        assert_ne!(edited, text);
        let exported = compact(&edited);
        assert!(!exported.contains("scaleSources"), "{exported}");
    }
    // Only the entry that lost its scale goes.
    let extra = text.replacen(
        r#""scaleSources":{"#,
        &format!(r#""scaleSources":{{"gone":{SOURCE},"#),
        1,
    );
    assert_eq!(compact(&extra), compact(&text));
}

#[test]
fn malformed_scale_sources_are_rejected_at_the_offending_field() {
    let long = format!("#ff0000{}", " ".repeat(1024));
    for (old, new) in [
        (
            r#""scaleSources":{"red""#,
            r#""scaleSources":{"constructor""#,
        ),
        ("color(display-p3 1 0 0 / 0.5)", "url(x)"),
        (
            "color(display-p3 1 0 0 / 0.5)",
            "color(display-p3 1 0 1e999)",
        ),
        ("color(display-p3 1 0 0 / 0.5)", long.as_str()),
        (r#""anchor":600"#, r#""anchor":650"#),
        (r#""anchor":600"#, r#""anchor":"600""#),
        (r#""light":0.96"#, r#""light":1.5"#),
        (r#""dark":0.24"#, r#""dark":-1"#),
        (r#""hue":12"#, r#""hue":1e999"#),
        (r#""chroma":0.04"#, r#""chroma":null"#),
        (r#""step":400"#, r#""step":401"#),
        (r##""background":"#000000""##, r##""background":"#0000""##),
        (r#""minimum":3"#, r#""minimum":0"#),
    ] {
        let text = sourced();
        let input = text.replacen(old, new, 1);
        assert_ne!(input, text);
        let error = Document::parse(&input).unwrap_err();
        let value = new.rsplit([':', '{']).next().unwrap();
        assert!(
            input[error.span.range()].contains(value),
            "{new}: {error:?}"
        );
    }
    for setting in ["color", "anchor", "light", "dark", "hue", "chroma"] {
        let input = sourced().replacen(&format!(r#""{setting}":"#), r#""other":"#, 1);
        let error = Document::parse(&input).unwrap_err();
        assert_eq!(error.message, "missing required field", "{setting}");
    }
    for input in [
        sourced().replacen(&format!(r#"{{"red":{SOURCE}}}"#), "[]", 1),
        sourced().replacen(SOURCE, "1", 1),
    ] {
        assert!(Document::parse(&input).is_err());
    }
}

#[test]
fn merging_shades_keeps_or_drops_the_scale_source_with_them() {
    let text = sourced();
    let base = Document::parse(&text).unwrap();
    let merge = |patch: &str| base.merge(patch).unwrap().export();
    assert!(merge(r##"{"primitives":{"ink":{"0":"#000"}}}"##).contains(SOURCE));
    assert!(!merge(r##"{"primitives":{"red":{"300":"#000"}}}"##).contains("scaleSources"));

    // A patch can bring the scale and its source to a theme that has neither.
    let plain = Document::parse(CUSTOM).unwrap();
    assert_eq!(
        plain.merge(&text).unwrap().export().matches(SOURCE).count(),
        1
    );
    let renamed = text.replace(r#""red":"#, r#""Deep Red":"#);
    let start = renamed.find(r#"{"Deep Red":{"725""#).unwrap();
    let end = renamed.find(r#","ink""#).unwrap();
    let patch = format!(
        r#"{{"primitives":{}}},"scaleSources":{{"Deep Red":{SOURCE}}}}}"#,
        &renamed[start..end]
    );
    let merged = plain.merge(&patch).unwrap().export();
    assert!(merged.contains(&format!(r#""scaleSources":{{"deep-red":{SOURCE}}}"#)));

    let only = format!(r#"{{"scaleSources":{{"red":{SOURCE}}}}}"#);
    assert_eq!(
        base.merge(&only).unwrap_err().message,
        "no supported tokens"
    );
    let broken = patch.replace(r#""anchor":600"#, r#""anchor":1"#);
    let error = plain.merge(&broken).unwrap_err();
    assert_eq!(
        (error.message, error.span.source),
        ("unknown scale step", 1)
    );
}
