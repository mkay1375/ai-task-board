# 04 — Send and resume tasks across supported harnesses

**Prerequisite** — [03](03-harnesses.md) is integrated. Reuse its registry, environment routing and capability discovery. Inspect the original Todo lifecycle in src/board/todos.mjs, connector and App Server handling, test/todos.test.mjs and docs/setup.md.

**Done when** a user can save a draft, send it to a chosen compatible harness, see the resulting session linked to the same task and follow up where supported. Existing Codex profile targeting and interrupted-send safeguards must survive.

## Reference architecture — T3 Code

Before coding, study [T3 Code](https://github.com/pingdotgg/t3code) at a single revision. Record the commit and relevant source paths in the implementation notes, along with which patterns you adapted for Tauri and Rust. Keep the shipped backend free of Electron and Node.js.

Read the [thread and session glossary](https://github.com/pingdotgg/t3code/blob/main/docs/internals/00_glossary.md), [Codex connection guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-codex.md) and [ACP guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-acp.md). Trace a new turn and a resumed turn through the [server orchestration code](https://github.com/pingdotgg/t3code/tree/main/apps/server) and [provider packages](https://github.com/pingdotgg/t3code/tree/main/packages). Compare how dedicated adapters and ACP handle native session IDs, acknowledgements, streamed events, approval requests, interruption and disconnects.

Map those behaviors to the Rust dispatch state transitions below. Document what counts as acceptance for each adapter and which operations require a live session. Use synthetic replay tests for a lost acknowledgement and a late provider event. Preserve our shared desktop requirement for Codex and explicit user consent for sending. Never start a replacement session just because resume failed.

## Implementation

1. Extend the adapter contract with separate capabilities for starting, resuming, sending a follow-up, interrupting and observing execution. Define typed execution requests, receipts, structured errors, native session IDs and normalized events. Resolve environment, harness, profile, working directory and optional session explicitly. Verify compatibility at dispatch time, including after a profile change. Never fall back to another profile or harness.
2. Implement Codex through its existing shared desktop App Server path. Add working Claude Code and OpenCode execution through Rust clients for supported APIs or locally installed CLI protocols, without packaging a JavaScript SDK or runtime. Support custom ACP agents via negotiated methods. Document supported versions and limitations. Require trust for executable configurations and renewed consent when commands change. File-only sources remain read-only. Keep authentication in the agent environment and honor existing approval and permission settings.
3. Extend the Todo composer with project, environment, harness, profile, prompt, existing session or new conversation and supported model, permissions and skill options. Allow selecting an existing working tree. Show effective destination before sending. Preserve unsent edits, provide Save as Todo and explicit Send, and explain unavailable controls. For approvals either support the negotiated interaction or direct the user to the correct agent. Never auto-approve.
4. Persist a dispatch attempt with a stable unique ID and immutable destination before external effects. Guard double-clicks and concurrent requests. Track queued, sending, accepted, failed-before-acceptance and uncertain outcomes. Keep runtime state independent of board lane. Correlate returned IDs and discovery events in either order. Link multiple sessions to one task without duplicating cards. Never infer success from a process spawn alone.
5. On timeout or crash after possible acceptance, reconcile via provider receipts when possible. Otherwise show an uncertain state with inspect/link and explicit retry options warning about duplicates. Do not silently replay. Distinguish cancellation before sending from confirmed interruption. Stop only owned child processes. Avoid logging prompt bodies, credentials or sensitive command lines. Pass prompts as structured data.

## Persistence and race handling

Store attempt ID, task ID, destination IDs, operation, immutable draft revision, state, timestamps, optional provider receipt and sanitized error. Reserve a send for one draft revision and destination atomically. Reject duplicate submissions while active. Carry the attempt ID as an idempotency key when supported. Release the database transaction before network or process I/O.

Use conditional state transitions. A queued attempt can be cancelled locally. Once sending begins, only a definite rejection allows ordinary retry. Lost acknowledgement becomes uncertain. A late matching receipt may reconcile an uncertain attempt. In one transaction record acceptance, upsert its native session association and update the draft. Reconcile discovery-first events by exact native identity. Never match by prompt text. A terminal session event cannot be undone by an older running event. Test both event orders and restart at each persisted boundary.

## Acceptance scenarios

- Use stub transports for every executable adapter. Cover fresh send, follow-up, unsupported resume, rejected permissions, missing profile, unavailable socket, cancellation, provider failure, partial response and late receipt. Verify target profile and exact prompt including Unicode, quotes and newlines.
- Simulate double-click, simultaneous discovery and acknowledgement, restart before and after acceptance, and uncertain retry. Assert one association per native session and no automatic second submission.
- Drive the composer through Save, reload, Send, progress, attention, completion and follow-up. Confirm a read-only custom source cannot dispatch even via a direct backend request. Scheduling, automatic handoffs and parallel fan-out are outside this milestone.

## Verification and documentation

Follow AGENTS.md. Paths refer to the original repository. Follow moved code and the preceding PRs’ documented interfaces. Keep the shipped backend in Rust. Node is permitted only for development, frontend builds and tests. Compare release sizes per target against the preceding build and explain any material growth.

Use temporary app data, synthetic profiles, stub executables and local mock services. Never read live chats or send real tasks during tests. Run npm ci, npm run build, npm test, npm run test:e2e and npm run format:check, plus the desktop formatting, lint, test and package checks documented by the project. Test the scenarios above at the appropriate layers. Browser fixtures alone cannot verify native behavior. Record actual OS and artifact coverage, skipped checks and remaining limitations.

Update setup, usage and developer docs with configuration, failure recovery, schema changes and test commands. Include reviewed synthetic screenshots for UI changes.
