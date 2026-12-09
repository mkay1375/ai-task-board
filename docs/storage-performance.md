# SQLite storage performance

Measured on 2026-12-09 using macOS arm64, Node.js v24.19.0, local temporary directories, and synthetic task data. JSON baseline: `677d379e846b66a7f2baa5ee78bf82be742e2ed3` (`origin/main` when work began). SQLite uses full synchronous transactions with rollback journaling.

## Save latency

Each value is the median across five independent process runs of that run’s p50 or p95 latency. Each run performs 100 acknowledged `board.setNote()` saves at the given task count. Variants alternate execution order each round. Other checks in this task were paused during this comparison; this was a working machine with uncontrolled background load, not a dedicated benchmark host.

| Tasks | JSON p50 (ms) | SQLite p50 (ms) | p50 speedup | JSON p95 (ms) | SQLite p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1.894 | 0.889 | 2.13× | 4.646 | 2.727 |
| 1,000 | 3.419 | 0.944 | 3.62× | 7.099 | 2.277 |
| 10,000 | 19.400 | 4.984 | 3.89× | 30.233 | 11.969 |

The measured improvement grows with task count because saves update changed rows instead of serializing and rewriting the entire task collection. The migration also skips status serialization for unchanged task objects. Both implementations still copy and inspect in-memory task maps, so SQLite does not make the entire operation constant-time. SQLite’s acknowledged transaction also provides stronger durability than the old asynchronous write-and-rename path, which did not explicitly fsync.

## Opening and disk usage

First open includes legacy JSON conversion for SQLite. Reopen creates a new board/store in the same process, with warm filesystem caches; it is not an end-to-end server boot measurement. Module imports and fixture generation occur outside the timer.

| Tasks | JSON first open (ms) | SQLite first open including migration (ms) | JSON reopen (ms) | SQLite reopen (ms) | JSON active file (KiB) | SQLite active DB (KiB) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 2.909 | 6.957 | 1.517 | 1.573 | 26.7 | 100.0 |
| 1,000 | 9.321 | 26.031 | 6.141 | 4.084 | 255.2 | 448.0 |
| 10,000 | 38.513 | 338.218 | 33.361 | 30.039 | 2566.8 | 3836.0 |

SQLite takes more space for tables and indexes. Legacy JSON backups are retained in addition to the database: at 10,000 tasks the benchmark retained 2,626,671 bytes of legacy JSON alongside a 3,928,064-byte database. Migration is a one-time cost. At this scale store reopen was similar; these results do not establish a general startup improvement.

## Run-to-run variation

These are the individual run p50 values in milliseconds, in round order. The variation is why the report uses five runs rather than a single timing.

| Tasks | JSON p50 by round | SQLite p50 by round |
| ---: | --- | --- |
| 100 | 3.278, 1.585, 2.186, 1.894, 1.542 | 1.303, 0.965, 0.889, 0.850, 0.821 |
| 1,000 | 2.604, 3.923, 3.176, 3.419, 3.448 | 1.016, 0.942, 0.944, 0.848, 1.211 |
| 10,000 | 19.400, 19.378, 25.863, 26.487, 19.044 | 4.984, 5.948, 3.981, 4.538, 8.673 |

## Scope and reproducibility

This measures the real board save API, including map copying, status reconciliation, and persistence. It excludes HTTP, SSE serialization, browser rendering, Codex scans, GitHub calls, and connector dispatch latency. It does not imply that page loads or remote sync are faster by the same ratio. Actual server restart and connector behavior are validated separately by integration tests.

Prepare a separate checkout of the baseline commit with its locked dependencies installed, then run from the SQLite checkout:

```sh
node scripts/benchmark-storage.mjs /path/to/JSON-baseline-checkout 5 100
```

The script emits every raw sample summary as JSON and verifies task count and a saved note after reopening each fixture. It never uses live application data. Temporary fixture files are removed afterwards.

## Docker boundary correctness

A separate test found that sharing a live SQLite database across macOS and Docker Desktop was unsafe: a container update succeeded while macOS held a write transaction, and simultaneous queue writes produced `SQLITE_IOERR_DELETE_NOENT`. Changing the journal mode did not solve cross-OS locking. The final implementation assigns server databases to the server and the profile cache to the Mac connector, with requests, replies, profiles, and notifications crossing the existing localhost HTTP API. The Mac URL handler reads only the Mac-owned cache.

Run the synthetic boundary check with Docker available:

```sh
node scripts/check-docker-storage.mjs
```

It uses disposable fixtures and containers, leaving the running board untouched. The Docker check is a correctness test; its timings are not part of the save-latency comparison above.
