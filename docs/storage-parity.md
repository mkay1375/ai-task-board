# Desktop storage parity checklist

Captured from board-storage, preferences, todos and server-storage tests before the port.

- Restrict state directory to 0700 and SQLite to 0600. Use one writer and full synchronous transactions.
- Import custom state filenames, legacy board JSON or v1 and v2 SQLite boards. Preserve positions, payloads, migration markers, settings, profiles and both preference tables. Ignore all connector data.
- Reproduce the demo profile + chat fixture as demo-chat. Preserve the chat note, 30-second setting and layout revision 5. Reject malformed input atomically and allow correction. Reopening must never resurrect deleted rows.
- Preserve existing chat tasks and their session links. Map identical native IDs in distinct profiles independently. Remove the Todo table during upgrade, ignore legacy drafts and never replay queued submissions.
- Accept only known preference keys, seed legacy values once without replacing saved values, support null deletion and enforce 5,242,880 UTF-16 units per request and persisted board.
