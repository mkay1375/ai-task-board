# SQLite storage performance

Measured on 2026-12-09 using macOS arm64, Node.js v24.19.0, local temporary directories, and synthetic task data. JSON baseline: `677d379e846b66a7f2baa5ee78bf82be742e2ed3` (`origin/main` when work began). SQLite uses full synchronous transactions with rollback journaling.

## Save latency

Each value is the median across five independent process runs of that run’s p50 or p95 latency. Each run performs 100 acknowledged `board.setNote()` saves at the given task count. Variants alternate execution order each round. Other checks in this task were paused during this comparison; this was a working machine with uncontrolled background load, not a dedicated benchmark host.

| Tasks | JSON p50 (ms) | SQLite p50 (ms) | p50 speedup | JSON p95 (ms) | SQLite p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1.031 | 0.668 | 1.54× | 1.770 | 2.366 |
| 1,000 | 2.001 | 1.163 | 1.72× | 3.755 | 2.885 |
| 10,000 | 15.819 | 4.566 | 3.47× | 29.751 | 9.381 |

Changed-row writes improve median save latency in these runs, especially at 10,000 tasks. Small-board p95 latency was higher for SQLite in this run, so the improvement is not uniform across percentiles. The migration also skips status serialization for unchanged task objects. Both implementations still copy and inspect in-memory task maps, so SQLite does not make the entire operation constant-time. SQLite’s acknowledged transaction also provides stronger durability than the old asynchronous write-and-rename path, which did not explicitly fsync.

## Opening and disk usage

First open includes legacy JSON conversion for SQLite. Reopen creates a new board/store in the same process, with warm filesystem caches; it is not an end-to-end server boot measurement. Module imports and fixture generation occur outside the timer.

| Tasks | JSON first open (ms) | SQLite first open including migration (ms) | JSON reopen (ms) | SQLite reopen (ms) | JSON active file (KiB) | SQLite active DB (KiB) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 2.321 | 6.205 | 0.787 | 0.806 | 26.7 | 96.0 |
| 1,000 | 5.625 | 24.362 | 3.677 | 2.420 | 255.2 | 444.0 |
| 10,000 | 38.184 | 418.979 | 39.052 | 21.195 | 2566.8 | 3832.0 |

SQLite takes more space for tables and indexes. Legacy JSON backups are retained in addition to the database: at 10,000 tasks the benchmark retained 2,626,671 bytes of legacy JSON alongside a 3,923,968-byte database. Migration is a one-time cost. Warm reopen was faster at 10,000 tasks in these runs, but this does not establish an end-to-end startup improvement.

## Run-to-run variation

These are the individual run p50 values in milliseconds, in round order. The variation is why the report uses five runs rather than a single timing.

| Tasks | JSON p50 (ms) | SQLite p50 (ms) | p50 speedup | JSON p95 (ms) | SQLite p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1.031 | 0.668 | 1.54× | 1.770 | 2.366 |
| 1,000 | 2.001 | 1.163 | 1.72× | 3.755 | 2.885 |
| 10,000 | 15.819 | 4.566 | 3.47× | 29.751 | 9.381 |

## Snapshot reads

After reopening, each process measures 20 calls to `board.snapshot()` with every synthetic task visible. These figures are medians of each run’s p50/p95. They exclude HTTP, JSON response encoding, Todo note merging, and browser rendering.

| Tasks | JSON p50 (ms) | SQLite p50 (ms) | JSON p95 (ms) | SQLite p95 (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0.121 | 0.291 | 0.272 | 0.539 |
| 1,000 | 1.037 | 1.545 | 1.758 | 2.046 |
| 10,000 | 9.022 | 13.606 | 13.020 | 21.848 |

Snapshot generation was slower with SQLite in this all-visible fixture: at 10,000 tasks, 9.02 ms became 13.61 ms. The new path performs an indexed SQL visibility query before mapping cached task objects, adding read overhead. The save improvement therefore does not mean every board operation is faster. Server snapshots join Todo notes in one pass over already-loaded Todos, avoiding an additional SQL query per task.

## Scope and reproducibility

Save timings measure the real board save API, including map copying, status reconciliation, and persistence. Snapshot timings measure the board’s snapshot method separately. It excludes HTTP, SSE serialization, browser rendering, Codex scans, GitHub calls, and connector dispatch latency. It does not imply that page loads or remote sync are faster by the same ratio. Actual server restart and connector behavior are validated separately by integration tests.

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
