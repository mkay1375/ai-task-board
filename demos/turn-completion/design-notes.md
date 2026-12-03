# Turn completion highlight

Self-contained preview using the current board styles and mock tasks. Production files and task data are untouched.

- Click Complete turn to change the running task to Turn completed and pulse its entire background green once.
- 1.8 seconds total: reach green at 180 ms, hold until 684 ms, then fade back. No movement or repeated flashing.
- The task stays in Open. Finishing a turn does not imply resolution.
- Replay completion repeats the cue; Start new turn resets to running.
- System theme is the default, with explicit Light and Dark options. On mobile the active Open lane appears first.
- Reduced motion uses a static green highlight for 1.8 seconds and retains the text status afterward.

Implementation handoff: trigger only on an observed new successful turn completion, keyed by task and turn ID. Do not replay on initial load, routine sync, rerender, filter changes, cancelled turns, or errors. Preserve the active pulse across rerenders until its original deadline. Resolution/countdown logic remains independent.

Validation: checked completion, 1800 ms cleanup, replay, reset, and theme handler with a local JavaScript harness. Browser visual verification and screenshots were blocked by local-file access policy.
