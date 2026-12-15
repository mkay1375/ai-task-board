# Set up JAB

Choose x64 or ARM64 for your processor. The [Desktop workflow](release.md) produces unsigned test artifacts. Quit JAB before upgrading and leave the local data directory in place.

- On Windows 11 install WebView2 and run the matching per-user setup executable. Keep the included WSL helper next to the app.
- On Ubuntu 22.04 or newer install the DEB with apt or make the AppImage executable and launch it with FUSE 2 installed. Use the RPM on a compatible Fedora system. Linux requires GTK 3 and WebKitGTK 4.1.
- Windows and Linux start empty by default. To import an older board on first launch, set `JAB_IMPORT_PATH` to an absolute local folder or file after steps 1 and 2 below. Unset it after import. Use **Board settings → Codex instances** to add or disable profiles. Initialize each with Codex first.

## macOS

Choose the Apple Silicon or Intel DMG for macOS 13 or later. Drag **JAB** into Applications, eject the disk image and open the installed app. Use a trusted signed package for regular installation. For local development, see [release builds](release.md).

On first launch, **Start empty** creates private board state. The board reads initialized profiles on this Mac. Open Codex once to initialize a missing profile, then refresh. If a profile has moved, check the paths under **Board settings**. Local browsing works without a GitHub login.

Closing the window leaves sync running. Use the menu bar icon to show the board or quit it. Use **Open at Login** in the menu bar to start automatically. To opt in to alerts, select **Show desktop notifications when tasks stop running** in **Board settings** and save. Notifications omit conversation titles, paths and messages. If they are blocked, check System Settings → Notifications. The update menu stays disabled in unconfigured builds.

## Import a stopped board

1. Wait for the old board to finish any pending work and quit it. For Compose, run `docker compose down` from the old checkout before updating it. For a direct Node process, stop it in its terminal.
2. Make a cold backup of the entire old `.board` directory or configured state directory. Keep the original. If journal files remain, close the previous owner cleanly before retrying. Never discard SQLite journals manually.
3. Select **Import folder** and choose the old `.board` directory. Press Command-Shift-period to reveal hidden folders. **Import file** selects a custom SQLite database or tasks JSON file. Use the authoritative database when a migration has already run.
4. Check profiles, notes, PR links and layout. Upgrading removes legacy Todos, including unsent drafts, from the active database. Imports skip them. Existing chat tasks remain intact. The app never replays connector queues. If a previous attempt was interrupted, check the selected Codex profile before starting a new conversation. Login items and the previous URL handler are unnecessary for the native app.

Invalid input leaves the original untouched. Fix the source or choose a valid backup and reopen. To restore a backup or repeat setup after starting empty, quit, move the entire [application data directory](configuration.md) to a safe backup location, then relaunch and choose the backup. Keep both copies until verification. Avoid running two boards against the same files.

## Open a chat

Select a linked task to open the conversation in its Codex profile. Allow Automation access for ChatGPT if macOS prompts you. For a custom profile, check that both the Codex home and desktop profile paths identify the intended account. Start new conversations and handle approvals directly in Codex.

## GitHub

Install GitHub CLI in the standard Homebrew location. Run `gh auth login` and `gh auth status` for the selected host. Confirm access to the repository if sync still fails. Last confirmed PR states remain visible while GitHub is unavailable.
