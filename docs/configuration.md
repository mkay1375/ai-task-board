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
| `AI_BOARD_STATE` | `.board/tasks.json` in the project |

`TZ` controls the server time zone and defaults to `Asia/Tehran`. The browser’s Today only filter uses the browser time zone.

## Local data and permissions

The server listens on localhost. It reads stored Codex chat data and makes authenticated, read-only GitHub requests. By default, `.board/` stores Todo prompts, selected skill paths, settings, PR associations, and task status. Sending a task starts a Codex chat using the selected profile's permissions. Run one instance for each state file.

The Mac connector uses the selected Codex profile’s permissions. Open approval requests and questions in Codex. Keep `.board/`, credentials, local Compose overrides, and personal screenshots out of Git.

## Local-only profiles

The tracked Compose configuration mounts only `~/.codex`. Additional profiles can sync through the Mac connector from Codex settings. For a local read-only mount, use an untracked `compose.override.yaml` and exclude it with `.git/info/exclude`. Keep machine-specific paths out of the tracked Compose file.
