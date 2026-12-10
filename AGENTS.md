# Repository Guidelines

## Project Structure & Module Organization
AI Task Board is a local web application for Codex chats and GitHub pull requests. Backend ES modules live in `src/`: `server.mjs` is the HTTP entry point, `board/` manages task state and lifecycle, `integrations/` handles Codex and GitHub, `connector/` contains the Mac connector and Swift URL handler, and `sync/` contains file watchers. React/TypeScript browser code lives in `frontend/src/`; shared browser helpers and static CSS/assets live in `public/`; backend tests in `test/`; setup scripts in `scripts/`; user and developer documentation in `docs/`. Runtime state lives in ignored `.board/` files. Demos are local-only in ignored `demos/` and must not be committed.

## Build, Test, and Development Commands
- `npm ci`: install the locked dependencies.
- `npm run build`: type-check and build the React frontend.
- `npm run dev:frontend`: run the localhost Vite development server; proxy browser API requests to the running backend.
- `npm run typecheck`: check the frontend TypeScript types.
- `npm run test:frontend`: run Vitest component and state tests.
- `npm run test:e2e`: run Playwright with isolated synthetic fixtures.
- `npm start`: run the server directly at `http://127.0.0.1:4177`; use Node.js 24 LTS with the `codex` and `gh` commands.
- `npm test`: run the backend Node test suite and frontend Vitest suite.
- `node --test test/board.test.mjs`: run a focused test file.
- `./scripts/start-compose.sh --wait`: build and start the Docker Compose deployment; see `README.md` for macOS setup.
- `docker compose down`: stop the Compose services.

Run `npm run build`, `npm test`, and `npm run test:e2e` before submitting frontend changes. Vite build output and browser-test artifacts are ignored. `npm run format:check` checks frontend formatting.

## Coding Style & Naming Conventions
Follow the existing two-space indentation, single-quoted JavaScript strings, and semicolons. Use ES module imports with explicit file extensions. Backend modules use `.mjs`; React components use `.tsx`, typed frontend helpers use `.ts`, and shared browser modules use `.js`. Use descriptive camelCase identifiers and lowercase, hyphen-separated filenames such as `board-stream.mjs`. Keep integration logic in dedicated modules and browser state helpers separate from DOM rendering.

## Testing Guidelines
Use `node:test` and `node:assert/strict`, naming files `test/<feature>.test.mjs`. Add regression coverage for changed behavior, especially task lifecycle, synchronization, persistence, and desktop dispatch. Existing integration tests use temporary directories and stub executables; follow that pattern and clean up fixtures and environment changes. Run `npm test` before submitting. No numeric coverage threshold is configured.

## Commit & Pull Request Guidelines
Recent commits use short, imperative subjects such as “Add persistent On Hold lane and sort tasks by latest activity”; follow that style. PRs should explain the behavior change, relevant issue links, and validation performed. Include screenshots for visual changes and document any connector restart or installer rerun required.

## Configuration & Agent Instructions
Keep tokens, chat data, and local configuration out of commits. Preserve localhost binding and private runtime-state permissions. Read `RTK.md` in this directory if it exists and follow its instructions.

## Screenshots & Personal Information
- Capture screenshots and demos from isolated synthetic fixtures. Do not use the live board, real chats, task titles, prompts, account details, or private project names.
- Use fictitious names and generic paths such as `/workspace/demo-project`. Keep personal usernames, email addresses, home directories, credentials, and profile paths out of shared images and documentation.
- Review every image visually before committing it; check extracted text and image metadata when available. Keep any personal captures in ignored local storage, never in tracked screenshot directories.
- Do not commit `demos/`, demo-only helpers, `.board/`, `.env` files, or local Compose overrides. Use a GitHub noreply email for commits.
- If personal material has already been committed, flag it and, when authorized, remove every affected historical version as well as replacing the current file. Verify that replacement assets contain only synthetic data.
