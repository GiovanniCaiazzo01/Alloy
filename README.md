# Alloy

Edit design tokens, see where each color is used and export CSS.

[**Try it in your browser**](https://giovannicaiazzo01.github.io/Alloy/) · [Watch the 8-second demo](docs/media/demo.webm)

![Alloy Studio showing primary.500 set to #123456 and the dark blue Login button](docs/media/studio.png)

## Quick start

You need Node.js 24+, npm and Rust 1.85+.

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build:studio
./target/debug/alloy-studio studio ./your-project
```

Open the private link it prints. Start your app, enter its address in Orbit and
select **Authorize preview**. For a standalone editor without a project, run
`npm run portable` and open `portable/index.html`.

Alloy is not on npm, crates.io or GitHub Releases yet. If you received a private
build, [install that candidate](DISTRIBUTION.md#use-a-candidate). Builds exist for
Linux x86_64, Linux ARM64, macOS Apple Silicon, macOS Intel and Windows x64.

## Documentation

- [Studio](docs/studio.md): edit tokens, preview your app, trace changes, check accessibility
- [Command line and tools](docs/cli.md): compile, analyze, lint, MCP, JavaScript library
- [Visual testing](docs/visual-testing.md): baselines, revisions, change reports
- [Short guides](site/README.md)

## Development

```sh
npm run dev      # http://localhost:5173/Alloy/
npm run check    # quick tests
```

See the [contribution guide](CONTRIBUTING.md).

## License

[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), at your option. See also the
[third-party notices](THIRD_PARTY_NOTICES.md) and
[distribution notes](DISTRIBUTION.md).
