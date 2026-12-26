use std::{fs, path::PathBuf, process::Command};

struct Project(PathBuf);

impl Project {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("alloy-{name}-{}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn write(&self, path: &str, data: &str) {
        let file = self.0.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, data).unwrap();
    }

    fn scan(&self) -> String {
        self.scan_in("")
    }

    /// Scan a folder with an empty PATH, so that no other tool can help.
    fn scan_in(&self, folder: &str) -> String {
        let output = Command::new(env!("CARGO_BIN_EXE_alloy"))
            .current_dir(self.0.join(folder))
            .env("PATH", "")
            .arg("discover")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    }
}

impl Drop for Project {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn scans_two_members_without_loading_project_code() {
    let repo = Project::new("members");
    repo.write("package.json", r#"{"packageManager":"yarn@4.1.0","workspaces":{"packages":["packages/*"]},"scripts":{"postinstall":"touch RAN","build":"touch RAN"}}"#);
    repo.write(
        "packages/web/package.json",
        r#"{"name":"web","dependencies":{"next":"15","react":"19"}}"#,
    );
    repo.write("packages/web/app/page.tsx", "");
    repo.write(
        "packages/ui/package.json",
        r#"{"name":"@design/ui","devDependencies":{"vue":"3"}}"#,
    );
    repo.write(
        "packages/ui/tsconfig.json",
        r#"{
        // component imports
        "compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*","fallback/*"],}},
    }"#,
    );
    let trap = format!(
        "require('fs').writeFileSync('{}/RAN', '')",
        repo.0.display()
    );
    repo.write("packages/ui/.storybook/main.cjs", &trap);
    repo.write("packages/ui/Button.stories.ts", &trap);
    repo.write("packages/web/next.config.js", &trap);
    repo.write("other/package.json", "invalid");
    repo.write(".gitignore", "/packages/web/compiled/\n");
    repo.write("packages/web/compiled/tsconfig.json", "invalid");
    repo.write("packages/web/build/tsconfig.json", "invalid");
    let result = repo.scan();
    assert!(!repo.0.join("RAN").exists());
    for expected in [
        "yarn",
        "web",
        "@design/ui",
        "next",
        "vue",
        "packages/web/app/page.tsx",
        "packages/ui/.storybook/main.cjs",
        "packages/ui/Button.stories.ts",
        "@/*",
        "src/*",
        "fallback/*",
    ] {
        assert!(result.contains(&format!("\"{expected}\"")), "{result}");
    }
    assert_eq!(result.matches("\"name\":").count(), 2);
    assert_eq!(result, repo.scan());
    assert!(!repo.0.join("RAN").exists());
}

#[test]
fn respects_ignored_and_generated_paths_and_package_boundaries() {
    let repo = Project::new("paths");
    repo.write(
        "package.json",
        r#"{"workspaces":["packages/**","!packages/private/**"]}"#,
    );
    repo.write(".gitignore", "/packages/old/\n*.stories.tsx\n");
    repo.write("packages/ok/package.json", "{}");
    repo.write("packages/ok/.gitignore", "!Keep.stories.tsx\n/tmp/\n");
    repo.write("packages/ok/Keep.stories.tsx", "");
    repo.write("packages/ok/Skip.stories.tsx", "");
    repo.write(
        "packages/ok/.ignore",
        "docs/**\n!docs/Example.stories.tsx\n",
    );
    repo.write("packages/ok/docs/Example.stories.tsx", "");
    repo.write("packages/ok/docs/tsconfig.json", "invalid");
    for path in [
        "old",
        "private/sub",
        "ok/node_modules/pkg",
        "ok/build",
        "ok/tmp",
        "ok/dist",
        "ok/.next",
    ] {
        repo.write(&format!("packages/{path}/package.json"), "invalid");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(&repo.0, repo.0.join("packages/loop")).unwrap();
        symlink(
            "../old/package.json",
            repo.0.join("packages/ok/tsconfig.json"),
        )
        .unwrap();
        symlink("old", repo.0.join("packages/link")).unwrap();
    }
    let result = repo.scan();
    assert!(result.contains("Keep.stories.tsx"));
    assert!(result.contains("Example.stories.tsx"));
    assert!(!result.contains("Skip.stories.tsx"));
    assert_eq!(result.matches("\"name\":").count(), 1);
}

#[test]
fn detects_lockfiles_and_pnpm_members() {
    let repo = Project::new("locks");
    repo.write("package.json", "{}");
    for (lock, manager) in [
        ("package-lock.json", "npm"),
        ("yarn.lock", "yarn"),
        ("bun.lockb", "bun"),
        ("bun.lock", "bun"),
        ("pnpm-lock.yaml", "pnpm"),
    ] {
        repo.write(lock, "");
        assert!(repo
            .scan()
            .contains(&format!("\"packageManager\": \"{manager}\"")));
        fs::remove_file(repo.0.join(lock)).unwrap();
    }
    repo.write(
        "pnpm-workspace.yaml",
        "packages:\n  - './apps/*'\n  - '!apps/docs' # internal\n",
    );
    repo.write("apps/docs/package.json", "invalid");
    repo.write("apps/店/package.json", r#"{"name":"shop"}"#);
    repo.write("apps/店/example/package.json", "invalid");
    repo.write("apps/店/example/tsconfig.json", "invalid");
    repo.write("apps/店/src/main.ts", "");
    let result = repo.scan();
    assert!(result.contains("\"pnpm\""));
    assert!(result.contains("\"shop\""));
    assert!(result.contains("src/main.ts"));
    assert_eq!(result.matches("\"name\":").count(), 1);
}

#[test]
fn configured_roots_and_overrides_only_use_visible_files() {
    let repo = Project::new("config");
    repo.write("package.json", r#"{"workspaces":["unused/*"]}"#);
    repo.write(
        "alloy.toml",
        r#"
roots = ["clients/*"]
exclude = ["clients/old", "**/hidden/**"]
package_manager = "bun"
[overrides."clients/shop"]
frameworks = ["custom"]
entries = ["web/start.ts", "hidden/entry.ts", "../../outside.ts"]
storybook = ["docs/config.js"]
"#,
    );
    repo.write("clients/old/package.json", "invalid");
    repo.write(
        "clients/shop/package.json",
        r#"{"dependencies":{"react":"19"}}"#,
    );
    repo.write("clients/shop/web/start.ts", "");
    repo.write("clients/shop/hidden/entry.ts", "");
    repo.write("clients/shop/hidden/tsconfig.json", "invalid");
    repo.write("clients/shop/docs/config.js", "");
    repo.write("unused/site/package.json", "invalid");
    let result = repo.scan();
    for expected in [
        "bun",
        "custom",
        "clients/shop/web/start.ts",
        "clients/shop/docs/config.js",
    ] {
        assert!(result.contains(expected), "{result}");
    }
    for absent in ["hidden", "outside", "react"] {
        assert!(!result.contains(absent), "{result}");
    }
}

#[test]
fn shared_metadata_survives_an_empty_workspace_and_nested_repositories_are_skipped() {
    let repo = Project::new("shared");
    repo.write("package.json", r#"{"workspaces":["apps/*"]}"#);
    repo.write(
        "tsconfig.base.json",
        r#"{"compilerOptions":{"paths":{"@shared/*":["./shared/*"]}}}"#,
    );
    repo.write(".storybook/main.ts", "");
    repo.write("apps/external/.git", "gitdir: elsewhere");
    repo.write("apps/external/package.json", "invalid");
    repo.write("json.py", "raise RuntimeError('project code loaded')");
    let result = repo.scan();
    for expected in ["@shared/*", ".storybook/main.ts", "\"packages\": []"] {
        assert!(result.contains(expected), "{result}");
    }
}

#[test]
fn style_sources_follow_discovery_ownership_and_ignores() {
    let repo = Project::new("styles");
    repo.write("package.json", "{}");
    repo.write(".gitignore", "vendor/\n");
    for path in [
        "theme.css",
        "src/Card.module.css",
        "src/Card.tsx",
        "vendor/ignored.css",
        "dist/bundle.css",
    ] {
        repo.write(path, "");
    }
    let result = repo.scan();
    for entry in [
        "styleSources",
        "theme.css",
        "src/Card.module.css",
        "src/Card.tsx",
    ] {
        assert!(result.contains(entry), "{result}");
    }
    assert!(!result.contains("ignored.css") && !result.contains("bundle.css"));
}

#[test]
fn root_and_package_scans_describe_the_same_files() {
    let repo = Project::new("folders");
    repo.write(
        "package.json",
        r#"{"workspaces":["packages/*"],"packageManager":"pnpm@9"}"#,
    );
    // npm accepts a repeated key and uses the last value.
    repo.write(
        "packages/ui/package.json",
        r#"{"name":"old","name":"ui","dependencies":{"react":"18","react":"19"}}"#,
    );
    repo.write("packages/ui/src/index.tsx", "");
    repo.write("packages/ui/Button.stories.tsx", "");
    repo.write("packages/web/package.json", r#"{"name":"web"}"#);
    repo.write("packages/web/theme.css", "");
    let outside = Project::new("folders-outside");
    outside.write("private.css", "");
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(&repo.0, repo.0.join("packages/ui/loop")).unwrap();
        symlink(&outside.0, repo.0.join("packages/ui/escape")).unwrap();
    }
    let root = repo.scan();
    let package = repo.scan_in("packages/ui");
    for (result, prefix) in [(&root, "packages/ui/"), (&package, "")] {
        for file in ["src/index.tsx", "Button.stories.tsx"] {
            assert!(result.contains(&format!("\"{prefix}{file}\"")), "{result}");
        }
        assert!(result.contains("\"name\": \"ui\""), "{result}");
        assert_eq!(result.matches("\"react\"").count(), 1, "{result}");
        assert!(!result.contains("private"), "{result}");
    }
    assert!(root.contains("\"pnpm\"") && root.contains("\"packages/web/theme.css\""));
    assert!(!package.contains("web"), "{package}");
}
