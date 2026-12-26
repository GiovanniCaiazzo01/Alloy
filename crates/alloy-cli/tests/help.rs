use std::process::Command;

#[test]
fn help_prints_usage_and_exits_successfully() {
    for flag in ["--help", "-h"] {
        let output = Command::new(env!("CARGO_BIN_EXE_alloy"))
            .arg(flag)
            .output()
            .unwrap();
        assert!(output.status.success());
        assert!(output.stderr.is_empty());
        let help = String::from_utf8(output.stdout).unwrap();
        assert!(help.contains("11-step color scales"));
        assert!(help.contains("Usage: alloy"));
        assert!(help.contains("alloy-studio [studio [DIRECTORY]]"));
        assert!(help.contains("alloy-studio lsp"));
        assert!(help.contains("alloy-studio mcp [DIRECTORY]"));
        assert!(help.contains("Serve read-only design tools over stdio without a provider key"));
        assert!(help.contains("alloy-studio mcp --http PORT"));
        assert!(help.contains("requires ALLOY_MCP_ACCESS"));
        assert!(help.contains("stdio by default"));
        assert!(help.contains("alloy-studio lint"));
        assert!(help.contains("-h, --help"));
    }
}

#[test]
fn unexpected_arguments_fail_with_a_help_hint_on_stderr() {
    let output = Command::new(env!("CARGO_BIN_EXE_alloy"))
        .args(["--help", "extra"])
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8(output.stderr)
        .unwrap()
        .contains("alloy --help"));
}
