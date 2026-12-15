# Set up AI Task Board

Choose the Apple Silicon or Intel DMG for macOS 13 or later. Drag **AI Task Board** into Applications, eject the disk image and open the installed app. Use a trusted signed package for regular installation. For local development, see [release builds](release.md).

On first launch, **Start empty** creates private board state. The board reads initialized profiles on this Mac. Open Codex once to initialize a missing profile, then refresh. If a profile has moved, check the paths under **Board settings**. Local browsing works without a GitHub login.

Closing the window leaves sync running. Use the menu bar icon to show the board or quit it. Use **Open at Login** in the menu bar to start automatically. To opt in to alerts, select **Show macOS notifications when tasks stop running** in **Board settings** and save. Notifications omit conversation titles, paths and messages. If they are blocked, check System Settings → Notifications. The update menu stays disabled in unconfigured builds.

## Upgrading from the first native release

Quit the old app before starting this version. The first launch upgrades the active database to schema 3 and deletes the previous Todo outbox, including unsent drafts. Existing conversations and linked chat notes remain. The earlier app cannot open a schema 3 database. If you need to roll back, keep a private copy of the stopped data directory before upgrading. An older backup can still contain prompts.

## Import a stopped board

1. Wait for the old board to finish any pending work and quit it. For Compose, run `docker compose down` from the old checkout before updating it. For a direct Node process, stop it in its terminal.
2. If you installed the connector, unload it with `launchctl bootout gui/$(id -u)/local.ai-task-board.connector`. Move `~/Library/LaunchAgents/local.ai-task-board.connector.plist` outside LaunchAgents to keep it stopped after login. Leave Codex and its profile files alone.
3. Make a cold backup of the entire old `.board` directory or configured state directory. Keep the original. If journal files remain, close the previous owner cleanly before retrying. Never discard SQLite journals manually.
4. Select **Import folder** and choose the old `.board` directory. Press Command-Shift-period to reveal hidden folders. **Import file** selects a custom SQLite database or tasks JSON file. Use the authoritative database when a migration has already run.
5. Check profiles, notes, PR links and layout. Upgrading removes legacy Todos, including unsent drafts, from the active database. Imports skip them. Existing chat tasks remain intact. The app never replays connector queues. If a previous attempt was interrupted, check the selected Codex profile before starting a new conversation. Login items and the previous URL handler are unnecessary for the native app.

Invalid input leaves the original untouched. Fix the source or choose a valid backup and reopen. To restore a backup or repeat setup after starting empty, quit, move the entire [application data directory](configuration.md) to a safe backup location, then relaunch and choose the backup. Keep both copies until verification. Avoid running two boards against the same files.

## Open a chat

Select a linked task to open the conversation in its Codex profile. Allow Automation access for ChatGPT if macOS prompts you. For a custom profile, check that both the Codex home and desktop profile paths identify the intended account. Start new conversations and handle approvals directly in Codex.

## GitHub

Install GitHub CLI in the standard Homebrew location. Run `gh auth login` and `gh auth status` for the selected host. Confirm access to the repository if sync still fails. Last confirmed PR states remain visible while GitHub is unavailable.
