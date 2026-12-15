# Set up AI Task Board

Choose the Apple Silicon or Intel DMG for macOS 13 or later. Drag **AI Task Board** into Applications, eject the disk image and open the installed app. Use a trusted signed package for regular installation. For local development, see [release builds](release.md).

On first launch, **Start empty** creates private board state. The board reads initialized profiles on this Mac. Open Codex once to initialize a missing profile, then refresh. If a profile has moved, check the paths under **Board settings**. A GitHub login and running App Server are optional for local browsing.

Closing the window leaves sync running. Use the menu bar icon to show the board or quit it. **Open at Login** and **Private Notifications** are opt-in. Notifications omit conversation titles, paths and messages. If they are blocked, check System Settings → Notifications. The update menu stays disabled in unconfigured builds.

## Import a stopped board

1. Finish any dispatches and quit the old board. For Compose, run `docker compose down` from the old checkout before updating it. For a direct Node process, stop it in its terminal.
2. If you installed the connector, unload it with `launchctl bootout gui/$(id -u)/local.ai-task-board.connector`. Move `~/Library/LaunchAgents/local.ai-task-board.connector.plist` outside LaunchAgents to keep it stopped after login. Leave Codex and its profile files alone.
3. Make a cold backup of the entire old `.board` directory or configured state directory. Keep the original. If journal files remain, close the previous owner cleanly before retrying. Never discard SQLite journals manually.
4. Select **Import folder** and choose the old `.board` directory. Press Command-Shift-period to reveal hidden folders. **Import file** selects a custom SQLite database or tasks JSON file. Use the authoritative database when a migration has already run.
5. Check profiles, Todo order, notes, PR links and layout. Check Codex for any **Dispatch unconfirmed** item before sending again. The app never replays old connector queues. Login items and the previous URL handler are unnecessary for the native app.

Invalid input leaves the original untouched. Fix the source or choose a valid backup and reopen. To restore a backup or repeat setup after starting empty, quit, move the entire [application data directory](configuration.md) to a safe backup location, then relaunch and choose the backup. Keep both copies until verification. Avoid running two boards against the same files.

## Shared desktop dispatch

Open a chat through the board to target the selected profile. Allow Automation access for ChatGPT when prompted. Sending requires a running matching ChatGPT instance configured for the shared daemon. For an already running instance using a private server, finish pending work and quit that instance before restarting it. For the personal profile use

```sh
CODEX_HOME="$HOME/.codex" \
  /Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex \
  app-server daemon start
open -na ChatGPT \
  --env "CODEX_HOME=$HOME/.codex" \
  --env CODEX_APP_SERVER_USE_LOCAL_DAEMON=1
```

For other profiles, use the matching Codex home and desktop user-data directory. The board checks the running process and selected socket before sending. A socket alone cannot prove ownership. See [profile requirements](platform-parity.md).

## GitHub

Install GitHub CLI in the standard Homebrew location. Run `gh auth login` and `gh auth status` for the selected host. Confirm access to the repository if sync still fails. Last confirmed PR states remain visible while GitHub is unavailable.
