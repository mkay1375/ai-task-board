# Setup

Run these commands from the repository root. See the [README](../README.md) for a short introduction.

## Docker Compose

Requires macOS, Git, Docker with Compose, the GitHub CLI (`gh`), Node.js 24 LTS, and the Xcode command line tools. Open Codex in ChatGPT at least once so its standard store exists at `~/.codex`. The connector uses ChatGPT's bundled Codex CLI when available, or `codex` on your PATH.

```sh
git clone https://github.com/mkay1375/ai-task-board.git
cd ai-task-board
gh auth login --hostname github.com
npm ci
./scripts/start-compose.sh --wait
./scripts/install-mac-connector.sh
./scripts/install-mac-links.sh
```

Open [the board](http://127.0.0.1:4177). Docker keeps it running in the background. Use `docker compose ps` to check the service and `docker compose down` to stop it. Restart any time by rerunning the start script.

Compose enables only the standard Codex store (`~/.codex`) by default. It reads through the Mac connector, with a read-only mount and local SQLite snapshots as a fallback. The Codex home directory must already exist. Set `AI_BOARD_CODEX_HOME` to use another location; `AI_BOARD_CODEX_PERSONAL_HOME`, when set, takes precedence. In **Codex settings**, you can change the display name, pause syncing, or add additional instances using their absolute Codex home paths. Additional instances, including Business profiles, sync through the Mac connector without extra Docker mounts. An optional desktop profile folder enables targeted links for an added instance. An optional App Server control socket sends tasks through that running App Server. Settings and task state stay in the ignored `.board/` directory across container restarts. The GitHub CLI token is passed as a Compose secret. You can also set `AI_BOARD_GITHUB_TOKEN` to a token with read access to the repositories you want to track.

## Mac connector and desktop links

Run `./scripts/install-mac-connector.sh` once on the Codex Mac to enable Todo dispatch, project and skill discovery, and sync for additional Codex homes. The connector prefers the desktop app's bundled Codex CLI, with the CLI on PATH as a fallback; set `AI_BOARD_CODEX_BIN` during installation to override it. It reads a private queue in `.board/connector/` and does not expose a network listener. To stop it, run `launchctl bootout gui/$(id -u)/local.ai-task-board.connector`.

On the Mac running ChatGPT, install the profile-specific URL handler once using `./scripts/install-mac-links.sh` (requires the Xcode command line tools). **Open in Codex** sends the chat link directly from the board to the Mac connector, which opens it in the matching ChatGPT instance. Normal clicks need no browser window or tab. Modified clicks and opening the link from its context menu still use a separate launcher page, which closes after the handoff. The handler exits after dispatching the link. **Read chat** opens the Markdown transcript in a new browser tab.

For **Send to Codex**, complete the [shared desktop dispatch setup](#shared-desktop-dispatch) so the board and desktop app use the same App Server.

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

The app and CLI must support compatible daemon versions. A socket belonging to another daemon does not establish a connection to a desktop app that still uses its own private server. Keep daemon startup and `CODEX_APP_SERVER_USE_LOCAL_DAEMON=1` in your profile's normal launcher so later launches also share the server. The board's installed desktop link handler starts the bundled daemon and enables this setting when it launches a closed profile. After changing connector code, rerun `./scripts/install-mac-connector.sh` once existing connector tasks have finished. Rerun `./scripts/install-mac-links.sh` after changing the desktop link handler.

## Run directly

Use Node.js 24 LTS with the `codex` and `gh` commands available. Run `npm ci`, `npm run build`, and `npm start`, then open [the board](http://127.0.0.1:4177). Keep the process running for background sync. The Mac connector is still required for desktop actions and dispatch.

## Updating an existing installation

After moving from the old root-level layout, rerun `./scripts/install-mac-connector.sh` once connector-dispatched turns have finished. The installed service must point to `src/connector/host.mjs`. Rebuild the board with `./scripts/start-compose.sh --wait`. Task state and instance settings remain in `.board/`. Direct Node installations must run `npm ci` and `npm run build` after pulling frontend changes, then restart the board. The React migration does not require reinstalling the connector or desktop link handler.

Rerun `./scripts/install-mac-links.sh` when the desktop URL handler changes. Stop the connector with `launchctl bootout gui/$(id -u)/local.ai-task-board.connector`; stop the board with `docker compose down`.

## SQLite persistence upgrade

For the JSON-to-SQLite upgrade, stop both the board and connector before updating, restart the board to migrate state, rerun both Mac installers, and reload browser tabs. Check any Todo marked uncertain in Codex before retrying. See [storage and migration details](configuration.md#sqlite-storage-and-upgrading) for backups and custom state paths.
