# Desktop port checklist

Baseline 8cd85c4. Compare synthetic examples in frontend/e2e/server.mjs with the original board, storage, connector and integration tests before retiring any oracle.

- Board and events → revisioned snapshot, subscribe before read, wake and recovery reload.
- Preferences, settings, layout, instances → private validated SQLite writes.
- History and refresh → today then seven-day increments through 365, independent Codex and GitHub readers.
- Chat, projects, models and skills → enabled profile and paginated transcript.
- Open Codex and terminal → validated native launch.
- Todo create, detail, send and remove → persist before dispatch, recover interrupted attempts and redact lists.
- Note and rename → task or draft, retain overrides on refresh.
- Done, Later, auto-resolve override and cancellation → preserve manual intent, resume on new work, controlled deadlines.
- Pull → verify before replacement, clear and rediscover, preserve suggestions and cancel on reopen.
- Exclude connector claim, completion and HTTP routes from desktop.
- Check both architectures, permissions, import rollback, tray lifecycle and signed update rejection.
