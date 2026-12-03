# Task board redesign

An isolated prototype for the existing AI Task Board. All content and actions are simulated in memory. Open `index.html` directly, or serve this directory with any static server. No network, build, packages, or production API are required.

## Direction

- Palette: fog `#f5f7fa`, paper `#ffffff`, graphite `#242b39`, iris `#545bd6`, amber `#a66213`, pine `#23785c`. Dark surfaces use `#121720` and `#1b2230`.
- Typography: Avenir Next for a compact, friendly workspace, falling back to Segoe UI and sans-serif. System fonts keep the file fully offline.
- Layout: left-aligned project rail, slim workspace bar, task controls, three equal lanes. Project groups preserve the existing board vocabulary and ordering. On narrow screens the rail becomes a sheet and lane tabs select one lane.
- Identity: the main visual is the actual task flow. Explicit activity labels distinguish a chat needing attention from a PR awaiting merge. Quiet chrome gives that information priority.

The initial plan included summary metric cards. They were removed because the lane counts already convey volume; the attention filter is more useful for deciding what to do next.

## Reviewable behaviors

Search titles and prompts; filter by project, instance, date, and attention; switch between board and list; add a Todo with a skill mention; send it to Open; inspect prompt and simulated transcript; link a PR; mark resolved and undo; remove Todos with undo; manage mock instances; change System/Light/Dark appearance. Keyboard shortcuts: `/` for search and `N` for a new task. Native dialogs support Escape and focus containment.

## Handoff assumptions

- System is the default theme. The appearance selection persists locally; tasks and instance settings reset on reload.
- Today only defaults to on. Load more shows a representative older chat and includes history.
- Sending a Todo simulates a running chat. No real chat, GitHub request, PR, or instance setting is changed.
- A merged PR is complete automatically and cannot be manually returned to Open. Closed PRs remain in Open; this behavior can be inspected on the history task.
- Cards open a detail drawer rather than placing all actions on every card. The chat tab is a simulated transcript preview; Open in Codex displays a demo confirmation.
- Project group ordering and newest-first task ordering follow the existing app. Sidebar counts and lane counts reflect the selected date, instance, attention, and search filters.
- Task grouping, the drawer, list view, search, and attention filtering would need integration with the existing frontend; production files are untouched.

## Verification

Browser-checked the desktop in light and dark themes and the 390px mobile layout. Layout checks at 820px and 320px found no horizontal overflow. Exercised task creation, skill insertion, simulated dispatch, prompt/chat tabs, manual completion and restoring the original activity, PR linking, attention and instance filters, search and list view, instance pause/save, history loading, mobile navigation dismissal, and keyboard lane switching. The final browser session reported no console errors; embedded JavaScript also passed a syntax check.

Privacy-safe application captures are maintained in the [shared synthetic screenshot set](../screenshots/README.md). Tasks in this prototype reset when the page reloads. The preview defaults to System appearance.
