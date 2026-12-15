# Native profile parity checklist

Contracts captured from instances.mjs, desktop-link.mjs, deep-link.swift, codex.mjs, host.mjs and todos.mjs before porting.

- [x] Discover standard, business, overridden and custom homes. Persist names, enabled flags and optional absolute desktop profile and control socket paths.
- [x] Validate canonical thread UUID and project links. Target the matching running desktop PID or start its daemon and launch with the selected home and desktop profile. Open Terminal with a directory argument.
- [x] Read saved project roots offline. Support paged project/model lists, enabled skill selection and ephemeral read-only title generation.
- [x] Verify shared desktop configuration independently of Unix socket presence. Never start a private server for a send.
- [x] Initialize /rpc over WebSocket, reject interactive requests, set thread title, submit selected model, effort and skills with client task ID. Preserve uncertainty on lost acknowledgements and release subscriptions after completion, including early completion.
- [ ] Exercise packaged launch and dispatch with synthetic profiles. No live account data during tests.


## Native dispatch requirements

Enable the local daemon in the ChatGPT launcher with `CODEX_APP_SERVER_USE_LOCAL_DAEMON=1` and set `CODEX_HOME` to the selected absolute home. When specified, `--user-data-dir` and `CODEX_ELECTRON_USER_DATA_PATH` must identify the same profile. For sends, the selected socket must resolve to the daemon socket at `app-server-control/app-server-control.sock` within that home. A path alias is accepted. The board refuses to send if the running app cannot be matched, or if a different socket was configured. Model, skill, project and title lookups can use the installed Codex CLI over stdio when no socket is configured or available.

Synthetic Rust tests cover profile path validation, exact process matching, Terminal arguments, link selection, saved project fallback and a local WebSocket peer. These do not establish Apple Events authorization or compatibility with every desktop version.
