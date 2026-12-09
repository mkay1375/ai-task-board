# Configuration

Set environment variables before starting the board. The Compose launcher passes the supported container settings to Docker; direct runs read them from the shell.

| Environment variable | Default |
| --- | --- |
| `AI_BOARD_PORT` | `4177` for direct runs. Compose publishes localhost port `4177`. |
| `AI_BOARD_POLL_SECONDS` | `60` between background GitHub checks; local sync uses notifications and a separate one-second fallback. |
| `AI_BOARD_HISTORY_DAYS` | `14` |
| `AI_BOARD_CODEX_HOME` | Codex store path for Compose, defaults to `~/.codex`. Selects a single local store in direct mode. |
| `AI_BOARD_CODEX_PERSONAL_HOME` | Optional Compose store path overriding `AI_BOARD_CODEX_HOME`. |
| `AI_BOARD_CODEX_SOCKET` | Optional path to an existing Codex App Server control socket |
| `AI_BOARD_GITHUB_HOSTS` | Optional comma-separated hosts for GitHub Enterprise in direct runs |
| `AI_BOARD_STATE` | `.board/board.sqlite` in the project; a legacy JSON path is accepted for migration |

`TZ` controls the server time zone and defaults to `Asia/Tehran`. The browser’s Today only filter uses the browser time zone.

## Local data and permissions

The server listens on localhost. It reads stored Codex chat data and makes authenticated, read-only GitHub requests. By default, `.board/` stores Todo prompts, selected skill paths, settings, PR associations, and task status. Sending a task starts a Codex chat using the selected profile's permissions. Run one board server for each database. Display preferences are shared by browsers using that board.

The Mac connector uses the selected Codex profile’s permissions. Open approval requests and questions in Codex. Keep `.board/`, credentials, local Compose overrides, and personal screenshots out of Git.

## Local-only profiles

The tracked Compose configuration mounts only `~/.codex`. Additional profiles can sync through the Mac connector from Codex settings. For a local read-only mount, use an untracked `compose.override.yaml` and exclude it with `.git/info/exclude`. Keep machine-specific paths out of the tracked Compose file.

## SQLite storage and upgrading

All application-owned structured state now uses SQLite: tasks, Todos (including prompts and skills), instance profiles, auto-resolution settings, column layout, and browser preferences live in `board.sqlite`. The board server stores the expiring connector request queue and change revisions in `connector/connector.sqlite`. The Mac connector obtains requests and profile configuration through the board’s localhost API and maintains its own `connector/host.sqlite` profile cache for the URL handler. Each database is opened only by processes on its owning operating system; no live SQLite file is shared between macOS and the Linux container. Tables use primary keys and query-specific indexes for task visibility, Todo ordering, and queue claiming/expiry. Existing Codex databases, rollout files, credentials, and operating-system installer configuration remain owned by their original applications.

Stop the board and Mac connector before updating. Restart the board to import the existing `tasks.json`, `todos.json`, `instances.json`, `settings.json`, and `column-layout.json` together in one transaction. If `AI_BOARD_STATE` names a legacy JSON task file, that file is imported and the database is created alongside it as `board.sqlite`. Any other `AI_BOARD_STATE` filename is used directly as the SQLite database (including `.sqlite`, `.sqlite3`, and `.db`). Import failures stop startup and roll back; fix the reported legacy file and restart. Original JSON files are retained unchanged as backups and are never updated or re-imported after successful migration. Keep them private or remove them after verifying the upgrade; they can contain Todo prompts. Do not downgrade against these stale backups after using the new board.

Rerun `./scripts/install-mac-connector.sh` and `./scripts/install-mac-links.sh` after upgrading, then reload browser tabs. Old and new connector protocols cannot run together. The connector uses the board’s localhost port (default `4177`); for direct runs with a custom port, set `AI_BOARD_PORT` when running the connector installer as well. Legacy in-flight dispatches are not replayed; a Todo interrupted while sending becomes uncertain and must be checked in Codex before retrying. Browser preferences import once per board database from the first browser to load the updated board; future changes are saved on the server. Legacy browser storage is only read for migration.

Databases are created with mode `0600` and new state directories with `0700`. SQLite uses a busy timeout, full synchronous transactions, and rollback journaling. Docker Desktop testing demonstrated that macOS/Linux file locks do not safely exclude writers on the shared bind mount, even with rollback journaling. The localhost API boundary avoids cross-OS database access entirely. Do not open the server databases from macOS while the container is running, or put active databases on a network filesystem.

For a complete cold backup, stop both the board and connector, then copy the entire private `.board/` directory, including any journal files. Restore with both processes stopped. Never copy just an open database file while writes are in progress. Restart the board and connector after restoring.
