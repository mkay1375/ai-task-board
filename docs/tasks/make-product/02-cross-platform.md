# 02 — Support Windows and Linux alongside macOS

**Prerequisite** — [01](01-tauri-desktop.md) is integrated. Read its desktop packaging, runtime and migration notes. Keep the same application ID, database semantics and macOS behavior.

**Done when** Windows and Linux users can install a native build, discover local Codex sessions, monitor changes, manage tasks and reopen the same board after an upgrade. Users can distinguish native Windows projects from WSL projects.

## Reference architecture — T3 Code

Before coding, study [T3 Code](https://github.com/pingdotgg/t3code) at a single revision. Record the commit and relevant source paths in the implementation notes, along with which patterns you adapted for Tauri and Rust. Keep the shipped backend free of Electron and Node.js.

Read the [installation and WSL guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/install.md) and [environment glossary](https://github.com/pingdotgg/t3code/blob/main/docs/internals/00_glossary.md). Trace how the [desktop app](https://github.com/pingdotgg/t3code/tree/main/apps/desktop) selects a distro, starts its runtime and reconnects to the [server](https://github.com/pingdotgg/t3code/tree/main/apps/server). Check the [release workflow](https://github.com/pingdotgg/t3code/blob/main/.github/workflows/release.yml) for target-specific packaging and test coverage.

Apply the environment boundary in Rust. Keep Windows UI and board storage on the host. Resolve provider binaries, authentication, project paths and filesystem events inside the selected distro. Explain how the Rust helper handles version mismatch and restart without confusing native Windows sessions with WSL sessions.

## Implementation

1. Audit the Rust backend, launch scripts and tests for macOS assumptions. Start with the equivalents of src/connector/desktop-link.mjs, src/integrations/instances.mjs, project-folder.mjs, codex-store.mjs and src/sync. Centralize user directories, process discovery, terminal/folder opening, app links, credential storage, login startup, notifications and file watching. Render platform capabilities in Settings. Prefer feature detection over OS guesses.
2. Use per-user local app data on Windows and XDG data directories on Linux with a home fallback. Preserve OS-specific protections. Handle drive letters, Windows path separators, Unicode and spaces, case sensitivity, symlinks, shell-free argument passing and GUI launches with limited PATH. Keep SQLite on the owning local filesystem. Handle unavailable keyrings, trays and notification services without losing access to the board or leaving an unreachable hidden window.
3. Detect Codex homes and allow manual profile selection. Support live changes with bounded polling when file events are unreliable. Probe terminal choices and targeted desktop links separately. Keep monitoring available when a desktop client or shared dispatch transport is missing. Explain unsupported actions in the UI and never open the wrong account.
4. Model each selected WSL distro as a distinct environment. List installed distros on demand and let users opt in. Run discovery and monitoring in the selected distro via a bundled compatible helper or equivalent local bridge. Exchange structured data over a private channel. Resolve Linux paths and read Codex state inside Linux. Keep board writes on Windows. Do not mount live SQLite across OS boundaries, install a distro or modify shell startup files. Handle stopped or missing distros and reconnect without duplicate sessions.
5. Extend Actions to build Windows x64 NSIS or MSI and Linux x64 AppImage plus DEB and RPM, retaining both Mac targets. Build any WSL helper from the same Rust sources and include it only in Windows packages. Document WebView dependencies, supported distributions, signing, update paths and checksums. Test packaged artifacts on their target OS. Additional ARM targets beyond Apple Silicon can follow separately.

## Platform contract and WSL boundary

Keep OS access behind Rust interfaces for paths, executable resolution, opening a validated target, credentials and background services. Return explicit unavailable, permission-denied and transient failures. Test with injected platform implementations. Keep platform-only crates behind target-specific Cargo dependencies and build all supported targets in CI.

Represent a project as an environment ID plus a native path. Never normalize a Linux path using Windows rules. For WSL use an explicitly selected distro, a fixed helper entry point and versioned, length-bounded messages with request ID, operation, payload and typed result. Check the protocol version before discovery. Expose only supported operations. On disconnect cancel pending requests, mark cached data stale, back off and reconcile from a fresh snapshot. Test incompatible versions, malformed frames and a distro exiting mid-scan.

## Acceptance scenarios

- On all three platforms exercise clean install, empty onboarding, synthetic history, running-to-completed changes, settings persistence, second launch, upgrade and quit. Include missing helper, unavailable terminal, path with spaces and non-ASCII username fixtures.
- With native Windows and two stub WSL environments sharing a session ID, verify three separate associations, correct folder targeting, disconnect and recovery. Verify macOS-only commands never run elsewhere.
- Add native CI smoke tests with a virtual display where needed. Separate simulated coverage from actual Windows, WSL and Linux runs. Document a repeatable manual checklist for desktop integrations unavailable in hosted CI.

## Verification and documentation

Follow AGENTS.md. Paths refer to the original repository. Follow moved code and the preceding PRs’ documented interfaces. Keep the shipped backend in Rust. Node is permitted only for development, frontend builds and tests. Compare release sizes per target against the preceding build and explain any material growth.

Use temporary app data, synthetic profiles, stub executables and local mock services. Never read live chats or send real tasks during tests. Run npm ci, npm run build, npm test, npm run test:e2e and npm run format:check, plus the desktop formatting, lint, test and package checks documented by the project. Test the scenarios above at the appropriate layers. Browser fixtures alone cannot verify native behavior. Record actual OS and artifact coverage, skipped checks and remaining limitations.

Update setup, usage and developer docs with configuration, failure recovery, schema changes and test commands. Include reviewed synthetic screenshots for UI changes.
