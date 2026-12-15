# Repository Guidelines

## Project Structure & Module Organization
AI Task Board is a native macOS application for Codex chats and GitHub pull requests. The Rust backend and test modules live in `src-tauri/src/`. React and TypeScript live in `frontend/src/`, shared browser helpers and CSS in `public/`, pure browser tests in `test/`, and synthetic fixtures in `frontend/e2e/`. Read `docs/development.md` and `docs/release.md` for local checks. Demos are local-only in ignored `demos/` and must not be committed.

## Build, Test, and Development Commands
- `npm ci`: install the locked dependencies.
- `npm run build`: type-check and build the React frontend.
- `npm run dev:frontend`: run the localhost Vite development server; proxy to the synthetic server from `npm run dev:fixture`.
- `npm run typecheck`: check the frontend TypeScript types.
- `npm run test:frontend`: run Vitest component and state tests.
- `npm run test:e2e`: run Playwright with isolated synthetic fixtures.
- `npm test` runs the Rust suite, pure browser tests and Vitest.
- `npm run desktop` builds the app and DMG using stable Rust and Node 24.
- Run Cargo fmt, Clippy and package checks from `docs/release.md` before submitting native changes.

Run `npm run build`, `npm test`, and `npm run test:e2e` before submitting frontend changes. Vite build output and browser-test artifacts are ignored. `npm run format:check` checks frontend formatting.

## Coding Style & Naming Conventions
Follow the existing two-space indentation, single-quoted JavaScript strings, and semicolons. Use ES module imports with explicit file extensions. Use rustfmt for backend modules. React components use `.tsx`, typed frontend helpers use `.ts`, and shared browser modules use `.js`. Use descriptive camelCase identifiers and lowercase, hyphen-separated filenames such as `board-stream.mjs`. Keep integration logic in dedicated modules and browser state helpers separate from DOM rendering.

## Testing Guidelines
Use Rust tests with synthetic data for backend behavior. For pure browser helpers use `node:test` and `node:assert/strict`, naming files `test/<feature>.test.mjs`. Add regression coverage for changed behavior, especially task lifecycle, synchronization, persistence, profile-specific launch, and opt-in notifications. Keep Codex access read-only. Keep legacy Todos out of the active database and test that upgrades preserve existing chats and task notes. Existing integration tests use temporary directories and stub executables; follow that pattern and clean up fixtures and environment changes. Run `npm test` before submitting. No numeric coverage threshold is configured.

## Commit & Pull Request Guidelines
Recent commits use short, imperative subjects such as “Add persistent On Hold lane and sort tasks by latest activity”; follow that style. PRs should explain the behavior change, relevant issue links, and validation performed. Include screenshots for visual changes and document any upgrade steps.

## Configuration & Agent Instructions
Keep tokens, chat data, and local configuration out of commits. Preserve localhost binding and private runtime-state permissions. Read `RTK.md` in this directory if it exists and follow its instructions.

## Screenshots & Personal Information
- Capture screenshots and demos from isolated synthetic fixtures. Do not use the live board, real chats, task titles, prompts, account details, or private project names.
- Use fictitious names and generic paths such as `/workspace/demo-project`. Keep personal usernames, email addresses, home directories, credentials, and profile paths out of shared images and documentation.
- Review every image visually before committing it; check extracted text and image metadata when available. Keep any personal captures in ignored local storage, never in tracked screenshot directories.
- Do not commit `demos/`, demo-only helpers, `.board/`, `.env` files, or local Compose overrides. Use a GitHub noreply email for commits.
- If personal material has already been committed, flag it and, when authorized, remove every affected historical version as well as replacing the current file. Verify that replacement assets contain only synthetic data.
