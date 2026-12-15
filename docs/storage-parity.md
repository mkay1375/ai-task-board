# Desktop storage parity checklist

Captured from board-storage, preferences, todos and server-storage tests before the port.

- Restrict state directory to 0700 and SQLite to 0600. Use one writer and full synchronous transactions.
- Import custom state filenames, five legacy JSON collections or the v1 SQLite board. Preserve positions, payloads, migration markers, settings, profiles and both preference tables. Ignore all connector data.
- Reproduce the demo profile + chat fixture as demo-chat. Preserve the draft prompt, skill paths, note, 30-second setting and layout revision 5. Reject malformed input atomically and allow correction. Reopening must never resurrect deleted rows.
- Reuse existing task identities when imported Todos already have a linked chat. Map identical native IDs in distinct profiles independently. Mark interrupted legacy submissions uncertain without replaying them.
- Accept only known preference keys, seed legacy values once without replacing saved values, support null deletion and enforce 5,242,880 UTF-16 units per request and persisted board.
