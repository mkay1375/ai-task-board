# 06 — Track GitHub, GitLab and Gitea reviews on one board

**Prerequisite** — [05](05-task-sync.md) is integrated. Preserve existing sync and dispatch behavior. Start with the equivalents of src/integrations/github.mjs, rollout-pulls.mjs, src/board/auto-resolve.mjs and test/github.test.mjs, rollout-pulls.test.mjs and auto-resolve.test.mjs.

**Done when** one board can track GitHub pull requests, GitLab merge requests and Gitea pull requests simultaneously, including configured self-hosted servers. Existing GitHub links, settings and countdown behavior survive migration.

## Implementation

1. Trace URL parsing, Git remote discovery, transcript mentions, branch matching, manual linking, refresh, displayed labels and lifecycle decisions. Extract a Git hosting adapter with methods for repository resolution, parsing and formatting review URLs, fetching a review, and finding candidates for a branch. Keep local Git operations separate. Implement all three providers against their documented APIs. Record supported versions and endpoint assumptions.
2. Model a configured server with stable ID, service type, canonical web and API bases, SSH aliases and account binding. Key review links by server, repository identity and repository-local number. Preserve provider-native IDs and web URLs. Support GitHub Enterprise, GitLab.com, nested GitLab namespaces, self-managed GitLab and self-hosted Gitea. Handle HTTPS, SSH and scp-style remotes, custom ports, base paths, URL encoding, renamed repositories and forks. Migrate existing GitHub identifiers and preferences idempotently.
3. Add Settings to add, test, edit, pause and remove connections. Allow multiple servers of the same kind. Use least-privilege read access, OS credential storage and normal TLS verification. Limit authenticated requests to the configured endpoint and prevent credential forwarding across redirects. Never fetch arbitrary hosts from transcripts. Keep stored links when disconnected. Display per-server errors without blocking unaffected providers.
4. Normalize open, closed-unmerged, merged and unknown status separately from draft, reviews and CI. Show provider-specific PR/MR labels, host, repository, number, title and clickable URL. Preserve manual links and multiple associations. Use source repository, branch, project and timing evidence to suggest matches. Require selection for ambiguous candidates. Avoid collisions between identical branch names, numbers or forks.
5. Apply existing per-task overrides, board defaults, closed/merged eligibility, countdown cancellation and restore behavior consistently. Unknown, stale, unauthorized, rate-limited or deleted responses cannot establish completion. Recheck eligibility before resolving. Preserve existing semantics for multiple links and document them. Avoid generating external task writes except through Step 5’s explicit policy. No remote merging, creation or repository changes.

## Review identity and refresh rules

Keep server identity independent of account credentials. Normalize a remote through configured host aliases and base paths before resolving the repository. Preserve nested namespace segments and provider-specific case rules. Use GitLab project identity plus merge request IID, and repository identity plus local pull number for GitHub and Gitea. Store credential references separately. Deduplicate polling per canonical review and credential scope so one account's access cannot populate another account's cache.

Include fixtures for a GitLab URL ending in /group/subgroup/demo/-/merge_requests/12 and a Gitea URL ending in /team/demo/pulls/12. Verify both coexist with GitHub team/demo pull 12. Snapshot existing multi-link auto-resolution tests before refactoring. Reject out-of-order refreshes by generation, invalidate pending countdowns when links change and re-read lane, override, link set and fresh provider state before committing resolution.

## Acceptance scenarios

- Run a shared adapter contract suite against isolated API fixtures for each server. Include identical review numbers on multiple hosts, nested groups, subpath installs, SSH aliases, fork branches, encoded names, pagination, ambiguous matches and malformed links. Test GitHub migration twice.
- Drive Settings and the board through connection, suggestion, manual attach, refresh, unlink, restart and disconnect. Verify mixed-provider links on one task, correct deep links and independent provider failures. Assert unknown links and cross-origin redirects receive no credentials.
- With controlled time test merged versus closed, reopened during countdown, stale refresh, 401/403/404/429/5xx, restored tasks, overrides and multiple associations. Verify no premature resolution or duplicate completion write-back. Include setup examples using fictional hosts and a tested compatibility table.

## Verification and documentation

Follow AGENTS.md. Paths refer to the original repository. Follow moved code and the preceding PRs’ documented interfaces. Keep the shipped backend in Rust. Node is permitted only for development, frontend builds and tests. Compare release sizes per target against the preceding build and explain any material growth.

Use temporary app data, synthetic profiles, stub executables and local mock services. Never read live chats or send real tasks during tests. Run npm ci, npm run build, npm test, npm run test:e2e and npm run format:check, plus the desktop formatting, lint, test and package checks documented by the project. Test the scenarios above at the appropriate layers. Browser fixtures alone cannot verify native behavior. Record actual OS and artifact coverage, skipped checks and remaining limitations.

Update setup, usage and developer docs with configuration, failure recovery, schema changes and test commands. Include reviewed synthetic screenshots for UI changes.
