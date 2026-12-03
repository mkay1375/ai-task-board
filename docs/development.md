# Development

Use Node.js 24 LTS. There is no separate frontend build step or configured formatter.

## Repository layout

```text
src/
  server.mjs       HTTP entry point and static asset routes
  board/           Task state, Todos, lifecycle, and event stream
  integrations/    Codex stores and clients, GitHub, and profile settings
  connector/       Mac connector, private queue, desktop actions, Swift URL handler
  sync/            Local change notifications and file watchers
public/            Browser HTML, CSS, JavaScript, and favicon
test/              Node test suite and temporary integration fixtures
scripts/           Docker launcher and macOS installers
docs/              Setup, usage, configuration, and development guides
.board/            Ignored runtime state
demos/             Ignored local experiments; never part of a release
```

Keep the package manifest, Dockerfile, Compose configuration, license, README, and agent guidance at the repository root. Backend modules use `.mjs`; browser modules use `.js`. See [AGENTS.md](../AGENTS.md) for coding and privacy conventions.

## Commands

```sh
npm ci
npm start
npm test
node --test test/board.test.mjs
```

The integration suite binds temporary localhost ports and Unix sockets, writes only temporary stores, and cleans up its child processes. Run the full suite before submitting changes.

To check container packaging without replacing the running board:

```sh
docker build -t ai-task-board-check .
```

## Demos and screenshots

The `demos/` directory is ignored and local-only. Do not commit prototypes, screenshot sets, or demo-only helpers. Any visual material intended for sharing must use isolated synthetic data, generic paths, and no live chats or account details.

## Path changes

The server resolves static assets and default `.board/` state from the repository root. Setup scripts also change to that root before invoking Docker or writing installer configuration, so they can be called from another working directory. When moving a runtime entry point, update the Docker command, package scripts, installer paths, and integration-test launchers together.
