use alloy_engine::css::Index;

#[test]
fn trace_all_candidates_across_theme_and_scoped_module() {
    let base = "/* 🎨 */ @theme inline { --color-ink: #123; }";
    let module = "@media (width > 30rem) { :global([data-theme=dark]) .title { --color-ink: white; color: var(--color-ink); } }";
    let mut index = Index::default();
    index.add("base.css", base);
    index.add("Title.module.css", module);
    assert!(index.diagnostics.is_empty());
    assert_eq!(index.references.len(), 1);
    let usage = &index.references[0];
    assert_eq!(&module[usage.span.range()], "var(--color-ink)");
    assert_eq!(usage.span.source, 1);
    let candidates: Vec<_> = index.definitions(usage.name).collect();
    assert_eq!(candidates.len(), 2);
    assert_eq!(&base[candidates[0].span.range()], "--color-ink: #123");
    assert_eq!(candidates[0].span.source, 0);
    assert!(candidates[0].is_theme());
    assert_eq!(candidates[1].value, "white");
    assert_eq!(
        candidates[1].context,
        [
            "@media (width > 30rem)",
            ":global([data-theme=dark]) .title"
        ]
    );
    assert_eq!(usage.context, candidates[1].context);
    assert_eq!(index.paths[usage.span.source], "Title.module.css");
}
#[test]
fn nested_fallbacks_retain_exact_ranges_and_ignore_literal_text() {
    let css = r#".é { content: "}; var(--fake)"; /* var(--ignored) */ color: var(--墨, var(--backup, rgb(1, 2, 3))); }"#;
    let mut index = Index::default();
    index.add("日本.css", css);
    assert!(index.diagnostics.is_empty());
    assert_eq!(index.references.len(), 2);
    let [outer, inner] = index.references.as_slice() else {
        panic!()
    };
    assert_eq!(outer.name, "--墨");
    assert_eq!(outer.fallback, Some("var(--backup, rgb(1, 2, 3))"));
    assert_eq!(inner.fallback, Some("rgb(1, 2, 3)"));
    assert_eq!(&css[inner.span.range()], outer.fallback.unwrap());
    assert_eq!(
        &css[outer.span.range()],
        "var(--墨, var(--backup, rgb(1, 2, 3)))"
    );
    assert_eq!(inner.context, [".é"]);
}
#[test]
fn incomplete_css_is_local() {
    let css=":root { --ok: blue; --empty: ; color: var(--broken; --after: var(--ok) } .next { --last: green; --unfinished:";
    let mut index = Index::default();
    index.add("bad.css", css);
    assert_eq!(
        index
            .declarations
            .iter()
            .map(|d| d.name)
            .collect::<Vec<_>>(),
        ["--ok", "--after", "--last"]
    );
    assert_eq!(index.references[0].name, "--ok");
    for expected in ["--empty:", "color: var(--broken", "--unfinished:"] {
        assert!(index
            .diagnostics
            .iter()
            .any(|e| &css[e.span.range()] == expected));
    }
    assert!(index
        .diagnostics
        .iter()
        .any(|e| e.message == "unclosed block"));
}
#[test]
fn arbitrary_utilities_link_to_variables_in_apply_and_markup() {
    let css = ".card { @apply hover:bg-[var(--surface,#fff)] w-[42px]; }";
    let jsx = r#"<div className="card md:text-(--ink) [padding:var(--space)]" />"#;
    let mut index = Index::default();
    index.add("Card.module.css", css);
    index.add("Card.tsx", jsx);
    assert!(index.diagnostics.is_empty());
    assert_eq!(
        index.utilities.iter().map(|u| u.raw).collect::<Vec<_>>(),
        [
            "hover:bg-[var(--surface,#fff)]",
            "w-[42px]",
            "md:text-(--ink)",
            "[padding:var(--space)]"
        ]
    );
    assert_eq!(index.utilities[0].context, [".card"]);
    assert_eq!(&jsx[index.utilities[2].span.range()], "md:text-(--ink)");
    assert_eq!(
        index.references.iter().map(|r| r.name).collect::<Vec<_>>(),
        ["--surface", "--ink", "--space"]
    );
    assert_eq!(index.references[0].fallback, Some("#fff"));
    assert_eq!(&jsx[index.references[1].span.range()], "--ink");
}
#[test]
fn lexical_errors_keep_following_rules_and_ignore_comment_punctuation() {
    let css=".a { --brand /*:*/: red; content: 'unfinished\n; color: var(/*,*/ --brand); background: url(data:image/png;base64,QQ==); } /* unfinished";
    let mut index = Index::default();
    index.add("a.css", css);
    assert_eq!(
        index
            .declarations
            .iter()
            .map(|d| d.name)
            .collect::<Vec<_>>(),
        ["--brand", "color", "background"]
    );
    assert_eq!(index.references[0].name, "--brand");
    assert_eq!(index.diagnostics.len(), 2);
    assert_eq!(&css[index.diagnostics[1].span.range()], "/* unfinished");
}
#[test]
fn empty_then_many_equally_named_module_tokens_stay_distinct() {
    let mut index = Index::default();
    use std::fmt::Write;
    let mut css = String::new();
    for i in 0..1284 {
        write!(
            css,
            ".badge-{i} {{ --badge: var(--color-status-internationalisation-warning); }}"
        )
        .unwrap();
    }
    index.add("empty.css", "");
    assert!(index.declarations.is_empty());
    index.add("Badge.module.css", &css);
    assert_eq!(index.definitions("--badge").count(), 1284);
    assert_eq!(index.references.len(), 1284);
    assert_eq!(index.references[1283].context, [".badge-1283"]);
    assert!(index.diagnostics.is_empty());
}
#[test]
fn unfinished_property_before_another_declaration_recovers_without_a_semicolon() {
    let css = ":root { --unfinished:\n  --accent: red; color:\n  var(--accent); }";
    let mut index = Index::default();
    index.add("editing.css", css);
    assert_eq!(index.diagnostics.len(), 1);
    assert_eq!(&css[index.diagnostics[0].span.range()], "--unfinished:");
    assert_eq!(index.definitions("--accent").next().unwrap().value, "red");
    assert_eq!(index.references[0].name, "--accent");
}
