# 01 — Ship a standalone macOS app with Tauri

**Prerequisite** — Current React and Node board. No earlier product PR required. Keep the existing product name and choose a stable application identifier. Record it for later upgrades.

**Done when** a user can drag the app from a DMG into Applications, open it on a Mac with an initialized Codex profile and use the board without Docker, Node on PATH, Xcode, a source checkout, a browser or separate connector installers. GitHub and dispatch setup must not block local browsing.

## Implementation

1. Trace the existing contracts in frontend/src/lib/api.ts, src/server.mjs, src/board, src/connector, src/integrations and src/storage. Capture a parity checklist before replacing any path. Keep Vite, React and the synthetic web test harness.
2. Add a [Tauri 2](https://v2.tauri.app/) desktop target in src-tauri. Rewrite the entire production Node backend in Rust in this milestone. Ship a single native executable with local React assets rendered in the system WebView. No Node runtime, backend JavaScript, sidecar, bundled browser, local HTTP server or installation-time runtime download. Keep Node tooling for frontend development and tests only. Use narrowly scoped Tauri commands, events and window permissions. Restrict navigation and validate privileged inputs in Rust.
3. Absorb the Mac connector and profile-specific launch behavior into the bundle. Replace container handoffs with local calls where possible. Retain the shared App Server requirement for existing Codex dispatch. Show actionable diagnostics for missing binaries, profile paths, sockets and GitHub credentials. Never silently launch an unrelated session. Retire Docker and manual installers from the supported runtime and remove obsolete tracked plumbing after parity. Document how existing users can safely stop the old services without touching them during implementation.
4. Default to private per-user Application Support storage independent of the installation. Keep one writer, preserve restrictive permissions, and keep credentials outside SQLite. Offer explicit first-run import from a stopped installation’s .board directory or configured state path. See docs/configuration.md for legacy JSON, SQLite, preferences and connector ownership. Validate schema, back up before upgrading, stage and verify import transactionally, retain originals, prevent accidental overwrite and make retries idempotent. Never replay connector queues. Flag interrupted sends for reconciliation.
5. Give a board task stable local identity independent of its conversation. Preserve old references and links. Support tasks with zero or multiple session associations keyed by environment, harness, profile and native session ID. Keep board lane independent of runtime status. Isolate platform, harness, task source and Git integration code behind small boundaries. Implement only current integrations here.
6. Add tray show/quit, opt-in login startup and notifications with private defaults. Explain close versus quit. Configure signed updates with a disabled state for unconfigured builds. Add [GitHub Actions packaging](https://v2.tauri.app/distribute/pipelines/github/) for Apple Silicon and Intel, PR checks without secrets and protected release jobs for signing, notarization and updater artifacts. Document key provisioning and local DMG smoke tests. Do not generate production keys or publish during this task.

## Rust port and parity checks

| Existing implementation | Required replacement |
| --- | --- |
| src/server.mjs, frontend/src/lib/api.ts | Map every user-facing route to typed request/result structs and an explicit command. Preserve validation, empty responses and actionable errors including conflicts. Retire internal connector routes. |
| frontend/src/lib/board-query.ts, src/board/board-stream.mjs, src/sync | Replace EventSource with a Tauri subscription. Subscribe before loading the snapshot, emit revisioned changes after commit, ignore stale responses and resync on gaps or wake. Release watchers on profile removal and quit. |
| src/board and src/storage | Keep business rules independent of Tauri. Serialize SQLite writes, run blocking reads off the UI thread, test timers with a controllable clock and persist send attempts before dispatch. |
| src/integrations and src/connector | Port read-only Codex discovery, rollout parsing, transcript and history pagination, model/project/skill lookup, GitHub refresh, profile launch and dispatch. Preserve the WebSocket /rpc transport over the selected Unix socket. A socket alone does not establish desktop ownership. |

Before removing the old backend, capture synthetic input/output fixtures from its tests. Reproduce storage, lifecycle, auto-resolution, preferences, sync and dispatch assertions in Rust. Keep pure browser tests. Inject a test transport for Playwright and check its serialized examples against Rust. Update npm test and CI to run the replacement suites. Remove unused production modules, dependencies, start scripts and obsolete installer instructions once the parity checklist passes.

For the v1 database in src/storage/board-store.mjs, preserve payload fields, positions, migrations, instances, settings and both browser preference tables. Break the mandatory thread dependency in tasks. Backfill a task-session relation with a foreign key to the local task and a unique (environment, harness, profile, native session ID) constraint. Map the original instance and thread to local Codex. Reuse an existing association for a sent Todo. Preserve unsent drafts. Never resurrect legacy JSON records already covered by migration markers. Check foreign keys and integrity before promoting the staged database and advancing its schema version.

## Release footprint

Build separate release binaries per architecture. Compare Cargo size optimization settings (s and z), LTO, a single codegen unit, symbol stripping and minimal crate features. Retain the smallest configuration that passes parity, startup and recovery checks. Inspect the dependency tree for duplicate runtimes and TLS stacks. Exclude source maps, fixtures, development assets and debug symbols from distributed bundles.

Report bytes for the executable, installed app and compressed DMG separately for each architecture, alongside the unoptimized-for-size release comparison. Automate artifact inspection for forbidden runtimes and backend scripts. Launch offline with developer tools absent and verify the app starts no backend child process or listening server. Document reproducible cargo fmt, clippy, test and Tauri release commands.

## Acceptance scenarios

- Launch a packaged build with a clean temporary home and restricted PATH. Verify empty onboarding, profile discovery, two profiles with identical thread IDs, live updates, transcript, search, lane drag/undo, preferences, notes, PR matching and cancellable auto-resolution. Stub terminal, targeted open and dispatch. Check that unavailable integrations degrade independently.
- Exercise fresh, legacy JSON and current SQLite imports, duplicate import, malformed data, newer schema and simulated write failure. Compare task counts, IDs, Todo order, settings, layout, PR links and send states across restart. Confirm source files are unchanged and rollback works.
- Reopen via tray, start a second instance, simulate worker failure, quit and relaunch. Check for orphan processes, duplicate watchers and lost state. Verify an invalid update signature cannot install. Record which packaged targets were actually launched.

## Verification and documentation

Follow AGENTS.md. Paths refer to the original repository. Follow moved code and the preceding PRs’ documented interfaces. Keep the shipped backend in Rust. Node is permitted only for development, frontend builds and tests. Record the initial per-target release size baseline for later milestones.

Use temporary app data, synthetic profiles, stub executables and local mock services. Never read live chats or send real tasks during tests. Run npm ci, npm run build, npm test, npm run test:e2e and npm run format:check, plus the desktop formatting, lint, test and package checks documented by the project. Test the scenarios above at the appropriate layers. Browser fixtures alone cannot verify native behavior. Record actual OS and artifact coverage, skipped checks and remaining limitations.

Update setup, usage and developer docs with configuration, failure recovery, schema changes and test commands. Include reviewed synthetic screenshots for UI changes.
