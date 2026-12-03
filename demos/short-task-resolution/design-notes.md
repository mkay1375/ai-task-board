# Short-task auto-resolution demo

Open `index.html` directly or use the local preview. The prototype is self-contained and uses mock data. Production code and task state are untouched.

- Measure request-to-final-answer duration; only a successfully completed answer in strictly less than 120 seconds qualifies.
- Start a separate 30-second countdown after that answer arrives. The green bar fills toward automatic resolution, with remaining seconds and a Cancel action.
- Cancel keeps the task in Open and disables automatic resolution for that answer. Manual resolution remains available.
- At expiry move the card to Resolved, update both lane counts, and show Undo. Undo/reopening keeps auto-resolution disabled for that answer.
- Exactly 120 seconds and longer stay Open. Working, failed, interrupted, or approval-waiting turns must not start a countdown.
- A new user request during a countdown should cancel the old countdown and evaluate the new answer independently in an implementation.
- The 30-second grace period is separate from task lifetime. The answer-time selector simulates lifetime; the countdown runs in real time.
- Theme defaults to System. Light and Dark options and a Phone preview are included.

Verified in the browser: cancellation; 119-second eligibility; 120-second exclusion; the real 30-second expiry and lane movement; Undo; desktop light/dark; 390-pixel mobile dark layout. Privacy-safe application captures are in the [shared synthetic screenshot set](../screenshots/README.md).

Implementation handoff: persist countdown deadlines and cancellation per answer, use lifecycle timestamps rather than an estimated running percentage, and re-check the latest answer before automatic resolution. This demo keeps all state in memory and resets on reload.
