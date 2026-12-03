# AI Task Board

A local web board for Codex chats and GitHub pull requests. A chat appears in **Open** when the board discovers it. It moves to **Resolved** when GitHub reports that its linked PR was merged. A PR that closes without merging stays in **Open**.

## Start with Docker Compose

Install Docker with Compose and sign in to GitHub with `gh auth login --hostname github.com`. From this folder, run:

```sh
./start-compose.sh --wait
```

Open [the board](http://127.0.0.1:4177). Docker keeps it running in the background. Use `docker compose ps` to check the service and `docker compose down` to stop it. Restart any time by rerunning the start script.

Compose reads the Business (`~/.chatgpt-business/codex`) and Personal (`~/.codex`) stores through the Mac connector, with read-only mounts and local SQLite snapshots as a fallback. Both are enabled by default. In **Codex settings**, you can change their display names, pause syncing, or add additional instances using their absolute Codex home paths. An optional desktop profile folder enables targeted links for an added instance. An optional App Server control socket sends tasks through that running App Server. Settings and task state stay in the ignored `.board/` directory across container restarts. The GitHub CLI token is passed as a Compose secret. You can also set `AI_BOARD_GITHUB_TOKEN` to a token with read access to the repositories you want to track.

On the Mac running ChatGPT, install the profile-specific URL handler once using `./install-mac-links.sh` (requires the Xcode command line tools). **Open in Codex** opens a separate launcher tab that sends the chat link to the matching ChatGPT instance and closes after the handoff. The handler exits after dispatching the link. **Read chat** opens the Markdown transcript in a new browser tab.

Run `./install-mac-connector.sh` once on the Codex Mac to enable Todo dispatch, project and skill discovery, and sync for additional Codex homes. The connector uses the installed Codex CLI and reads a private queue in `.board/connector/`. It does not expose a network listener. To stop it, run `launchctl bootout gui/$(id -u)/local.ai-task-board.connector`.

Use **Add task** to save a Todo for a project from the selected Codex instance. Leave the title blank to generate it with AI using that instance, or enter your own title. Type `$` in the prompt to see enabled skills for that project. Select a suggestion with the arrow keys and Enter, or click it to insert and attach it. **Send to Codex** starts a new chat, which moves to Open when it syncs. The connector uses the selected profile’s Codex permissions. For interactive requests such as approvals, open the chat in Codex. Opening a task that is still running through the connector interrupts its turn and releases the chat for the desktop app. Completed turns release their connection automatically.

## Start directly

Requires Node.js 22 or newer and the `codex` and `gh` commands on your PATH. Run `npm ci` and `npm start` and open [the board](http://127.0.0.1:4177). Keep the process running for background sync.

## How PRs are linked

The board checks for a GitHub PR attached to the chat, then looks for a unique PR URL in Codex’s latest final replies. Where the chat has a known GitHub repository, the reply URL must match that repository. The board can also match by a unique feature branch from Codex’s Git metadata. Use **Link PR** or **Change PR** to handle missing or ambiguous links. Your choice and the last confirmed state are saved under `.board/`.

**Today only** is on by default. It shows chats last updated today in your browser’s time zone, including chats in Resolved. Use **Load more** to fetch seven additional days of history and show older chats.

The first sync loads chats active today, using Tehran time by default. Set `TZ` to change the server time zone. **Load more** expands the synced range by seven days, up to 365 days. Saved chat metadata and manual completion states remain available when older chats are loaded again. The Mac connector reads lifecycle events from the current chat history file to detect resumed turns when the history database still contains an earlier interrupted turn.

Local chat and status changes use native file notifications and are pushed to open boards immediately, aiming for about 200 ms after Codex writes the change locally. Direct runs read the live local store; Compose receives change notifications through the Mac connector. GitHub checks run separately and never hold up local status updates. Local stores are also checked every second as a recovery fallback, and browsers poll every three seconds if their event stream disconnects (every 30 seconds while connected). Missed native notifications can therefore take longer than the 200 ms target. After updating, restart the board and rerun `./install-mac-connector.sh` to restart an installed connector with the new watchers.

The sidebar starts collapsed on desktop; use the menu button to expand it. Its state and your System, Light, or Dark appearance choice are saved in this browser. Project labels use readable names such as **AI Task Board**, while project folders and repository identifiers keep their original values. Search and filter tasks by project, instance, date, and attention, or switch between Board and List. Open a card for its prompt or latest saved request, chat transcript, PR link, and task actions. The full transcript remains available in a separate tab.

Each lane groups chats by project and sorts projects alphabetically. Within each project, cards are ordered by chat creation time, newest first. Hover over a status icon to see its meaning. Use **Mark resolved** to finish a chat manually and **Move to Open** to reopen any completed chat, including one with a merged PR. New chat activity also moves completed chats back to Open automatically; they stay there until marked resolved again.

## Settings

| Environment variable | Default |
| --- | --- |
| `AI_BOARD_PORT` | `4177` for direct runs. Compose publishes localhost port `4177`. |
| `AI_BOARD_POLL_SECONDS` | `60` between background GitHub checks; local sync uses notifications and a separate one-second fallback. |
| `AI_BOARD_HISTORY_DAYS` | `14` |
| `AI_BOARD_CODEX_HOME` | Business store path for Compose. Selects a single local store in direct mode. |
| `AI_BOARD_CODEX_PERSONAL_HOME` | Personal store path for Compose, defaults to `~/.codex`. |
| `AI_BOARD_CODEX_SOCKET` | Optional path to an existing Codex App Server control socket |
| `AI_BOARD_GITHUB_HOSTS` | Optional comma-separated hosts for GitHub Enterprise in direct runs |
| `AI_BOARD_STATE` | `.board/tasks.json` in the project |

The server listens on localhost. It reads stored Codex chat data and makes authenticated, read-only GitHub requests. It only writes task associations and metadata to its local board state. Run one instance for each state file.

Run the automated workflow check with `npm test`.
