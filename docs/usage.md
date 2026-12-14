# User guide

A local web board for Codex chats and GitHub pull requests. A chat appears in **Open** when the board discovers it. When GitHub confirms its linked PR was closed or merged, it shows a cancellable countdown before moving to **Resolved**. In **Board settings → Auto-resolve tasks**, turn off **Auto-resolve closed or merged PRs** to keep these tasks open. This option is on by default and covers both merged PRs and PRs closed without merging. Turning it off cancels pending PR countdowns and prevents quick-answer rules from resolving closed or merged PR tasks; tasks already marked or auto-resolved stay resolved. Completed answers that take less than two minutes get a 30-second progress bar by default before moving to **Resolved** automatically; use **Cancel** to keep one in **Open**. In **Board settings**, you can change the countdown (1–3600 seconds), set the short-task limit (1–86400 seconds, default 120), set the maximum user messages per session (0–1000000, default 3), or disable auto-resolve. Sessions with more than the configured message count stay open even when their latest answer is quick; closed or merged PRs still qualify regardless of message count when their option is enabled. Set the maximum to 0 to keep user conversations open. Lowering it cancels time-based countdowns that exceed the new limit. Existing saved countdown preferences are preserved. Settings persist across restarts. Delay changes apply to new countdowns; disabling cancels pending countdowns.

## Creating and opening tasks

Click a task card or task name in List to open its linked chat in Codex. This is the default. In **Board settings**, choose **Open details** under **When I click a task card** to open task details instead. The card footer and list-row shortcut show only the other action: **Open details** when card clicks open Codex, or **Open in Codex** when card clicks open details. Tasks without a linked chat always open details and omit this shortcut. The choice is saved on this board and survives reloads; **Cancel** leaves the saved choice unchanged. Review requests, notes, renaming, Terminal, and PR controls keep their own actions.

For this SQLite persistence upgrade, stop the board and connector, update, restart the board, rerun both Mac installers, and reload browser tabs. See [Setup](setup.md#sqlite-persistence-upgrade).

![Board settings with Open in Codex selected and expandable configuration sections](images/board-settings-light.jpg)

[View Board settings in dark appearance](images/board-settings-dark.jpg).

Use **Go to project** in the sidebar (or **⌘K / Ctrl+K**) to search all saved projects across enabled Codex instances by name or folder, even when they have no tasks today. Click a result or use the arrow keys and Enter to open Codex for a new conversation in that folder. Each result shows its instance and path. Project lists are cached for one minute; **Refresh** reloads them immediately. If an instance is unavailable, available projects remain searchable. Restart the board after updating; this uses the existing project launcher and Mac connector.

Use **Add task** to choose a project from the selected Codex instance, then **Save task** to keep a Todo or **Send to Codex** to save and dispatch it immediately. Choose a model to see its supported reasoning levels, or leave **Codex default** and **Model default** to use the instance’s settings. Model choices load from the selected instance. Saved Todos retain these choices for later dispatch. Leave the title blank to generate it with AI using that instance, or enter your own title. Type `$` in the prompt to see enabled skills for that project. Select a suggestion with the arrow keys and Enter, or click it to insert and attach it. Sending starts a new chat, which moves to Open when it syncs. The connector uses the selected profile’s Codex permissions. For interactive requests such as approvals, open the chat in Codex. Opening a task never interrupts its turn. Dispatch uses a shared App Server connection so the desktop and board can access the same running chat. Completed turns release the connector subscription automatically.

**Open Terminal** on a task card, list row, or in task details opens macOS Terminal in that task’s saved working directory, including its worktree. The folder must still exist on the Mac. After updating, restart the board and rerun `./scripts/install-mac-connector.sh` once active dispatches have finished. No URL-handler update is needed for this action.

Click a project name in a board lane, the selected project heading, or task details to start a new Codex chat in that project's folder. Links use the same profile-specific launcher as task links. Projects shared by multiple instances show a separate link for each destination. Sidebar project buttons continue to filter the board. After updating this feature, rerun `./scripts/install-mac-links.sh`, restart the board, and restart the Mac connector once it has no active dispatch requests.

## Pull request matching

The board automatically links explicit PR attachments, confirmed PR creation results from the chat, or a unique feature branch from Codex’s Git metadata. Ordinary PR links in final replies appear as suggestions in task details; select **Link PR** to confirm ownership. Where the chat has a known GitHub repository, suggested reply URLs must match that repository. Existing associations inferred only from reply text are moved back to suggestions on upgrade, and any automatic resolution caused by those associations is cancelled; manual resolutions and manual PR links are preserved. Use **Link PR** or **Change PR** to handle missing or ambiguous links. Your choice and the last confirmed state are saved under `.board/`. Restart the board server and rerun `./scripts/install-mac-connector.sh` once active connector requests finish so both processes read the updated creation evidence. Creation discovery scans session logs in bounded chunks and caches unchanged logs. It recognizes static approval-prefix arrays, mixed command-result batches, and a quoted PR-body heredoc followed by creation. Mentions, inspections, failed creations, dynamic wrappers, and ambiguous results do not prove ownership; unsupported command forms may still require a manual link.

![PR suggestion controls in a synthetic dark-mode fixture](images/pr-suggestions-dark.jpg)

[View the synthetic light-mode preview](images/pr-suggestions-light.jpg). These previews use fictitious task and repository data.

## Lanes and manual completion

When you mark a task resolved, its card shows **Resolving…**, a spinner, and a moving activity line while the save finishes. Every action on that task pauses, including opening its chat, editing, links, Terminal, auto-resolve, and dragging; the cursor stays normal. Other tasks remain usable. The same lock follows the task into List or an open task drawer, and also applies to moving tasks between lanes or resolving a column. After six seconds, the card shows **Still resolving…** with a reassurance message. There is no minimum wait: controls return as soon as the operation finishes. Failed saves leave the task available with **Try again**. Reduced-motion preferences replace the animation with a static indicator. Reload the page after updating; no connector restart or reinstall is needed.

![Resolving a task with its card actions disabled, using synthetic data](images/task-resolving-light.jpg)

[View the resolving state in dark appearance](images/task-resolving-dark.jpg).

**On Hold** holds open tasks you want to revisit and stays visible even when empty. Collapse it into a rail when you want more room for other columns. Choose **Move to On Hold** on a card or in its details, and **Move to Open** when ready to continue. This choice survives syncs and restarts, stops auto-resolution, and keeps deferred tasks visible across days.

Cards moving between expanded columns lift slightly, follow a shallow arc, and land with a brief border cue. The movement takes 480 ms and respects your system's reduced-motion preference. Rebuild and restart the board, then reload the page after updating; no connector restart or installer rerun is needed.

Click a column header to collapse it into a narrow vertical rail. Its name, task count, and attention count stay visible while the other columns share the freed width. Click the rail to reopen it. **Focus Open** collapses the other columns; **Expand all** restores them. Column layout is saved on the board server and shared across browsers and devices, including other open boards. The latest saved change wins. On the first visit after upgrading, the first browser seeds the shared layout from its existing preference; otherwise On Hold and Resolved start collapsed. On smaller screens, scroll the columns horizontally.

Each lane groups chats by project and sorts projects alphabetically. The project name appears once and opens the main Git checkout, even for chats in linked worktrees. The selected project's folder line also shows only that main folder; each chat's Terminal action still opens its own working folder. Restart the board and rerun `./scripts/install-mac-connector.sh` after updating so the connector supplies main-folder metadata.

Attached chats appear in a **Child threads** count badge on the parent card and list row. Open the badge to see child activity and open a child in Codex. A blue dot means a child is running. An amber dot takes priority when a child needs attention. Search includes child titles. Only the parent counts toward lane totals.

If the parent is missing from loaded history, the child stays hidden by default. Turn on **Filters → Orphan Tasks** to include these chats with the other results. Resetting filters or reloading turns this option off. Once the parent loads, the child moves into its badge automatically. After updating, restart the board and Mac connector to pick up attachment metadata.

Within each project, cards are ordered by latest status change, newest first, within each status group. Use **Display → Sort by** to switch to creation date (newest first); the board remembers the choice across reloads and browsers. Status-change times persist across restarts; chats without a recorded change fall back to creation time. Routine syncs, messages with unchanged status, and renames do not affect this order. Hover over a status icon to see its meaning. Use **Mark resolved** to finish a chat manually and **Move to Open** to reopen any completed chat, including one with a merged PR. New chat activity also moves completed chats back to Open automatically; they stay there until marked resolved again.

## Filters, views, and history

The board title and Board/List switch share a row with **Display**, **Filters**, and search when there is enough space. They wrap on narrower screens. **Display** contains **Sort by** in both views, plus **Focus Open**, **Expand all**, and column width in Board view. **Filters** contains **Today only**, **Instances**, and the status choices; its badge counts active filter groups. Reload the page after updating; no connector restart or installer rerun is needed.

![Grouped controls and visible card actions with synthetic tasks](images/toolbar-controls-light.jpg)

[View the filters in dark appearance](images/toolbar-filters-dark.jpg).

Under **Filters → Status**, select any combination of **Needs attention**, **Turn completed**, **Running**, **PR open**, **Merged**, **Resolved**, and **Other activity**. Changes apply immediately in both Board and List. A task matches any selected status and must also match your project, instance, search, date, and attention filters. Status counts reflect those other filters. **Merged** identifies a linked merged PR, including in the Resolved lane; **Resolved** covers other tasks in that lane. Reopened tasks show their current activity. A completed turn with a **PR open** activity badge is included under **PR open**.

Remove individual status selections with the chips below the toolbar, or choose **All statuses** to show every status. Deselecting every status shows an empty state with a recovery action. **Reset** inside Filters clears its status, instance, and Today only selections. **Clear all filters** also clears search, project, and attention. The board remembers status selections across reloads. Use Tab and Space to select statuses, and Escape or Done to close Filters.

Running tasks show elapsed time for the current turn beside **Codex running**, for example **2m 5s**. It updates every second in Board, List, and task details, and survives page refreshes. A new turn starts a new timer. Elapsed time is shown only when Codex supplies the current turn's start time. Restart the board and rerun `./scripts/install-mac-connector.sh` after updating to load the timing changes, then reload the page.

Running cards also have a thin runtime bar attached to their bottom edge. It
refills every 30 minutes: a pale blue-to-amber gradient for the first pass,
amber-to-peach for the second, and solid peach for the third. Each gradient
spans the full card width; elapsed time reveals it without stretching. After
90 minutes the bar stays full while the timer keeps counting. It measures
elapsed time, not estimated completion. A new turn resets the bar; completed,
waiting, and resolved tasks do not show it. Tasks without a reliable turn start
time omit it. Rebuild and restart the board, then reload the page; no connector
restart or installer rerun is needed for this visual update.

![Runtime bars on running cards with synthetic tasks](images/runtime-bars-light.jpg)

[View runtime bars in dark appearance](images/runtime-bars-dark.jpg).

Other statuses show **Now** for ages under a minute, then **x ago** in that same
position, for example **3m ago**, **2h ago**, or **1d ago**. Completed turns use their recorded finish
time; manually resolved tasks, automatic resolution, and merged PRs use their
corresponding resolution time. Waiting, failed, PR-open, and other activity use
the last known status change. The last activity timestamp is a fallback when a
more specific timestamp is unavailable; creation dates are not used. These ages
also update every second in Board, List, and task details. Follow the [SQLite upgrade steps](setup.md#sqlite-persistence-upgrade) after updating.

**Today only** is on by default. It shows chats last updated today in your browser’s time zone, including chats in Resolved. Use **Load more** to fetch seven additional days of history and show older chats.

The first sync loads chats active today, using Tehran time by default. Set `TZ` to change the server time zone. **Load more** expands the synced range by seven days, up to 365 days. Saved chat metadata and manual completion states remain available when older chats are loaded again. The Mac connector reads lifecycle events from the current chat history file to detect resumed turns when the history database still contains an earlier interrupted turn. Pending Codex questions show **Waiting for input**, including asynchronous questions while Codex continues working. Answering the question clears that status. If Codex finishes independently, the board clears the earlier question unless the final message ends in a question or a recognized request such as “Please choose a branch.” A turn without a final message keeps the question pending. Restart the board and the Mac connector after updating question detection.

The sidebar starts collapsed on desktop; use the menu button to expand it. Drag the expanded sidebar’s right edge to resize it; the width is remembered on this board. You can also focus the edge and use the arrow keys, Home, or End. Double-click the edge to restore the default width. Its state is saved on this board. Open **Board settings → Appearance** to choose System, Light, or Dark; the default follows your system, and the saved choice applies when a browser loads this board. Project labels use readable names such as **AI Task Board**, while project folders and repository identifiers keep their original values. Search and filter tasks by project, instance, date, and attention, or switch between Board and List. Open task details for the prompt or latest saved request, chat transcript, PR link, and task actions. The full transcript remains available in a separate tab.

Select fields and their open menus follow the active theme in browsers that support customizable selects. Selected options have a checkmark; keyboard focus stays visible. Other browsers keep their native picker. See [Setup](setup.md#sqlite-persistence-upgrade) for upgrade requirements.

![Light theme instance picker with synthetic demo data](images/select-picker-light.jpg)

![Dark theme sort picker with synthetic demo data](images/select-picker-dark.jpg)

## Renaming tasks

Open a task’s details and choose **Rename task** to change its title. Saved and uncertain Todos use the new title when sent to Codex. Imported chats keep a board-specific name across syncs and restarts; their Codex chat names are unchanged. Todos being sent can be renamed once they appear as chats.

## Automatic resolution

Each open task has a **Clock check** icon in its header. Accent color means
auto-resolve is On; gray means Off. Click it or focus it and press Space or Enter
to set a task-specific override. Hover for its current state and whether it
follows Settings. **Use Settings** in task details restores the current board default.
Overrides persist across syncs, browser reloads, and server restarts. Turning a
task Off immediately cancels its pending countdown. Turning it On uses the
normal eligibility rules; it does not undo a cancelled countdown for the same
answer. The countdown, short-task and message limits, and PR rule still come
from Board settings. Changing the default updates tasks that follow Settings;
explicit overrides keep their own On or Off choice.

Cards show **Rename task** and **Add/Edit note** icons beside the title. The footer contains activity, a linked PR, **Open details**, **Open Terminal**, **Open in Codex** when available, **Move to On Hold/Open**, and **Resolve**. These actions stay visible, and every action keeps its keyboard focus through background updates. The Clock check icon is also available in List and task details.
See [Setup](setup.md#sqlite-persistence-upgrade) for this update’s restart and installer requirements.

![Clock check task controls with synthetic data](images/task-auto-resolve-light.jpg)

[View the dark appearance](images/task-auto-resolve-dark.jpg).

![PR auto-resolve option disabled in Board settings](images/pr-auto-resolve-light.png)

[View the PR auto-resolve option in dark appearance](images/pr-auto-resolve-dark.png). See [Setup](setup.md#sqlite-persistence-upgrade) for upgrade requirements.

Short-task timing uses the latest turn’s recorded start and final answer, including resumed chats. The countdown appears on cards, in List, and in task details. Its deadline and cancellation are saved on the server, so refreshing or closing the board does not reset them. Cancel applies to that answer; a later short answer can qualify again. New activity stops a pending countdown and reopens an automatically resolved task. Manual resolution and reopening stop the countdown too. **Undo** brings an automatically resolved task back to Open.

Tasks taking at least the configured short-task limit, unfinished/failed/interrupted turns, sessions above the user-message limit, and tasks without reliable timing or message counts stay in Open. Older completed tasks discovered during a sync are left alone. Local updates normally apply automatic resolution within one second after the countdown; unavailable or paused Codex sources wait until lifecycle state can be checked again. After updating, restart the board and rerun `./scripts/install-mac-connector.sh` if you use the Mac connector, so it supplies turn timing and session user-message counts.

## Synchronization

The header shows **Synced now** for the first minute after a successful sync, then **Synced at** with its time. Errors and active syncs keep their own status messages.

Local chat and status changes use native file notifications and are pushed to open boards immediately, aiming for about 200 ms after Codex writes the change locally. Direct runs read the live local store; Compose receives change notifications through the Mac connector. GitHub checks run separately and never hold up local status updates. Local stores are also checked every second as a recovery fallback, and browsers poll every three seconds if their event stream disconnects (every 30 seconds while connected). Missed native notifications can therefore take longer than the 200 ms target. After updating, restart the board and rerun `./scripts/install-mac-connector.sh` to restart an installed connector with the new watchers.

### Task notes and titles

Chats without a name or preview show a one-line shimmer in cards, List, and task
details. The placeholder uses the same height as one line of title text. A title
or preview arriving from Codex replaces it through the existing card title
animation; a board-specific rename also replaces it immediately. The shimmer
settles to a static placeholder after four sweeps and stays static when reduced
motion is enabled. Follow the [SQLite upgrade steps](setup.md#sqlite-persistence-upgrade) after updating.

Screenshots with synthetic tasks: [light appearance](images/title-shimmer-light.jpg)
and [dark appearance](images/title-shimmer-dark.jpg).

Choose the **Rename task** icon beside a card’s title to rename it in place. The tick saves
and the cross cancels; Enter saves a title and Escape cancels an edit.
Choose the **Add note / Edit note** icon, or click an existing note, to edit
board context. Cards without notes use no extra row. In task details,
**Add note** remains beneath the title.
Use the tick or Ctrl/Cmd+Enter to save a note and the cross or Escape to cancel.
Clear its text and save to remove it. Longer notes have a three-line preview with
**Show more**.
Notes are saved locally with the board and follow a dispatched Todo into its
chat. They are searchable and are kept separate from the prompt sent to Codex.

Screenshots with synthetic tasks: [compact cards](images/compact-notes-light.jpg),
[note editor](images/compact-notes-editor-dark.jpg), and
[mobile editor](images/compact-notes-mobile-light.jpg).
