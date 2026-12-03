# AI Task Board

A local board for Codex chats and GitHub pull requests. Track ongoing work, defer tasks in On Hold, and resolve completed work. Open a chat in Codex or its project folder in Terminal.

![AI Task Board showing synthetic example tasks in Open, On Hold, and Resolved lanes](docs/images/task-board.png)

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
