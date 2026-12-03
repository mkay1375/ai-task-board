# AI Task Board

A local web board for Codex chats and GitHub pull requests. A chat appears in **Open** when the board discovers it. It moves to **Resolved** when GitHub reports that its linked PR was merged. A PR that closes without merging stays in **Open**. Completed answers that take less than two minutes get a 30-second progress bar before moving to **Resolved** automatically; use **Cancel** to keep one in **Open**.

## Quick start

Requires macOS, Git, Docker with Compose, the GitHub CLI (`gh`), Node.js 24 LTS, and the Xcode command line tools. Open Codex in ChatGPT at least once so its standard store exists at `~/.codex`. The connector uses ChatGPT's bundled Codex CLI when available, or `codex` on your PATH.

```sh
git clone https://github.com/mkay1375/ai-task-board.git
cd ai-task-board
gh auth login --hostname github.com
npm ci
./start-compose.sh --wait
./install-mac-connector.sh
./install-mac-links.sh
```

Open [the board](http://127.0.0.1:4177). Docker keeps it running in the background. Use `docker compose ps` to check the service and `docker compose down` to stop it. Restart any time by rerunning the start script.

For **Send to Codex**, complete the [shared desktop dispatch setup](#shared-desktop-dispatch) so the board and desktop app use the same App Server.

Compose enables only the standard Codex store (`~/.codex`) by default. It reads through the Mac connector, with a read-only mount and local SQLite snapshots as a fallback. The Codex home directory must already exist. Set `AI_BOARD_CODEX_HOME` to use another location; `AI_BOARD_CODEX_PERSONAL_HOME`, when set, takes precedence. In **Codex settings**, you can change the display name, pause syncing, or add additional instances using their absolute Codex home paths. Additional instances, including Business profiles, sync through the Mac connector without extra Docker mounts. An optional desktop profile folder enables targeted links for an added instance. An optional App Server control socket sends tasks through that running App Server. Settings and task state stay in the ignored `.board/` directory across container restarts. The GitHub CLI token is passed as a Compose secret. You can also set `AI_BOARD_GITHUB_TOKEN` to a token with read access to the repositories you want to track.

On the Mac running ChatGPT, install the profile-specific URL handler once using `./install-mac-links.sh` (requires the Xcode command line tools). **Open in Codex** sends the chat link directly from the board to the Mac connector, which opens it in the matching ChatGPT instance. Normal clicks need no browser window or tab. Modified clicks and opening the link from its context menu still use a separate launcher page, which closes after the handoff. The handler exits after dispatching the link. **Read chat** opens the Markdown transcript in a new browser tab.

**Open Terminal** on a task card, list row, or in task details opens macOS Terminal in that task’s saved working directory, including its worktree. The folder must still exist on the Mac. After updating, restart the board and rerun `./install-mac-connector.sh` once active dispatches have finished. No URL-handler update is needed for this action.

Run `./install-mac-connector.sh` once on the Codex Mac to enable Todo dispatch, project and skill discovery, and sync for additional Codex homes. The connector prefers the desktop app's bundled Codex CLI, with the CLI on PATH as a fallback; set `AI_BOARD_CODEX_BIN` during installation to override it. It reads a private queue in `.board/connector/` and does not expose a network listener. To stop it, run `launchctl bootout gui/$(id -u)/local.ai-task-board.connector`.

Use **Add task** to choose a project from the selected Codex instance, then **Save task** to keep a Todo or **Send to Codex** to save and dispatch it immediately. Choose a model to see its supported reasoning levels, or leave **Codex default** and **Model default** to use the instance’s settings. Model choices load from the selected instance. Saved Todos retain these choices for later dispatch. Leave the title blank to generate it with AI using that instance, or enter your own title. Type `$` in the prompt to see enabled skills for that project. Select a suggestion with the arrow keys and Enter, or click it to insert and attach it. Sending starts a new chat, which moves to Open when it syncs. The connector uses the selected profile’s Codex permissions. For interactive requests such as approvals, open the chat in Codex. Opening a task never interrupts its turn. Dispatch uses a shared App Server connection so the desktop and board can access the same running chat. Completed turns release the connector subscription automatically.

Click a project name in a board lane, the selected project heading, or task details to start a new Codex chat in that project's folder. Links use the same profile-specific launcher as task links. Projects shared by multiple instances show a separate link for each destination. Sidebar project buttons continue to filter the board. After updating this feature, rerun `./install-mac-links.sh`, restart the board, and restart the Mac connector once it has no active dispatch requests.

## Shared desktop dispatch

Sending requires the same App Server used by the target desktop instance. The connector automatically discovers `<Codex home>/app-server-control/app-server-control.sock` and connects to its `/rpc` WebSocket endpoint over the local Unix socket; custom instances can specify another control socket in settings. The CLI's `app-server proxy` only forwards bytes and does not convert JSON lines into WebSocket messages. If no shared socket is available, sending reports an error and keeps the task available for retry. It never silently starts work in a separate process.

For desktop versions that support `CODEX_APP_SERVER_USE_LOCAL_DAEMON`, close the target desktop instance after its running tasks finish, then start its daemon and launch the app with that environment variable. For the standard Codex profile:

```sh
CODEX_HOME="$HOME/.codex" \
  /Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex \
  app-server daemon start
open -na ChatGPT \
  --env "CODEX_HOME=$HOME/.codex" \
  --env CODEX_APP_SERVER_USE_LOCAL_DAEMON=1
```

The app and CLI must support compatible daemon versions. A socket belonging to another daemon does not establish a connection to a desktop app that still uses its own private server. Keep daemon startup and `CODEX_APP_SERVER_USE_LOCAL_DAEMON=1` in your profile's normal launcher so later launches also share the server. The board's installed desktop link handler starts the bundled daemon and enables this setting when it launches a closed profile. After changing connector code, rerun `./install-mac-connector.sh` once existing connector tasks have finished. Rerun `./install-mac-links.sh` after changing the desktop link handler.

## Start directly

Requires Node.js 22 or newer and the `codex` and `gh` commands on your PATH. Run `npm ci` and `npm start` and open [the board](http://127.0.0.1:4177). Keep the process running for background sync.

## How PRs are linked

The board checks for a GitHub PR attached to the chat, then looks for a unique PR URL in Codex’s latest final replies. Where the chat has a known GitHub repository, the reply URL must match that repository. The board can also match by a unique feature branch from Codex’s Git metadata. Use **Link PR** or **Change PR** to handle missing or ambiguous links. Your choice and the last confirmed state are saved under `.board/`.

**On Hold** holds open tasks you want to revisit and appears only when it has visible tasks. Choose **Move to On Hold** on a card or in its details, and **Move to Open** when ready to continue. This choice survives syncs and restarts, stops auto-resolution, and keeps deferred tasks visible across days.

**Today only** is on by default. It shows chats last updated today in your browser’s time zone, including chats in Resolved. Use **Load more** to fetch seven additional days of history and show older chats.

The first sync loads chats active today, using Tehran time by default. Set `TZ` to change the server time zone. **Load more** expands the synced range by seven days, up to 365 days. Saved chat metadata and manual completion states remain available when older chats are loaded again. The Mac connector reads lifecycle events from the current chat history file to detect resumed turns when the history database still contains an earlier interrupted turn.

Local chat and status changes use native file notifications and are pushed to open boards immediately, aiming for about 200 ms after Codex writes the change locally. Direct runs read the live local store; Compose receives change notifications through the Mac connector. GitHub checks run separately and never hold up local status updates. Local stores are also checked every second as a recovery fallback, and browsers poll every three seconds if their event stream disconnects (every 30 seconds while connected). Missed native notifications can therefore take longer than the 200 ms target. After updating, restart the board and rerun `./install-mac-connector.sh` to restart an installed connector with the new watchers.

The sidebar starts collapsed on desktop; use the menu button to expand it. Its state and your System, Light, or Dark appearance choice are saved in this browser. Project labels use readable names such as **AI Task Board**, while project folders and repository identifiers keep their original values. Search and filter tasks by project, instance, date, and attention, or switch between Board and List. Open a card for its prompt or latest saved request, chat transcript, PR link, and task actions. The full transcript remains available in a separate tab.

Each lane groups chats by project and sorts projects alphabetically. Within each project, cards are ordered by latest status change, newest first, within each status group. Use the sort selector to switch to creation date (newest first); your browser remembers the choice across reloads. Status-change times persist across restarts; chats without a recorded change fall back to creation time. Routine syncs, messages with unchanged status, and renames do not affect this order. Hover over a status icon to see its meaning. Use **Mark resolved** to finish a chat manually and **Move to Open** to reopen any completed chat, including one with a merged PR. New chat activity also moves completed chats back to Open automatically; they stay there until marked resolved again.

Open a task’s details and choose **Rename task** to change its title. Saved and uncertain Todos use the new title when sent to Codex. Imported chats keep a board-specific name across syncs and restarts; their Codex chat names are unchanged. Todos being sent can be renamed once they appear as chats.

Short-task timing uses the latest turn’s recorded start and final answer, including resumed chats. The countdown appears on cards, in List, and in task details. Its deadline and cancellation are saved on the server, so refreshing or closing the board does not reset them. Cancel applies to that answer; a later short answer can qualify again. New activity stops a pending countdown and reopens an automatically resolved task. Manual resolution and reopening stop the countdown too. **Undo** brings an automatically resolved task back to Open.

Tasks taking exactly two minutes or longer, unfinished/failed/interrupted turns, and tasks without reliable timing stay in Open. Older completed tasks discovered during a sync are left alone. Local updates normally apply automatic resolution within one second after the countdown; unavailable or paused Codex sources wait until lifecycle state can be checked again. After updating, restart the board and rerun `./install-mac-connector.sh` if you use the Mac connector, so it supplies turn timing.

## Settings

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

The server listens on localhost. It reads stored Codex chat data and makes authenticated, read-only GitHub requests. By default, `.board/` stores Todo prompts, selected skill paths, settings, PR associations, and task status. Sending a task starts a Codex chat using the selected profile's permissions. Run one instance for each state file.

Run the automated workflow check with `npm test`.

## License

This project is available under the [MIT License](LICENSE).
