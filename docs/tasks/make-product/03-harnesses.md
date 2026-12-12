# 03 — Discover and monitor built-in and custom harnesses

**Prerequisite** — [02](02-cross-platform.md) is integrated. Use the existing environment and task/session identities. Keep existing Codex send behavior available. Generalized execution belongs to [04](04-dispatch.md).

**Done when** a user can monitor Codex, Claude Code, OpenCode and a locally configured custom harness on one board, including supported sessions created outside the board. Adding a custom file-based harness requires no rebuild.

## Reference architecture — T3 Code

Before coding, study [T3 Code](https://github.com/pingdotgg/t3code) at a single revision. Record the commit and relevant source paths in the implementation notes, along with which patterns you adapted for Tauri and Rust. Keep the shipped backend free of Electron and Node.js.

Read the [provider setup guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/install.md), [ACP guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-acp.md) and [architecture glossary](https://github.com/pingdotgg/t3code/blob/main/docs/internals/00_glossary.md). Trace the [provider packages](https://github.com/pingdotgg/t3code/tree/main/packages) and [server implementation](https://github.com/pingdotgg/t3code/tree/main/apps/server) from registration and authentication checks through capability discovery and event normalization. Compare the dedicated Codex, Claude Code and OpenCode integrations with the generic ACP path.

Use that comparison to design the Rust registry and onboarding flow. For each harness, document how to detect installation, distinguish missing credentials from unavailable history, and reconnect the correct profile. Keep durable board tasks independent of provider runtime sessions. Verify separately whether each harness can list, read and monitor a conversation created outside the board. Starting or resuming a session does not prove external history support. Include those distinctions in the capability matrix.

## Implementation

1. Extract the Codex-specific logic behind a registry. Inspect the equivalents of src/integrations/codex*.mjs, instances.mjs, chat.mjs, src/sync, src/board/board.mjs and frontend/src/lib/types.ts. Define versioned operations for detecting installations, enumerating profiles and sessions, reading transcripts, subscribing to changes and opening a session. Advertise each capability independently, including live status, history and future execution support.
2. Normalize project path, session key, title, timestamps, role-tagged messages, status, attention reason and source metadata. Distinguish unknown, stale, running, awaiting input, completed and failed. Keep provider-specific cursors separate from task state. Store no raw credentials. Reuse associations on rediscovery, preserve manual titles, lanes and links, and never merge by title or path alone.
3. Validate current official interfaces and supported versions for Claude Code and OpenCode. Implement genuine read-only discovery and transcript access using supported APIs or documented, version-tested local formats. Prefer official interfaces. Document actual limits for externally created sessions. Add an ACP integration for advertised session discovery/loading where available. Do not create sessions just to inspect them. Report unsupported history honestly. Defer additional dedicated Cursor, Pi and Gemini integrations unless covered by the generic adapters.
4. Ship a versioned custom configuration schema, example and validation UI. At minimum support an explicitly selected JSONL directory, file pattern, field mappings for ID, timestamps, title, project, message and status, and a preview before enabling. Constrain reads to granted roots, handle symlink escapes, cap input sizes and reject unsupported schema versions. No arbitrary code evaluation. For ACP processes require explicit trust in the executable and arguments before starting them.
5. Add Settings to detect, add, rename, pause, reconnect and remove profiles. Show per-profile health and capabilities, badges, environment/harness/profile filters and source details. Preserve existing filter preferences through migration. Isolate failures and bound polling and concurrency. Handle partial lines, rotation, duplicate events, late updates and rescan after downtime. Removing a source must preserve local work.

## Adapter contract and fixture

Separate paged discovery from the change stream. Each adapter returns session summaries plus an opaque continuation token. Persist progress only with committed changes, scoped to environment, harness and profile. Deduplicate overlapping pages by native identity. For files, track file identity and byte offset through the last complete record. Reset on replacement or truncation and reconcile against existing sessions. Never convert provider downtime to task completion.

Use this synthetic JSONL record as a minimum custom mapping test.

```json
{"session":"s1","at":"2026-01-02T03:04:05Z","cwd":"/workspace/demo-project","role":"assistant","text":"Checking tests","state":"busy"}
```

Map session to the native ID, at to UTC time, cwd to project, text and role to the transcript and busy to running. Append another record for s1 with an unknown state. Assert one session, two messages and unknown status after restart. Include the working mapping file alongside the fixture.

## Acceptance scenarios

- Use sanitized, versioned synthetic fixtures for each built-in adapter, a fake ACP peer with and without history and a documented custom JSONL sample. Run a common contract suite against each applicable capability.
- Start with identical IDs in different profiles, append a message externally, rotate the file, restart, pause one source and corrupt another. Assert accurate counts, ordering, transcript, status and no duplicates or cross-profile leakage.
- Verify malformed mappings and escaping paths fail safely. Exercise UI configuration, filters, unsupported actions and existing Codex dispatch. Include a capability matrix with supported versions and a tested example for custom authors.

## Verification and documentation

Follow AGENTS.md. Paths refer to the original repository. Follow moved code and the preceding PRs’ documented interfaces. Keep the shipped backend in Rust. Node is permitted only for development, frontend builds and tests. Compare release sizes per target against the preceding build and explain any material growth.

Use temporary app data, synthetic profiles, stub executables and local mock services. Never read live chats or send real tasks during tests. Run npm ci, npm run build, npm test, npm run test:e2e and npm run format:check, plus the desktop formatting, lint, test and package checks documented by the project. Test the scenarios above at the appropriate layers. Browser fixtures alone cannot verify native behavior. Record actual OS and artifact coverage, skipped checks and remaining limitations.

Update setup, usage and developer docs with configuration, failure recovery, schema changes and test commands. Include reviewed synthetic screenshots for UI changes.
