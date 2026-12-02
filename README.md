# AI Task Board

A local web board for Codex chats and GitHub pull requests. A chat appears in **Doing** when the board discovers it. It moves to **Done** when GitHub reports that its linked PR was merged. A PR that closes without merging stays in **Doing**.

## Start with Docker Compose

Install Docker with Compose and sign in to GitHub with `gh auth login --hostname github.com`. From this folder, run:

```sh
./start-compose.sh --wait
```

Open [the board](http://127.0.0.1:4177). Docker keeps it running in the background. Use `docker compose ps` to check the service and `docker compose down` to stop it. Restart any time by rerunning the start script.

The script locates the local Codex store, or you can set `AI_BOARD_CODEX_HOME` to its path. It passes the GitHub CLI token to the container as a Compose secret. You can also supply `AI_BOARD_GITHUB_TOKEN` to the script using a token with read access to the repositories you want to track. Compose mode uses github.com and publishes the port on localhost. The container reads the Codex SQLite store from a read-only mount and uses local snapshots. It reports the last recorded turn status. Board state stays in the ignored `.board/` directory across container restarts.

## Start directly

Requires Node.js 22 or newer and the `codex` and `gh` commands on your PATH. Run `npm start` and open [the board](http://127.0.0.1:4177). Keep the process running for background sync. The project requires no npm dependency installation.

## How PRs are linked

The board checks for a GitHub PR attached to the chat, then looks for a unique PR URL in Codex’s latest final replies. Where the chat has a known GitHub repository, the reply URL must match that repository. The board can also match by a unique feature branch from Codex’s Git metadata. Use **Link PR** or **Change PR** to handle missing or ambiguous links. Your choice and the last confirmed state are saved under `.board/`.

The first sync imports non-archived local Codex chats updated in the last 14 days. The board keeps chats it has already imported and continues checking their linked PRs. Runtime activity such as approval waits depends on access to the App Server that owns the turn. A separate local App Server can read the stored turn history and generally shows the last recorded turn status.

## Settings

| Environment variable | Default |
| --- | --- |
| `AI_BOARD_PORT` | `4177` for direct runs. Compose publishes localhost port `4177`. |
| `AI_BOARD_POLL_SECONDS` | `60` |
| `AI_BOARD_HISTORY_DAYS` | `14` |
| `AI_BOARD_CODEX_HOME` | Existing `CODEX_HOME`, then the detected desktop store or `~/.codex` |
| `AI_BOARD_CODEX_SOCKET` | Optional path to an existing Codex App Server control socket |
| `AI_BOARD_GITHUB_HOSTS` | Optional comma-separated hosts for GitHub Enterprise in direct runs |
| `AI_BOARD_STATE` | `.board/tasks.json` in the project |

The server listens on localhost. It reads stored Codex chat data and makes authenticated, read-only GitHub requests. It only writes task associations and metadata to its local board state. Run one instance for each state file.

Run the automated workflow check with `npm test`.
