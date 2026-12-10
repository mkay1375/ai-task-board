# Development

Use Node.js 24 LTS. The frontend uses React, TypeScript, Vite, TanStack Query, selected shadcn/Base UI controls, Tailwind CSS, Lucide icons, and React Markdown. Prettier follows the repository’s two-space, single-quote style.

## Repository layout

```text
src/
  server.mjs       HTTP entry point and static asset routes
  board/           Task state, Todos, lifecycle, and event stream
  integrations/    Codex stores and clients, GitHub, and profile settings
  connector/       Mac connector, private queue, desktop actions, Swift URL handler
  sync/            Local change notifications and file watchers
  storage/         SQLite schema, transactions, migration, and preferences
frontend/src/      React components, typed API client, query state, and frontend tests
frontend/e2e/      Playwright tests and isolated synthetic API fixtures
public/            Shared task model and preferences helpers, CSS, and desktop-link launcher
test/              Node test suite and temporary integration fixtures
scripts/           Docker launcher and macOS installers
docs/              Setup, usage, configuration, and development guides
.board/            Ignored runtime state
demos/             Ignored local experiments; never part of a release
```

Keep the package manifest, Dockerfile, Compose configuration, license, README, and agent guidance at the repository root. Backend modules use `.mjs`; frontend components use `.tsx`, typed helpers use `.ts`, and shared browser modules use `.js`. See [AGENTS.md](../AGENTS.md) for coding and privacy conventions.

## Commands

```sh
npm ci
npm run build
npm start
npm test
npm run typecheck
npm run test:e2e
node --test test/board.test.mjs
```

For live frontend development, run the backend with `npm start` and `npm run dev:frontend` in another terminal. Vite listens on localhost and proxies `/api/` to `http://127.0.0.1:4177`; `BOARD_API_TARGET` can select an isolated backend. The production build is written to ignored `frontend/dist/`. Docker builds these assets in a separate build stage.

Install the browser once with `npx playwright install chromium` before browser tests. `npm run test:e2e` starts its own synthetic API server on port 4199 and Vite on port 4189; it never connects to the live board.

`npm test` builds the frontend, then runs Node backend tests and Vitest frontend tests; `npm run test:backend` and `npm run test:frontend` run either suite separately. `npm run format:check` checks frontend formatting.

The integration suite binds temporary localhost ports and Unix sockets, writes only temporary stores, and cleans up its child processes. Run the full suite before submitting changes.

To check container packaging without replacing the running board:

```sh
docker build -t ai-task-board-check .
```

## Demos and screenshots

The `demos/` directory is ignored and local-only. Do not commit prototypes, screenshot sets, or demo-only helpers. Any visual material intended for sharing must use isolated synthetic data, generic paths, and no live chats or account details.

## Path changes

The server resolves static assets and default `.board/` state from the repository root. Setup scripts also change to that root before invoking Docker or writing installer configuration, so they can be called from another working directory. When moving a runtime entry point, update the Docker command, package scripts, installer paths, and integration-test launchers together.

## Storage performance comparison

`node scripts/benchmark-storage.mjs /path/to/JSON-baseline-checkout` compares the actual board APIs against a separate checkout with the old JSON implementation. Both checkouts need their locked dependencies installed. The benchmark uses temporary synthetic fixtures only, tests 100, 1,000, and 10,000 tasks, alternates variant order, and runs three independent processes per size and variant. Each process performs 100 acknowledged single-task note saves, verifies task count and the saved note after reopening, and reports write p50/p95, first-open time (including migration for SQLite), warm reopen time, snapshot p50/p95 over 20 reads, and file sizes as JSON. It never uses the live board or calls Codex/GitHub. See [the measured report](storage-performance.md) for results and limitations.
