# Packaging AI Task Board

The macOS bundle identifier is `com.mkay1375.aitaskboard`. Keep it stable across upgrades. Both builds require macOS 13 or later. Use a clean macOS build machine with Apple developer tools, Node 24, npm and stable Rust via rustup.

## Local checks and size reports

```sh
rustup component add rustfmt clippy
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm ci
npm run build
npm run format:check
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
npm test
npx playwright install chromium
npm run test:e2e
for target in aarch64-apple-darwin x86_64-apple-darwin
do
  cargo tree --manifest-path src-tauri/Cargo.toml --target "$target" --locked --duplicates
  scripts/package-desktop.sh "$target" comparison
done
```

Inspect the tree for multiple async runtimes or TLS implementations. For a single build use `scripts/package-desktop.sh aarch64-apple-darwin release`. The underlying command is `npx tauri build --ci --target aarch64-apple-darwin --bundles app,dmg -- --locked`. Use Cargo's default target directory. The inspector requires one DMG in the target's bundle directory, checks architecture and identity, rejects extra executables, backend scripts and development assets, and inspects native linkage.

Each run replaces `src-tauri/target/sizes-<target>.tsv`. Preserve this file before another run. Columns record exact logical file bytes for the executable, all regular files inside the installed .app including that executable, and the compressed DMG. Comparison builds overwrite one another. Baseline uses release optimization 3, no explicit LTO, 16 codegen units and no stripping. The z and s builds each enable full LTO, one codegen unit and stripping. Compare profiles using the same compiler and signing mode. Before selecting a smaller build, repeat the launch and recovery tests with it. A cross-build alone provides no launch evidence.

## Smoke test

On a disposable Mac account with no real chats, credentials or other running board, disconnect networking, mount the matching DMG and drag the app into Applications. Run the following from the checkout on the test machine.

```sh
scripts/smoke-desktop.sh '/Applications/AI Task Board.app'
```

The harness starts the binary in a temporary home with an empty PATH, synthetic profile and isolated data. It skips the import dialog, checks WebView preference IPC, a second launch and a live synthetic title update, samples for backend children and TCP listeners, and terminates its own process. This does not disable networking or exercise the WebView controls.

Also test on a clean Mac without build tools. Open the installed app from Finder, verify first-run onboarding and empty state, close and reopen from the tray, launch twice and quit. Exercise a cold import using only synthetic profiles. Check both profiles, notes, Todo order, lane changes, settings and interrupted sends after restart. Verify no orphan process after quit. Record architecture, OS, bytes, effective profile, which packages launched and failures. Keep PR artifacts internal. Unsigned packages are for controlled development tests only.

## Signing and updates

The [GitHub Actions workflow](../.github/workflows/desktop.yml) uses read-only repository permissions. PR checks and packaging run without signing secrets. For official releases, an administrator must configure a protected GitHub environment named `desktop-release` with required reviewers and deployments limited to protected main. Restrict workflow changes and verify dependency changes before approval. Follow the [Tauri macOS signing guide](https://v2.tauri.app/distribute/sign/macos/) and [updater guide](https://v2.tauri.app/plugin/updater/).

1. Store the base64-encoded Developer ID Application certificate and private key export (.p12) in `APPLE_CERTIFICATE`. Use separate environment secrets `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_TEAM_ID`, `APPLE_ID` and `APPLE_PASSWORD` (Apple app-specific password).
2. Provision a separate password-protected Tauri updater key pair offline using the Tauri signer. Back it up outside the repository. Store the private key contents and password in the environment secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Supply the public key contents in the environment variable `BOARD_UPDATER_KEY` and an HTTPS update endpoint in `BOARD_UPDATER_URL`. Builds without this configuration disable updates.
3. After versioning and reviewing main, manually dispatch Desktop with mode signed. Both unsigned targets must pass before the environment approval. Each protected job signs, notarizes and checks the app, requests a notarization ticket for the DMG and staples it. Download the signed DMG, .app.tar.gz, .sig and byte report for each target. No job publishes a release or changes the update endpoint.
4. Before separate publication, verify both downloads with Gatekeeper on clean Macs. Test a staging feed with disposable keys, an increased version and the matching target entries `darwin-aarch64` and `darwin-x86_64`. Pair an archive with a signature from a different build and verify rejection and unchanged installed version after relaunch. Test the correct pair next. Keep architecture-specific URLs separate even if archive names match. Never distribute signing secrets with the app.
