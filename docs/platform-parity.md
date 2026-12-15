# Native profile parity checklist

The board reads Codex data and opens the selected chat or project. Users submit prompts in Codex.

- Discover standard, business, overridden and custom homes. Persist names, enabled flags and optional absolute desktop profile and control socket paths.
- Validate thread UUIDs and project links. Open the selected profile and refuse ambiguous targets.
- Open Terminal with the task directory as a separate argument.
- Read saved project roots offline. Keep local browsing available when optional integrations are unavailable.
- Exercise packaged launch with synthetic profiles and no live chats.

Synthetic Rust tests cover profile path validation, exact process matching, Terminal arguments, link selection, and saved project fallback. These do not establish Apple Events authorization or compatibility with every desktop version.
