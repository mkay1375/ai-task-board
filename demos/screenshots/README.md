# Synthetic application screenshots

Every image in this directory uses fictitious tasks, projects, conversations, instances, and paths. The preview never reads a Codex store, live board state, credentials, or personal configuration.

To prepare a safe preview:

```sh
npm ci
node scripts/screenshot-preview.mjs
```

Open `http://127.0.0.1:4189` in an isolated browser profile. Use `?scenario=hold`, `?scenario=countdown`, or `?scenario=resolved` for those states. The fixture serves the application UI and mock read-only API responses; integrations and changes are disabled.

Use the appearance selector for light or dark mode and a 390-pixel viewport for mobile. Review each capture visually, check extracted text and metadata, and keep only synthetic examples here. Do not capture the live board for repository documentation.

- [Dark board](board-dark.png), [light board](board-light.png), and [mobile board](board-mobile.png)
- [Task details](task-detail-light.png), [fictional conversation](task-chat-dark.png), and [renaming](rename-task-dark.png)
- [On Hold](on-hold-dark.png)
- Countdown in [dark](countdown-dark.png), [light](countdown-light.png), and [mobile](countdown-mobile.png) layouts
- [Countdown details](countdown-detail-dark.png) and [resolved state](resolved-dark.png)
