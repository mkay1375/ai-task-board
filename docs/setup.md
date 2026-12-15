# Set up JAB

1. **Check your Mac.** Open the **Apple menu** → **About This Mac**. JAB requires macOS 13 or later.
2. **Download the right disk image** from [GitHub Releases](https://github.com/mkay1375/jab/releases/latest). For an Apple **Chip** (M1, M2 or newer), choose the file ending in `_aarch64.dmg`. For an Intel **Processor**, choose `_x86_64.dmg`.
3. **Install JAB.** Open the DMG, drag **JAB** to **Applications**, then eject the disk image.
4. **Open JAB** from **Applications**. If macOS can’t verify the developer, follow [the Gatekeeper steps below](#if-gatekeeper-blocks-jab).
5. **Set up your board.** Choose **Start empty** for a new board. Moving from AI Task Board? [Back up and import your old board](#import-a-stopped-board) using **Import folder**.
6. **Start a chat in Codex.** JAB picks it up automatically. You can browse chats offline without signing in to GitHub.

### If Gatekeeper blocks JAB

JAB 0.1.0 is ad hoc signed and lacks Apple Developer ID signing and notarization. Only proceed if you trust the download from this repository. **Stop if macOS says the app is damaged or will harm your Mac.**

1. Try opening **JAB** from **Applications**, then dismiss the verification alert.
2. Open **System Settings → Privacy & Security** and scroll to **Security**.
3. Click **Open Anyway** next to JAB. Authenticate if prompted, then click **Open** to confirm.

This creates an exception for JAB alone. If the button is missing, try opening JAB again. [Apple says the button is available for about an hour](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac).

## Using JAB

If chats are missing, open Codex once and refresh JAB. Check profile paths in **Board settings** if you moved a profile.

Closing the window leaves sync running. Use the menu bar icon to show the board or quit it. Use **Open at Login** in the menu bar to start automatically. To opt in to alerts, select **Show macOS notifications when tasks stop running** in **Board settings** and save. Notifications omit conversation titles, paths and messages. If they are blocked, check System Settings → Notifications. The update menu stays disabled in unconfigured builds.

## Import a stopped board

For **AI Task Board.app**, quit the app and back up `~/Library/Application Support/com.mkay1375.aitaskboard`. On JAB’s first launch, click **Import folder**, press **Command-Shift-G**, paste that path and press **Return**. Select the folder and check your chats and notes.

For a **Docker or Node installation**, follow these steps.

1. Wait for the old board to finish any pending work and quit it. For Compose, run `docker compose down` from the old checkout before updating it. For a direct Node process, stop it in its terminal.
2. Make a cold backup of the entire old `.board` directory or configured state directory. Keep the original. If journal files remain, close the previous owner cleanly before retrying. Never discard SQLite journals manually.
3. Select **Import folder** and choose the old `.board` directory. Press Command-Shift-period to reveal hidden folders. **Import file** selects a custom SQLite database or tasks JSON file. Use the authoritative database when a migration has already run.
4. Check profiles, notes, PR links and layout. Upgrading removes legacy Todos, including unsent drafts, from the active database. Imports skip them. Existing chat tasks remain intact. The app never replays connector queues. If a previous attempt was interrupted, check the selected Codex profile before starting a new conversation. Login items and the previous URL handler are unnecessary for the native app.

Invalid input leaves the original untouched. Fix the source or choose a valid backup and reopen. To restore a backup or repeat setup after starting empty, quit, move the entire [application data directory](configuration.md) to a safe backup location, then relaunch and choose the backup. Keep both copies until verification. Avoid running two boards against the same files.

## Open a chat

Select a linked task to open the conversation in its Codex profile. Allow Automation access for ChatGPT if macOS prompts you. For a custom profile, check that both the Codex home and desktop profile paths identify the intended account. Start new conversations and handle approvals directly in Codex.

## GitHub

Install GitHub CLI in the standard Homebrew location. Run `gh auth login` and `gh auth status` for the selected host. Confirm access to the repository if sync still fails. Last confirmed PR states remain visible while GitHub is unavailable.
