# 05 — Import and continuously sync external tasks with TickTick

**Prerequisite** — [04](04-dispatch.md) is integrated. Reuse local task IDs, zero-to-many session links, explicit dispatch and per-user credential storage. Keep external task sources independent of agent adapters.

**Done when** a user can connect TickTick, select lists, preview and import tasks, and receive subsequent changes automatically across restarts without duplicates. Implement TickTick end to end and make another task manager pluggable. Additional live connectors can follow.

## Implementation

1. Verify the [official TickTick Open API](https://developer.ticktick.com/docs/index.html) before coding. Document scopes, registration, redirect handling, credential requirements, supported fields, visibility of completed tasks, pagination and limits. Use supported authorization with state validation, explicit account connection and secure token storage. Never ship a shared client secret in a desktop binary. If a confidential client is required, provide a documented user-registered application flow with locally supplied credentials. No private endpoints or scraping.
2. Define task-source operations for connection health, list enumeration, initial snapshot, incremental refresh or bounded snapshot comparison, disconnect and optional completion write-back. Store a unique source/account/native-task binding using the provider’s stable ID scope. Record list membership, source version or fingerprint, last successful sync, baseline fields and local overrides. Use idempotent migrations. Moving lists must not duplicate a task when identity is stable.
3. Add Settings for connecting, selecting lists, previewing counts and changes, confirming import, pausing, syncing now and disconnecting. Show last success, next retry and actionable errors. Map title, description, due date with all-day/time-zone semantics, priority, tags, completion and source link where exposed. Preserve local-only tasks, notes, session links, PR links and lane overrides. Render source content as untrusted text or sanitized Markdown.
4. Sync on startup, at a documented interval and on request. Prevent overlapping runs, batch writes transactionally, advance cursors only after committed data, honor rate limits and back off on temporary failures. Handle revoked access, offline restart, incomplete scans and recurring instances. Never treat missing data as proof of deletion or completion. Explain when the official API cannot distinguish those states.
5. Define conflict rules using the last synced baseline. Apply unambiguous upstream changes, preserve local edits and surface conflicting values for resolution. Disconnect or deselection stops polling while retaining imported work. Offer opt-in completion write-back only where supported, with explicit scope, loop prevention, visible pending failures and no remote deletion. Default to inbound sync. Imported text, links and changes never trigger agent execution. Require the user to review and send through Step 4.

## Sync invariants

Persist account and list scope, last committed cursor or scan generation, last success and retry deadline separately from task bindings. Keep the last common value per synchronized field. On refresh compare local and upstream values with that baseline. Accept upstream-only edits, keep local-only edits, advance matching edits and retain both divergent values for review. Keep credentials and raw authorization responses out of these records.

Use one active refresh per account. Stage paginated results under a generation ID and only mark the scan complete after the last successful page. A failed page must not advance the completed scan or imply deletion. Discard stale responses after a disconnect or account change. If write-back is enabled, persist its intent with the local change, deduplicate by binding and desired revision, and reconcile ambiguous results before retry. Surface unresolved outcomes when the upstream API cannot confirm them.

## Acceptance scenarios

- Use a fake OAuth flow and mock API with two accounts, duplicate titles, list moves, repeated snapshots, recurring tasks, all-day dates, DST, malformed data and missing records. Validate initial import, restart, incremental changes, conflict resolution and unchanged card identity after dispatch.
- Exercise expired authorization, throttling, mid-page failure, retry, disconnect/reconnect and explicit write-back with a lost response. Verify no leaked secrets, duplicate tasks, unwanted remote writes or automatic sends.
- Demonstrate the full UI from preview to automatic refresh using controlled time. Include a second in-memory source implementing the same contract to expose TickTick-specific assumptions. Document a manual real-account validation procedure without using personal data in tests.

## Verification and documentation

Follow AGENTS.md. Paths refer to the original repository. Follow moved code and the preceding PRs’ documented interfaces. Keep the shipped backend in Rust. Node is permitted only for development, frontend builds and tests. Compare release sizes per target against the preceding build and explain any material growth.

Use temporary app data, synthetic profiles, stub executables and local mock services. Never read live chats or send real tasks during tests. Run npm ci, npm run build, npm test, npm run test:e2e and npm run format:check, plus the desktop formatting, lint, test and package checks documented by the project. Test the scenarios above at the appropriate layers. Browser fixtures alone cannot verify native behavior. Record actual OS and artifact coverage, skipped checks and remaining limitations.

Update setup, usage and developer docs with configuration, failure recovery, schema changes and test commands. Include reviewed synthetic screenshots for UI changes.
