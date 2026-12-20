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
