use std::{
    io::Write,
    process::{Command, Output, Stdio},
};

fn build(format: &str, input: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_alloy"))
        .args(["build", "-", "--format", format])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn portable_theme_keeps_aliases_and_sorts_steps() {
    let theme = r##"{"format":"alloy/1","theme":{"name":"One","fontFamily":"Open Sans","primitives":{"ink":{"900":"#111","50":"#fff"}},"semantics":[{"name":"link","value":"ink.900"}],"typography":{},"breakpoints":{}}}"##;
    let out = build("css", theme);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(String::from_utf8(out.stdout).unwrap(),":root {\n  --font-sans: \"Open Sans\", sans-serif;\n\n  --color-ink-50: #fff;\n  --color-ink-900: #111;\n\n  --color-link: var(--color-ink-900);\n}\n");
    assert_eq!(build("json", theme).stdout, format!("{theme}\n").as_bytes());
}

#[test]
fn dimensions_colors_and_aliases_follow_their_categories() {
    let input = r##"{"spacing":{"$type":"dimension","sm":{"$value":{"value":4,"unit":"px"}}},"radius":{"card":{"$value":"{spacing.sm}"}},"breakpoints":{"wide":{"$value":{"$ref":"#/spacing/sm/$value"}}},"width":{"$type":"dimension","$value":{"value":5,"unit":"rem"}},"opacity":{"muted":{"$type":"number","$value":0}},"ink":{"$type":"color","$value":{"colorSpace":"srgb","components":[1,0,0],"alpha":0.5}},"brand":{"$value":"{ink}"},"link":{"$value":{"$ref":"#/brand/$value"}}}"##;
    let out = build("tailwind", input);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let css = String::from_utf8(out.stdout).unwrap();
    for expected in [
        "@theme {",
        "--spacing-sm: 4px;",
        "--radius-card: var(--spacing-sm);",
        "--breakpoint-wide: 4px;",
        "--dimension-width: 5rem;",
        "--opacity-muted: 0;",
        "--color-ink: color(srgb 1 0 0 / 0.5);",
        "--color-brand: var(--color-ink);",
        "--color-link: var(--color-brand);",
    ] {
        assert!(css.contains(expected), "{expected} in {css}");
    }
    assert!(String::from_utf8_lossy(&out.stderr).contains("breakpoints.wide"));
    assert_eq!(build("json", input).stdout, format!("{input}\n").as_bytes());
}

#[test]
fn composite_properties_remain_live() {
    let out = build("css", include_str!("fixtures/composites.json"));
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let css = String::from_utf8(out.stdout).unwrap();
    for expected in [
        "--border-rule: var(--dimension-unit) solid var(--color-red);",
        "--shadow-lift: inset var(--dimension-unit) var(--dimension-unit) var(--dimension-unit) var(--dimension-unit) var(--color-red), var(--dimension-unit)",
        "--background-image-wash: linear-gradient(var(--color-red) 0%, var(--color-clear) 100%);",
        "--font-family: \"Noto Sans 日本語\", sans-serif;",
        "--text-body: var(--dimension-size);",
        "--text-label: var(--text-body);",
        "--text-label--line-height: var(--text-body--line-height);",
        ".type-label {",
    ] {
        assert!(css.contains(expected),"{expected} in {css}");
    }
}

#[test]
fn rejects_invalid_inputs_without_partial_output() {
    for (input, reason) in [
        ("{", "byte"),
        ("{}", "no tokens"),
        (r#"{"a":{"$value":"{b}"},"b":{"$value":"{a}"}}"#, "cycle"),
        (r#"{"link":{"$value":"{absent}"}}"#, "link -> absent"),
        (
            r#"{"opacity":{"fade":{"$type":"number","$value":1.1}}}"#,
            "opacity.fade",
        ),
        (
            r#"{"a-b":{"$type":"number","$value":2},"a":{"b":{"$type":"number","$value":1}}}"#,
            "duplicate CSS variable",
        ),
        (r#"{"wash":{"$type":"gradient","$value":[]}}"#, "wash"),
        (
            r#"{"unsafe;}":{"$type":"number","$value":1}}"#,
            "unsupported field unsafe;}",
        ),
        (
            r#"{"unsafe;":{"$type":"number","$value":1}}"#,
            "invalid CSS name",
        ),
    ] {
        let out = build("css", input);
        assert!(!out.status.success(), "{input}");
        assert!(out.stdout.is_empty());
        assert!(
            String::from_utf8_lossy(&out.stderr).contains(reason),
            "{input}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
}

#[test]
fn rejects_unknown_output_format_without_input() {
    // The CLI can exit before a piped write, so supply closed stdin.
    let out = Command::new(env!("CARGO_BIN_EXE_alloy"))
        .args(["build", "-", "--format", "unknown"])
        .output()
        .unwrap();
    assert!(out.stdout.is_empty());
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("unknown output format"));
}

#[test]
fn warns_for_sampled_expressions_and_flattened_pointers() {
    let input = r##"{"base":{"$type":"dimension","$value":{"value":4,"unit":"px"}},"gap":{"$type":"dimension","$value":{"value":1,"unit":"px"},"$extensions":{"alloy":{"category":"spacing","expression":{"op":"multiply","args":["{base}",3]}}}},"count":{"$type":"number","$value":{"$ref":"#/base/$value/value"}},"other":{"$type":"dimension","$value":{"value":"{count}","unit":"rem"}}}"##;
    let out = build("css", input);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let css = String::from_utf8(out.stdout).unwrap();
    assert!(css.contains("--spacing-gap: 12px;"));
    assert!(css.contains("--number-count: 4;"));
    assert!(css.contains("--dimension-other: calc(var(--number-count) * 1rem);"));
    let warnings = String::from_utf8(out.stderr).unwrap();
    assert!(warnings.contains("gap: Alloy expression flattened"));
    assert!(warnings.contains("count: component pointer flattened"));
    let json = build("json", input);
    assert!(json.stderr.is_empty());
    assert_eq!(json.stdout, format!("{input}\n").as_bytes());
}

#[test]
fn default_manifest_keeps_typography_size_pointers_live() {
    let input = r##"{"version":"2025.10","sets":{"base":{"sources":[{
 "title":{"$type":"typography","$value":{"fontFamily":"Inter","fontWeight":"bold","fontSize":{"value":2,"unit":"rem"},"lineHeight":1,"letterSpacing":{"value":0,"unit":"px"}}},
 "spacing":{"heading":{"$type":"dimension","$value":{"$ref":"#/title/$value/fontSize"}}}
 }]}},"resolutionOrder":[{"$ref":"#/sets/base"}]}"##;
    let out = build("css", input);
    assert!(out.status.success());
    assert!(String::from_utf8_lossy(&out.stdout).contains("--spacing-heading: var(--text-title);"));
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "warning: resolver manifest flattened to default context\n"
    );
}
