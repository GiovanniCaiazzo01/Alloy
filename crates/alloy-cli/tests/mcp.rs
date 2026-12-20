#[test]
fn local_stdio_client() {
    assert!(std::process::Command::new("python3")
        .args([
            "-I",
            "-S",
            "tests/mcp.py",
            env!("CARGO_BIN_EXE_alloy-studio")
        ])
        .status()
        .unwrap()
        .success());
}

#[test]
fn concurrent_http_clients() {
    assert!(std::process::Command::new("python3")
        .args([
            "-I",
            "-S",
            "tests/mcp_http.py",
            env!("CARGO_BIN_EXE_alloy-studio")
        ])
        .status()
        .unwrap()
        .success());
}
