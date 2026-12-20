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
