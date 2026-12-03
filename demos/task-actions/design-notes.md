# Task action organization

An isolated proposal for the existing AI Task Board. Open `index.html` directly. All task data and actions are simulated in memory; no production files, services, or data are used.

## Design plan

- Reuse the board palette: fog `#f5f7fa`, paper `#ffffff`, graphite `#242b39`, iris `#545bd6`, pine `#23785c`, amber `#96590f`. Dark mode follows the existing blue-grey surfaces. System appearance is the default.
- Keep Avenir Next with Segoe UI and sans-serif fallbacks. Task names and actions keep the existing compact type scale.
- Keep the familiar lanes and left-aligned task cards. Put More beside the task metadata, keep activity and PR information together, and give actions their own footer.
- Show Open in Codex and Resolve on Open cards. Todo shows Send to Codex. On Hold and Resolved replace Resolve with Move to Open. More holds task maintenance and other lane changes.

```text
Business                      2m ago  …
Support multiple Codex instances
PR open                         PR #24
--------------------------------------
[ Open in Codex ]             ✓ Resolve
```

The first plan put every lane transition inside More. The revised plan keeps completion visible because it is a core board action. Terminal moves into More on cards, but remains directly available beside the folder in task details. This assumes launching Terminal is less frequent than opening Codex; if it is a daily primary action, keep a Terminal shortcut beside More instead.

## Reviewable interactions

Switch Proposed / Current to compare the same tasks and drawer. Open task details, use More, rename a task, link/change a PR, move to On Hold, resolve/reopen, send a Todo, remove a Todo with confirmation, undo changes, and switch System/Light/Dark. External launches show a demo message. Reset restores the sample tasks.

## Handoff

- This is a button organization proposal, not a production implementation or a wider board redesign.
- More is always visible, including on touch screens. It closes on outside click and Escape; menu navigation supports arrows, Home, End, and typing. Focus returns to the trigger.
- Open in Codex remains the primary action in details. Rename and lane management live in the header menu. Open Terminal is next to Folder; PR management is next to Pull request.
- Resolve remains a secondary action with an undo. On Hold never implies stopping a Codex run. A running task in the demo states this in its menu.
- Current mode mirrors the existing action placement using the same representative sample data. The surrounding board is simplified to focus review on task controls.
- Theme and data reset on reload. Screenshots are saved in `screenshots/`.

## Verification

Browser-checked the offline file at 320, 390, 760, 761, 960, 1230, 1231, 1280, and 1512px with no horizontal overflow in the proposed layout. Checked the current layout at 320px, full-width mobile details, light/dark contrast, and System appearance following both operating-system preferences.

Exercised card and drawer menus, keyboard navigation and focus return, outside/Escape dismissal, rename and PR editing, On Hold, resolve/reopen and undo, Todo send/removal/cancel/undo, detail tabs, the Current/Proposed toggle, and simulated external launches. No browser script errors were reported. The repository suite passed all 60 tests with temporary local-socket access enabled.

The in-app browser blocks `file:` navigation, so it could not display the local prototype. The saved HTML was independently opened and checked in Chromium before that attempt. Open the saved file directly to use the demo.
