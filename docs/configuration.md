# Configuration and storage

The application identifier is `com.mkay1375.aitaskboard`. State lives in `~/Library/Application Support/com.mkay1375.aitaskboard/board.sqlite`. Replacing the app bundle leaves the board intact. The directory uses mode 0700, the database 0600 and a separate lock enforces one writer. Protect backups as carefully as chats. Prompts, notes and paths can be sensitive. GitHub credentials remain with GitHub CLI.

## Profiles

The app discovers `~/.codex` and `~/.chatgpt-business/codex`. Name or disable built-ins and add custom instances in Board settings. Enter absolute paths for the Codex home, optional desktop profile and control socket. A desktop profile is required for custom targeted launch. A configured socket supports read-only history lookup. The board falls back to local data when the socket is unavailable. No shared daemon is required.

For launches from a shell, these optional variables apply to the app process.

| Variable | Effect |
| --- | --- |
| AI_BOARD_CODEX_HOME or CODEX_HOME | Use a single local Codex home |
| AI_BOARD_CODEX_SOCKET | Select a Unix App Server control socket |
| AI_BOARD_GITHUB_HOSTS | Add comma-separated GitHub Enterprise hostnames |
| AI_BOARD_DATA_DIR | Override the private board directory for isolated testing. Use a dedicated directory as the app restricts its permissions. |

## Storage version 2

[First-run import](setup.md#import-a-stopped-board) accepts v1 SQLite or legacy tasks, todos, instances, settings and column-layout JSON. A custom tasks filename is supported. SQLite migration markers take precedence, including for previously deleted rows. The app copies known tables into a private staging file, validates integrity and foreign keys, then promotes the completed transaction. It preserves positions, JSON payloads and both browser preference tables. Browser-only values that never reached SQLite cannot be recovered from a different browser's storage. In-place schema upgrades retain a `backup-*.sqlite` file. Newer schemas are rejected.

New task IDs are local UUIDs. Existing IDs and profile-thread links remain usable. A task can have no session or several through `task_sessions`. Each environment, harness, profile and native session ID combination identifies one task. Existing threads map to local Codex. Imported drafts retain their prompts and ordering in SQLite. Legacy records interrupted during submission are marked uncertain. These records are kept for recovery and never submitted by the app. Connector files, host caches and pending jobs are excluded.

The board opens Codex databases read-only. The app owns its own database. Never copy an open SQLite database or share it with a previous board process.
