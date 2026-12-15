# AI Task Board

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

Use the DMG for your Mac's processor on macOS 13 or later. Drag AI Task Board to Applications. Start empty or import a stopped installation. Local browsing uses an initialized Codex profile and works offline. Start conversations in Codex. The board discovers them automatically. GitHub is optional. Enable private macOS alerts in **Board settings**.

This branch includes build instructions for unsigned development packages. Production signing and distribution require a protected release job.

- [Setup, migration and recovery](docs/setup.md)
- [Using the board](docs/usage.md)
- [Configuration and private data](docs/configuration.md)
- [Development and tests](docs/development.md)
- [Building and signing packages](docs/release.md)
