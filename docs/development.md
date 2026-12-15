# Development

Build on a Mac with Apple command-line tools, stable Rust, Node 24 and npm. Run `npm ci`, `npm run build`, then `cargo run --manifest-path src-tauri/Cargo.toml` for a local native build. Use a synthetic home and isolated app directory for testing. See [release checks](release.md) for both DMG targets and the restricted-PATH smoke script.

Start conversations in Codex. The board has no command for submitting prompts. Schema v3 removes legacy Todo storage. Keep old drafts out of imports and snapshots. The packaged executable embeds frontend/dist. Tauri uses the system WebView. The window listens for a committed revision before requesting a snapshot. Every invalidation fetches a full snapshot, so gaps and wake-ups converge without replay. The web transport is for development and tests only. Run `npm run dev:fixture` and `npm run dev:frontend` in separate terminals for a synthetic board.

| Area | Location |
| --- | --- |
| Window, commands, tray and updates | src-tauri/src/main.rs |
| Board state, mutation handling and timers | board.rs, engine.rs and lifecycle.rs |
| SQLite schema, recovery and preferences | storage.rs |
| Local Codex, transcript, rollout evidence and GitHub | discovery.rs and discovery/ |
| Profile-specific links, Terminal and project lookup | platform.rs and platform/ |
| WebView transport, components and pure helpers | frontend/src and public |
| Browser and IPC fixtures | frontend/e2e and test |

Run `npm test` for the frontend build, Rust, pure browser helpers and Vitest. Run `npm run test:e2e` and `npm run format:check` separately. Playwright starts isolated loopback fixtures. Its desktop test injects the Tauri bridge and shares a serialized note example with Rust. The auto-resolution fixture records 60 synthetic outputs of the former Node implementation at 8cd85c4.

See the [contract checklist](native-parity.md), [storage](storage-parity.md), [readers](discovery-parity.md) and [platform actions](platform-parity.md).
