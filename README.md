# AI Task Board

A local board for Codex chats and GitHub pull requests. Track ongoing work, defer tasks in On Hold, and resolve completed work. Open a chat in Codex or its project folder in Terminal.

![AI Task Board showing synthetic example tasks in Open, On Hold, and Resolved lanes](docs/images/task-board.png)

## Features

- 📋 **Task tracking** — View Codex chats by project in Open, On Hold, and Resolved lanes.
- ↔️ **Drag and drop** — Press and hold the body of a card to pick it up, then drag the card between lanes, including collapsed lanes. The card follows your pointer freely, with a soft tint on the target lane and no reserved destination space. Buttons and links keep their normal click behavior and never start a drag. On a keyboard, press Enter or Space to pick up, arrow keys to choose a lane, and Enter or Space to drop; Escape cancels. Undo restores the previous lane. Cards keep their automatic sort order.
- 🖥️ **Multiple Codex instances** — Track chats across instances and open each chat in its matching Codex instance directly from the board.
- ⚡ **Live updates** — See running tasks, completed turns, failures, and requests for input as they change.
- 🔗 **GitHub PRs** — Automatically match pull requests to chats or link them manually.
- ✅ **Auto-resolution** — Resolve closed or merged PRs and short completed tasks after a configurable, cancellable countdown. Each task’s Clock check icon follows the Settings default; click it for an On or Off override. Restore the default with **Use Settings** in task details. Board settings also controls whether closed or merged PRs qualify.
- 🔎 **Search and filters** — Filter by project, instance, date, or attention; switch between Board and List views.
- 💬 **Chat details** — Read prompts and transcripts, rename tasks, and open chats in Codex.
- 💻 **Terminal access** — Open Terminal in a task’s working directory, including its worktree.
- 🏠 **Local storage** — Run on localhost and keep board settings and task state on your machine.

## Quick start

Requires macOS, ChatGPT with Codex, Docker Compose, Git, the GitHub CLI (`gh`), Node.js 24 LTS, and Xcode command line tools. Open Codex once to initialize `~/.codex`.

```sh
git clone https://github.com/mkay1375/ai-task-board.git
cd ai-task-board
gh auth login --hostname github.com
npm ci
./scripts/start-compose.sh --wait
./scripts/install-mac-connector.sh
./scripts/install-mac-links.sh
```

Open [the board](http://127.0.0.1:4177). Docker uses only `~/.codex` by default; local state stays in the ignored `.board/` directory. Sending tasks requires the [shared desktop dispatch setup](docs/setup.md#shared-desktop-dispatch).

## Documentation

- [Setup and updates](docs/setup.md)
- [User guide](docs/usage.md)
- [Configuration and local data](docs/configuration.md)
- [Development and repository layout](docs/development.md)

## License

[MIT](LICENSE).
