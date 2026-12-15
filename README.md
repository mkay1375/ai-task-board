# JAB — Just a Board

A native macOS board for Codex chats and GitHub pull requests. Track active work, keep notes, defer a task and review recent conversations from a single window.

![Board with synthetic example tasks](docs/images/task-board.png)

## Features

- 📋 **Task tracking** — Group chats by project and move tasks between Open, On Hold and Resolved. [See lane controls](docs/images/card-drag-light.png).
- 🖥️ **Multiple Codex instances** — Follow work across profiles and open each chat in the matching instance.
- ⚡ **Live updates** — See running tasks, completed turns, failures and requests for input. Opt in to private macOS alerts when tasks stop running.
- 🔗 **GitHub PRs** — Match pull requests automatically, review [suggested links](docs/images/pr-suggestions-dark.jpg) or link a PR manually.
- ✅ **Auto-resolution** — Resolve short completed tasks and closed or merged PRs after a configurable countdown. Cancel a countdown to keep the task open. Use the clock icon to override the board default for one task, then **Use Settings** in task details to restore it.
- 🔎 **Search and filters** — Narrow results by project, profile, date or attention. Switch between Board and List views.
- 💬 **Chat details** — Read transcripts, rename tasks and [add searchable notes](docs/images/compact-notes-editor-dark.jpg) without changing the underlying conversation.
- 💻 **Terminal access** — Open Terminal in a task’s working directory, including its worktree.
- 🏠 **Local storage** — Keep settings, notes and task state in a private SQLite database on your Mac.

## Getting started

1. **Check your Mac.** Open the **Apple menu** → **About This Mac**. JAB requires macOS 13 or later.
2. **Download the right disk image** from [GitHub Releases](https://github.com/mkay1375/jab/releases/latest). For an Apple **Chip** (M1, M2 or newer), choose the file ending in `_aarch64.dmg`. For an Intel **Processor**, choose `_x86_64.dmg`.
3. **Install JAB.** Open the DMG, drag **JAB** to **Applications**, then eject the disk image.
4. **Open JAB** from **Applications**. If macOS can’t verify the developer, follow [the Gatekeeper steps below](#if-gatekeeper-blocks-jab).
5. **Set up your board.** Choose **Start empty** for a new board. Moving from AI Task Board? [Back up and import your old board](docs/setup.md#import-a-stopped-board) using **Import folder**.
6. **Start a chat in Codex.** JAB picks it up automatically. You can browse chats offline without signing in to GitHub.

### If Gatekeeper blocks JAB

JAB 0.1.0 is ad hoc signed and lacks Apple Developer ID signing and notarization. Only proceed if you trust the download from this repository. **Stop if macOS says the app is damaged or will harm your Mac.**

1. Try opening **JAB** from **Applications**, then dismiss the verification alert.
2. Open **System Settings → Privacy & Security** and scroll to **Security**.
3. Click **Open Anyway** next to JAB. Authenticate if prompted, then click **Open** to confirm.

This creates an exception for JAB alone. If the button is missing, try opening JAB again. [Apple says the button is available for about an hour](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac).

## Guides

- [Setup, migration and recovery](docs/setup.md)
- [Using the board](docs/usage.md)
- [Configuration and private data](docs/configuration.md)
- [Development and tests](docs/development.md)
- [Building and signing packages](docs/release.md)
