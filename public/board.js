import { preferenceStorage, initializePreferences } from './preferences.js';
import { columnTasks, runTaskBatch } from './bulk-done.js';
import { editTaskField, isTaskEditing, cancelTaskEdit } from './inline-task-editor.js';
import { setupProjectFinder } from './project-finder.js';
import { setupSidebarResize } from './sidebar-resize.js';
import { createSyncStatus } from './sync-status.js';
import { bindOpenInCodex as bindCodexLink } from './open-codex.js';
import { setupTodos } from './todos.js';
import { createBoardFeed } from './board-feed.js';
import { reconcileTaskList } from './reconcile-task-list.js';
import { createTaskTextUpdates } from './task-text-updates.js';
import { setupColumnCollapse } from './column-collapse.js';
import { setupProjectCollapse } from './project-collapse.js';
import { initializeTheme, renderTaskPending, blockPendingTaskAction } from './task-actions.js';
import { createCardClickPreference, taskClickActions, preserveTaskFocus } from './card-click.js';
import { setupCardDrag } from './card-drag.js';
import { boardEntries, filterEntries, groupProjects, groupOpenStatuses, projectKey, projectLabel, projectTarget, isDone, taskHighlight, runningStartedAt, runningProgress, formatRunningTime, activityChangedAt, formatTimeAgo } from './board-model.js';
import markdownIt from '/markdown-it.js';
import { createTaskMarkdown } from './task-markdown.js';
import { setupSettingsSections } from './settings-sections.js';
import { setupDialogDismiss } from './dialog-dismiss.js';
import { appendPullSuggestions } from './pull-suggestions.js';
import { setupStatusFilter } from './status-filter.js';
import { createTaskAutoResolveControl } from './task-auto-resolve.js';
import { setupCardMoreActions, preserveCardMoreActions } from './card-more-actions.js';

await initializePreferences();

const $ = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
// Todo is temporarily hidden until dispatch works reliably.
const laneNames = { open: 'Open', later: 'On Hold', resolved: 'Resolved' };
const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const times = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const syncStatus = createSyncStatus(({ text, busy }) => {
  if ($('sync-status').textContent !== text) $('sync-status').textContent = text;
  $('refresh').disabled = busy;
  $('refresh').querySelector('svg').classList.toggle('spin', busy);
  $('refresh').setAttribute('aria-busy', String(busy));
}, date => times.format(new Date(date)));
const { markdown, renderTitle, renderNote } = createTaskMarkdown(markdownIt);
let board;
let serverOffset = 0;
const pendingAutoCancel = new Set();
const pendingAutoPreferences = new Set();
const taskHighlights = new Map();
const highlightDuration = 1800;
let selectedProject = '';
let attentionOnly = false;
let view = 'board';
let mobileLane = 'open';
let selected;
let detailTab = 'prompt';
let editing;
let cardDragging = false;


let renderedKey;
let motionContext;
const cardMotion = new Set();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const taskTextUpdates = createTaskTextUpdates({ reducedMotion });
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) { clearCardMotion(); taskTextUpdates.clear(); }
});
let toastTimer;
let undo;
const detailData = new Map();
const pendingTodos = new Set();
const pendingTerminals = new Set();
const pendingDone = new Map();
const taskMoveErrors = new Map();
for (const type of ['click', 'auxclick', 'dblclick', 'dragstart', 'keydown']) document.addEventListener(type, blockPendingTaskAction, true);
const detailDialog = $('detail-dialog');
detailDialog.addEventListener('cancel', event => { if (!cancelTaskEdit()) event.preventDefault(); });
detailDialog.addEventListener('close', () => cancelTaskEdit());
document.querySelectorAll('dialog').forEach(setupDialogDismiss);
const dialog = $('link-dialog');
const todayFilter = $('today-only');
const sortSelect = $('task-sort');
const statusFilter = setupStatusFilter($('status-filter'), $('active-status-filters'), () => renderTasks());
const cardClick = createCardClickPreference();
const theme = initializeTheme($('theme'), { deferred: true });
const projectCollapsed = setupProjectCollapse($('board'));
const columnCollapse = setupColumnCollapse($('board'), $('column-layout'), (message, undo) => toast(message, undo), undefined,
  (columns, widthMode) => request('/api/column-layout', post({ collapsedColumns: columns, widthMode })).then(data => data.columnLayout));
try {
  const savedSort = preferenceStorage.getItem('ai-board-sort');
  if (['status', 'created'].includes(savedSort)) sortSelect.value = savedSort;
} catch {}

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'The request could not be completed.');
  return body;
}
setupProjectFinder({ getInstances: () => board?.instances || [], request, bindOpen: bindCodexLink, onOpen: closeNavigation });
const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const entryKey = entry => `${entry.kind}:${entry.task.id}`;
const entries = () => boardEntries(board || {}).filter(entry => entry.kind !== 'todo');
setupCardDrag($('board'), {
  getEntry: key => entries().find(entry => entryKey(entry) === key),
  canDrag: entry => !isTaskEditing() && !pendingDone.has(entry.task.id),
  move: (entry, lane) => moveTask(entry.task, lane, 'drag'),
  announce: message => { $('card-drag-status').textContent = message; },
  onActiveChange: active => {
    cardDragging = active;
    if (active) { clearCardMotion(); taskTextUpdates.clear(); }
    else renderTasks(true);
  },
});
const instanceName = task => board?.instances.find(i => i.id === task.instanceId)?.name || 'Removed instance';
const filters = overrides => ({ project: selectedProject, instance: $('instance-filter').value,
  today: todayFilter.checked, search: $('search').value, attention: attentionOnly, statuses: statusFilter.value, sort: sortSelect.value, ...overrides });
function showError(id, message) { $(id).textContent = message || ''; $(id).hidden = !message; }
function bindOpenInCodex(link, url) {
  bindCodexLink(link, url, message => toast(message));
}
function taskOpenControl(entry, action, className, content, primary = false) {
  const control = document.createElement(action === 'codex' ? 'a' : 'button');
  control.className = className;
  const label = action === 'codex' ? 'Open in Codex' : 'Open details';
  control.title = label;
  control.setAttribute('aria-label', `${label}: ${entry.task.titlePending ? 'Waiting for a title' : entry.task.title}`);
  control.dataset.taskFocusKey = entryKey(entry);
  control.dataset.taskFocusRole = primary ? className : 'alternate';
  control.dataset.taskFocusAction = action;
  if (primary) control.dataset.taskOpen = entryKey(entry);
  if (action === 'codex') {
    control.target = '_blank';
    control.rel = 'noopener noreferrer';
    bindOpenInCodex(control, entry.task.openUrl);
  } else control.dataset.detail = entryKey(entry);
  control.innerHTML = content;
  return control;
}
function alternateTaskControl(entry) {
  const action = taskClickActions(entry, cardClick.value).alternate;
  return action ? taskOpenControl(entry, action, `icon-btn ${action === 'codex' ? 'open-codex-link' : 'open-details-button'}`, icon(action === 'codex' ? 'chatgpt' : 'details')) : null;
}
function projectLinksMarkup(projectEntries, name) {
  return `<span>${html(name)}</span>${projectCodexMarkup(projectEntries, name)}${projectRepositoryMarkup(projectEntries, name)}`;
}
function projectCodexMarkup(projectEntries, name) {
  const task = projectTarget(projectEntries);
  if (!task?.projectOpenUrl) return '';
  return `<a class="project-codex-link" data-project-open="${html(task.projectOpenUrl)}" target="_blank" rel="noopener noreferrer" title="${html(`New chat in ${name} · ${instanceName(task)} · ${task.mainProjectFolder || task.projectFolder || task.cwd}`)}" aria-label="${html(`Open ${name} in Codex for a new chat`)}">${icon('chatgpt')}</a>`;
}
function projectRepositoryMarkup(projectEntries, name) {
  const urls = [...new Set(projectEntries.map(({ task }) => task.repositoryUrl).filter(Boolean))];
  return urls.map(url => `<a class="project-repo-link" href="${html(url)}" target="_blank" rel="noopener noreferrer" title="${html(`Open ${name} on GitHub · ${url}`)}" aria-label="${html(`Open ${name} repository on GitHub`)}">${icon('github')}</a>`).join('');
}
function bindProjectLinks(root) {
  root.querySelectorAll('[data-project-open]').forEach(link => bindOpenInCodex(link, link.dataset.projectOpen));
}
function toast(message, action) {
  clearTimeout(toastTimer);
  $('toast-text').textContent = message;
  $('toast-action').hidden = !action;
  undo = action;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; undo = null; }, action ? 10000 : 4500);
}
function statusMarkup(status, task) {
  const startedAt = task && runningStartedAt(task);
  const changedAt = task && status.kind !== 'progress' && activityChangedAt(task);
  const runtime = startedAt ? `<span class="running-time" data-running-start="${startedAt}" title="Elapsed time since this turn started">· ${formatRunningTime(startedAt, Date.now() + serverOffset)}</span>` : '';
  const age = changedAt ? `<span class="running-time activity-age" data-activity-at="${changedAt}" title="${html(new Date(changedAt).toLocaleString())}">· ${formatTimeAgo(changedAt, Date.now() + serverOffset)}</span>` : '';
  return `<span class="status ${status.kind}" title="${html(status.label)}">${status.kind === 'progress' ? '<span class="status-dot"></span>' : icon(status.icon)}<span class="status-label">${html(status.label)}</span>${runtime || age}</span>`;
}

function runningProgressMarkup(task) {
  const startedAt = runningStartedAt(task);
  if (!startedAt) return '';
  const { phase, percent } = runningProgress(startedAt, Date.now() + serverOffset);
  // The existing status and timer describe runtime to assistive technology.
  return `<div class="task-runtime" data-runtime-start="${startedAt}" data-runtime-phase="${phase}" style="--runtime-progress:${percent}%" aria-hidden="true"><div class="task-runtime-fill"></div></div>`;
}

function updateActivityTimes() {
  const now = Date.now() + serverOffset;
  document.querySelectorAll('[data-running-start], [data-activity-at]').forEach(element => {
    const text = `· ${element.dataset.activityAt ? formatTimeAgo(Number(element.dataset.activityAt), now) : formatRunningTime(Number(element.dataset.runningStart), now)}`;
    if (element.textContent !== text) element.textContent = text;
  });
  document.querySelectorAll('[data-runtime-start]').forEach(element => {
    const { phase, percent } = runningProgress(Number(element.dataset.runtimeStart), now);
    element.dataset.runtimePhase = phase;
    element.style.setProperty('--runtime-progress', `${percent}%`);
  });
}
function attentionMarkup(task, kind, status) {
  if (!status.attention) return '';
  const message = kind === 'todo'
    ? html(task.error || 'The dispatch could not be confirmed. Check Codex before retrying.')
    : `<strong>${html(status.label)}</strong>${/Waiting/.test(status.label)
      ? 'Open the chat in Codex to respond and continue this task.'
      : html(task.githubError || task.match || 'Review this task before continuing.')}`;
  return `<div class="attention-callout">${message}</div>`;
}
function timeMarkup(task) {
  const date = new Date((task.createdAt ?? task.updatedAt) * 1000);
  return Number.isNaN(date.getTime()) ? '<span>Saved task</span>'
    : `<time datetime="${date.toISOString()}" title="Created ${html(date.toLocaleString())}">${dates.format(date)}</time>`;
}
function autoResolveMarkup(task) {
  if (isDone(task) || task.later) return '';
  const auto = task.autoResolve;
  if (auto?.state !== 'pending') return '';
  const delayMs = auto.delayMs || 30000; // Preserve countdowns saved before configurable delays.
  return `<div class="auto-resolve-panel" data-auto-deadline="${html(auto.deadline)}" data-auto-delay="${html(delayMs)}"><div class="auto-resolve-row"><strong data-auto-label>Resolving in ${Math.max(0, Math.ceil((auto.deadline - (Date.now() + serverOffset)) / 1000))}s</strong><button class="auto-resolve-cancel" data-cancel-auto="${html(task.id)}" aria-label="Cancel auto-resolve: ${html(task.title)}" aria-busy="${pendingAutoCancel.has(task.id)}" ${pendingAutoCancel.has(task.id) ? 'disabled' : ''}>${pendingAutoCancel.has(task.id) ? 'Cancelling…' : 'Cancel'}</button></div><div class="auto-resolve-track" role="progressbar" aria-label="Automatic resolution countdown: ${html(task.title)}" aria-valuemin="0" aria-valuemax="${html(delayMs / 1000)}" aria-valuenow="0"><div class="auto-resolve-fill"></div></div><p>${auto.reason === 'merge' ? 'PR merged' : auto.reason === 'close' ? 'PR closed' : 'Quick answer'} · moves to Resolved when the bar fills</p></div>`;
}
function updateCountdowns() {
  document.querySelectorAll('[data-auto-deadline]').forEach(panel => {
    const delayMs = Number(panel.dataset.autoDelay);
    const remaining = Math.max(0, Math.min(delayMs, Number(panel.dataset.autoDeadline) - (Date.now() + serverOffset)));
    panel.querySelector('[data-auto-label]').textContent = remaining ? `Resolving in ${Math.ceil(remaining / 1000)}s` : 'Resolving…';
    panel.querySelector('.auto-resolve-fill').style.width = `${(1 - remaining / delayMs) * 100}%`;
    panel.querySelector('[role=progressbar]').setAttribute('aria-valuenow', ((delayMs - remaining) / 1000).toFixed(1));
  });
}
async function cancelAutoResolve(task) {
  if (pendingAutoCancel.has(task.id)) return;
  pendingAutoCancel.add(task.id);
  renderTasks(true);
  if (detailDialog.open) renderDetail();
  try {
    await request(`/api/tasks/${encodeURIComponent(task.id)}/cancel-auto-resolve`, post({ turnId: task.autoResolve.turnId }));
    await load();
    showError('action-error');
    toast('Auto-resolve cancelled. Task kept in Open.');
  } catch (error) { showError('action-error', error.message); await load(); }
  finally {
    pendingAutoCancel.delete(task.id);
    renderTasks(true);
    if (detailDialog.open) renderDetail();
    else [...document.querySelectorAll('[data-done]')].find(el => el.dataset.done === task.id && el.getClientRects().length)?.focus({ preventScroll: true });
  }
}
function terminalButton(entry, detail = false) {
  const { task, kind } = entry;
  const key = entryKey(entry);
  const button = document.createElement('button');
  button.className = detail ? 'btn quiet' : 'icon-btn';
  if (detail) button.id = 'detail-open-terminal';
  button.title = task.cwd || task.projectFolder ? `Open Terminal in ${task.cwd || task.projectFolder}` : 'Working directory unavailable';
  button.setAttribute('aria-label', `Open Terminal: ${task.title}`);
  button.disabled = !(task.cwd || task.projectFolder) || pendingTerminals.has(key);
  button.setAttribute('aria-busy', String(pendingTerminals.has(key)));
  button.innerHTML = `${icon('terminal')}${detail ? 'Open Terminal' : ''}`;
  button.addEventListener('click', async () => {
    if (pendingTerminals.has(key)) return;
    pendingTerminals.add(key);
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      await request(`/api/${kind === 'todo' ? 'todos' : 'tasks'}/${encodeURIComponent(task.id)}/open-terminal`, post({}));
      showError('action-error');
    } catch (error) { showError('action-error', error.message); toast(error.message); }
    finally {
      pendingTerminals.delete(key);
      button.disabled = false;
      button.removeAttribute('aria-busy');
      renderTasks(true);
      if (detailDialog.open) renderDetail();
    }
  });
  return button;
}
function taskAutoControl(task, location = 'card') {
  return createTaskAutoResolveControl(task, board.autoResolve, {
    location, busy: pendingAutoPreferences.has(task.id),
    onChange: enabled => void setTaskAutoResolve(task, enabled, location),
  });
}
async function setTaskAutoResolve(task, enabled, location) {
  if (pendingAutoPreferences.has(task.id)) return;
  pendingAutoPreferences.add(task.id);
  renderTasks(true);
  if (detailDialog.open) renderDetail();
  try {
    applyBoard(await request(`/api/tasks/${encodeURIComponent(task.id)}/auto-resolve`, post({ enabled })));
  } catch (error) { toast(error.message); }
  finally {
    pendingAutoPreferences.delete(task.id);
    renderTasks(true);
    if (detailDialog.open) renderDetail();
    document.querySelector(`[data-auto-task="${CSS.escape(task.id)}"][data-auto-location="${location}"]`)?.focus({ preventScroll: true });
  }
}
function card(entry) {
  const { task, kind, status } = entry;
  const key = entryKey(entry);
  const item = document.createElement('li');
  item.className = 'task-card';
  item.dataset.highlightKey = key;
  if (kind === 'todo' && task.threadId) item.dataset.motionAlias = `chat:${task.instanceId}-${task.threadId}`;
  const name = instanceName(task);
  const primary = taskClickActions(entry, cardClick.value).primary;
  const open = taskOpenControl(entry, primary, 'card-open', `<div class="card-context"><span class="instance"><span class="instance-letter">${html(name[0])}</span>${html(name)}</span></div>`, true);
  item.innerHTML = `<div class="card-title-row"><h3></h3></div><div class="card-footer">${statusMarkup(status, task)}</div>`;
  item.prepend(open);
  if (kind === 'chat') {
    item.dataset.dragTask = key;
    const topRow = document.createElement('div');
    topRow.className = 'card-top-row';
    open.replaceWith(topRow);
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'card-drag-handle';
    handle.title = 'Drag to move';
    handle.setAttribute('aria-label', `Move task: ${task.title}`);
    handle.setAttribute('aria-describedby', 'card-drag-help');
    handle.dataset.taskFocusKey = key;
    handle.dataset.taskFocusRole = 'drag';
    handle.innerHTML = '<svg class="grip-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="3" r="1.25"/><circle cx="11" cy="3" r="1.25"/><circle cx="5" cy="8" r="1.25"/><circle cx="11" cy="8" r="1.25"/><circle cx="5" cy="13" r="1.25"/><circle cx="11" cy="13" r="1.25"/></svg>';
    topRow.append(open, handle);
    item.setAttribute('role', 'group');
    item.setAttribute('aria-roledescription', 'draggable task');
    item.setAttribute('aria-describedby', 'card-drag-help');
    const titleId = `card-title-${encodeURIComponent(key)}`;
    item.querySelector('h3').id = titleId;
    item.setAttribute('aria-labelledby', titleId);
  }
  item.querySelector('h3').append(taskOpenControl(entry, primary, 'task-title-open task-markdown', renderTitle(task.title, { pending: task.titlePending }), true));
  const noteArea = noteControl(entry);
  noteArea.hidden = !task.note;
  item.querySelector('.card-title-row').after(noteArea);
  const footer = item.querySelector('.card-footer');
  const actions = document.createElement('div');
  actions.className = 'card-actions';
  const alternate = alternateTaskControl(entry);
  if (alternate) actions.append(alternate);
  actions.append(terminalButton(entry));
  if (kind === 'chat' || ['draft', 'uncertain'].includes(task.status)) {
    const rename = document.createElement('button');
    rename.className = 'icon-btn';
    rename.dataset.rename = key;
    rename.title = 'Rename task';
    rename.setAttribute('aria-label', `Rename task: ${task.title}`);
    rename.innerHTML = icon('rename');
    rename.addEventListener('click', () => openRename(entry, rename));
    item.querySelector('.card-title-row').append(rename);
  }
  const note = document.createElement('button');
  note.className = `icon-btn task-note-toggle${task.note ? ' has-note' : ''}`;
  note.dataset.note = key;
  note.title = task.note ? 'Edit note' : 'Add note';
  note.setAttribute('aria-label', `${note.title}: ${task.title}`);
  note.setAttribute('aria-expanded', 'false');
  note.innerHTML = icon(task.note ? 'note' : 'note-add');
  note.addEventListener('click', () => startTaskEdit(entry, 'note', noteArea.querySelector('.task-note'), note));
  item.querySelector('.card-title-row').append(note);
  if (task.pull) {
    const link = document.createElement('a');
    link.className = 'pr-number';
    link.href = task.pull.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `Open PR #${task.pull.number}: ${task.title}`);
    link.title = task.pullTitle || `Open PR #${task.pull.number}`;
    link.innerHTML = `${icon('pr')}#${html(task.pull.number)}`;
    footer.append(link);
  }
  if (status.attention) {
    const review = document.createElement('button');
    review.className = 'attention-strip';
    review.dataset.detail = key;
    review.setAttribute('aria-label', `Review task: ${task.title}`);
    review.innerHTML = `<span>${/approval/.test(status.label) ? 'Review request' : /input/.test(status.label) ? 'View question' : 'Review task'}</span>${icon('chevron')}`;
    item.append(review);
  }
  if (kind === 'todo') {
    const actions = document.createElement('div');
    actions.className = 'quick-send';
    actions.innerHTML = `<span>${task.status === 'draft' ? 'Saved to Todo' : html(task.status === 'sending' ? 'Dispatch in progress' : 'Chat dispatch')}</span><div class="todo-actions">${task.openUrl ? `<a class="todo-open icon-btn" target="_blank" rel="noopener noreferrer" aria-label="Open in ${html(name)}: ${html(task.title)}">${icon('chatgpt')}</a>` : ''}${['draft', 'uncertain'].includes(task.status) ? `<button class="send-btn" data-todo-action="send" data-id="${html(task.id)}" aria-busy="${pendingTodos.has(task.id)}" ${pendingTodos.has(task.id) ? 'disabled' : ''} aria-label="${task.status === 'uncertain' ? 'Retry send' : 'Send to Codex'}: ${html(task.title)}">${icon(task.status === 'uncertain' ? 'undo' : 'send')}${task.status === 'uncertain' ? 'Retry send' : 'Send to Codex'}</button>` : ''}</div>`;
    if (task.openUrl) bindOpenInCodex(actions.querySelector('.todo-open'), task.openUrl);
    item.append(actions);
  }
  if (kind === 'chat') {
    const separator = document.createElement('span');
    separator.className = 'card-action-separator';
    separator.setAttribute('role', 'separator');
    separator.setAttribute('aria-orientation', 'vertical');
    actions.append(separator);
    if (!isDone(task)) {
      const later = document.createElement('button');
      const label = task.later ? 'Move to Open' : 'Move to On Hold';
      later.className = 'icon-btn';
      later.dataset.later = task.id;
      later.title = label;
      later.setAttribute('aria-label', `${label}: ${task.title}`);
      later.innerHTML = icon(task.later ? 'undo' : 'clock');
      later.addEventListener('click', () => void markLater(task, !task.later, later));
      actions.append(later);
    }
    {
      const done = document.createElement('button');
      const label = isDone(task) ? 'Move to Open' : 'Mark as resolved';
      done.className = 'icon-btn mark-done-button';
      done.dataset.done = task.id;
      done.title = label;
      done.setAttribute('aria-label', `${label}: ${task.title}`);
      done.innerHTML = icon(isDone(task) ? 'undo' : 'check');
      done.addEventListener('click', () => void markDone(task, !isDone(task), done));
      actions.append(done);
    }
  }
  if (actions.childElementCount) footer.append(actions);
  if (kind === 'chat') {
    setupCardMoreActions(item, task, isDone(task) ? null : taskAutoControl(task));
    item.insertAdjacentHTML('beforeend', autoResolveMarkup(task));
    appendTaskMoveError(item, task);
    renderTaskPending(item, pendingDone.get(task.id));
    item.insertAdjacentHTML('beforeend', runningProgressMarkup(task));
  }
  return item;
}
function renderLane(lane, visible) {
  const list = $(lane === 'todo' ? 'todo-items' : lane);
  const laneEntries = visible.filter(e => e.lane === lane);
  const groups = groupProjects(laneEntries).map(project => {
    const collapseKey = JSON.stringify([lane, project.key]);
    const collapsed = projectCollapsed(collapseKey);
    const group = document.createElement('li');
    group.className = `group${collapsed ? ' project-collapsed' : ''}`;
    group.dataset.renderKey = project.key;
    group.dataset.renderChildren = '';
    const heading = document.createElement('h3');
    heading.className = 'group-header';
    heading.title = project.key;
    const cardsId = `project-tasks-${encodeURIComponent(collapseKey)}`;
    heading.innerHTML = `<button class="project-collapse" data-project-collapse="${html(collapseKey)}" data-project-name="${html(project.name)}" aria-expanded="${!collapsed}" aria-controls="${html(cardsId)}" aria-label="${html(`${collapsed ? 'Expand' : 'Collapse'} ${project.name}`)}">${icon('chevron')}</button>${icon('folder')}${projectLinksMarkup(project.entries, project.name)}<small>${project.entries.length}</small>`;
    bindProjectLinks(heading);
    const cards = document.createElement('ul');
    cards.className = 'project-tasks';
    cards.id = cardsId;
    cards.dataset.renderChildren = '';
    if (lane === 'open') {
      cards.append(...groupOpenStatuses(project.entries).map(status => {
        const section = document.createElement('li');
        section.className = 'status-group';
        section.dataset.renderKey = status.key;
        section.dataset.renderChildren = '';
        const title = document.createElement('h4');
        title.className = 'status-group-header';
        title.textContent = `${status.name} · ${status.entries.length}`;
        const tasks = document.createElement('ul');
        tasks.dataset.renderChildren = '';
        tasks.setAttribute('aria-label', `${project.name}: ${status.name}`);
        tasks.append(...status.entries.map(card));
        section.append(title, tasks);
        return section;
      }));
    } else cards.append(...project.entries.map(card));
    const content = document.createElement('div');
    content.className = 'project-content';
    content.dataset.renderChildren = '';
    content.append(cards);
    group.append(heading, content);
    return group;
  });
  if (!groups.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = !board ? 'Connecting to Codex…' : attentionOnly ? 'No tasks need attention here.'
      : $('search').value || selectedProject || $('instance-filter').value || statusFilter.active ? 'No matching tasks. Try changing your filters.'
      : lane === 'later' ? 'Tasks you want to revisit will appear here.' : lane === 'todo' ? 'Your next idea starts here.' : lane === 'open' ? 'Active chats will appear here.' : 'Completed chats will appear here.';
    groups.push(empty);
  }
  reconcileTaskList(list, groups, taskTextUpdates.update);
  $(`${lane}-count`).textContent = laneEntries.length;
}
// Keep motion separate from status highlights and from the interactive destination card.
function clearCardMotion() {
  for (const cleanup of cardMotion) cleanup();
  cardMotion.clear();
}
function captureCardPositions() {
  const positions = new Map();
  if (reducedMotion.matches || $('board').hidden) return positions;
  let index = 0;
  for (const element of $('board').querySelectorAll('.task-card')) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const position = { rect, element, lane: element.closest('.lane').id, parent: element.parentElement, index: index++ };
    positions.set(element.dataset.highlightKey, position);
    if (element.dataset.motionAlias) positions.set(element.dataset.motionAlias, position);
  }
  return positions;
}
function animateCardPositions(before) {
  if (reducedMotion.matches || $('board').hidden || !before.size) {
    clearCardMotion();
    return;
  }
  const elements = [...$('board').querySelectorAll('.task-card')]
    .filter(element => {
      const rect = element.getBoundingClientRect();
      return rect.width && rect.height;
    });
  // Rectangles include in-flight transforms and temporary layout shifts. Only
  // a change in card order or grouping should start another movement animation.
  const layoutChanged = new Set(before.values()).size !== elements.length || elements.some((element, index) => {
    const previous = before.get(element.dataset.highlightKey);
    return !previous || previous.index !== index || previous.parent !== element.parentElement
      || previous.lane !== element.closest('.lane').id;
  });
  if (!layoutChanged) return;
  clearCardMotion();
  const play = (element, frames, duration, ghost) => {
    const animation = element.animate(frames, { duration, easing: 'cubic-bezier(.22,1,.36,1)' });
    const cleanup = () => { animation.cancel(); ghost?.remove(); cardMotion.delete(cleanup); };
    cardMotion.add(cleanup);
    animation.onfinish = cleanup;
  };
  for (const element of $('board').querySelectorAll('.task-card')) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const previous = before.get(element.dataset.highlightKey);
    if (!previous) {
      play(element, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 280);
      continue;
    }
    const dx = previous.rect.left - rect.left, dy = previous.rect.top - rect.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    if (previous.lane === element.closest('.lane').id) {
      play(element, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], 380);
      continue;
    }
    const ghost = previous.element.cloneNode(true);
    ghost.classList.add('card-motion-ghost');
    ghost.classList.remove('task-highlight-complete', 'task-highlight-attention');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    Object.assign(ghost.style, { left: `${previous.rect.left}px`, top: `${previous.rect.top}px`,
      width: `${previous.rect.width}px`, height: `${previous.rect.height}px` });
    document.body.append(ghost);
    play(element, [{ opacity: 0, offset: 0 }, { opacity: 0, offset: .7 }, { opacity: 1, offset: 1 }], 520);
    play(ghost, [
      { transform: 'translate(0,0)', opacity: 1 },
      { transform: `translate(${-dx * .5}px,${-dy * .5 - 18}px) scale(1.025)`, opacity: 1, offset: .45 },
      { transform: `translate(${-dx}px,${-dy}px) scale(${rect.width / previous.rect.width},${rect.height / previous.rect.height})`, opacity: 0 },
    ], 520, ghost);
  }
}
function clearTaskFilters() {
  selectedProject = ''; attentionOnly = false;
  $('search').value = ''; $('instance-filter').value = ''; todayFilter.checked = false;
  statusFilter.reset();
  $('search').focus();
}
function renderTasks(force = false) {
  updatePendingTaskStates();
  if (isTaskEditing() || cardDragging) return;
  const all = entries();
  const key = JSON.stringify([all, board?.autoResolve?.enabled, filters(), view, mobileLane, cardClick.value, [...pendingTodos], [...pendingDone], new Date().toDateString()]);
  if (!force && key === renderedKey) return;
  renderedKey = key;
  const nextMotionContext = JSON.stringify([filters(), view, mobileLane]);
  const positions = nextMotionContext === motionContext ? captureCardPositions() : new Map();
  motionContext = nextMotionContext;
  const restoreTaskFocus = preserveTaskFocus(document.activeElement);
  const restoreMoreActions = preserveCardMoreActions();
  const visible = filterEntries(all, filters());
  statusFilter.update(filterEntries(all, filters({ statuses: null })), visible.length);
  const base = filterEntries(all, filters({ project: '', attention: false }));
  const sidebarEntries = filterEntries(all, filters({ project: '' }));
  const attentionCount = filterEntries(all, filters({ attention: true })).length;
  $('all-count').textContent = base.length;
  $('nav-attention-count').textContent = base.filter(e => e.status.attention).length;
  $('attention-count').textContent = `${attentionCount} ${attentionCount === 1 ? 'task' : 'tasks'}`;
  $('attention-count').nextSibling.textContent = attentionCount === 1 ? ' needs your attention' : ' need your attention';
  $('attention-filter').setAttribute('aria-pressed', String(attentionOnly));
  $('attention-filter').hidden = attentionCount === 0;
  for (const [id, current] of [['all-projects', !selectedProject && !attentionOnly], ['nav-attention', !selectedProject && attentionOnly]]) {
    $(id).classList.toggle('active', current);
    if (current) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
  }
  $('project-nav').innerHTML = groupProjects(all).map(project => `<div class="nav-item ${selectedProject === project.key ? 'active' : ''}"><button class="project-select" data-project="${html(project.key)}" title="${html(project.name)} (${html(project.key)})" aria-label="${html(project.name)}" ${selectedProject === project.key ? 'aria-current="page"' : ''}><span class="project-mark"></span><span class="project-name">${html(project.name)}</span></button>${projectCodexMarkup(project.entries, project.name)}${projectRepositoryMarkup(project.entries, project.name)}<span class="count">${sidebarEntries.filter(e => projectKey(e.task) === project.key).length}</span></div>`).join('');
  bindProjectLinks($('project-nav'));
  const currentProject = groupProjects(all).find(p => p.key === selectedProject);
  $('page-title').innerHTML = currentProject ? projectLinksMarkup(currentProject.entries, currentProject.name) : 'Task board';
  bindProjectLinks($('page-title'));
  $('breadcrumb').textContent = currentProject?.name || (attentionOnly ? 'Needs attention' : 'All tasks');
  const target = projectTarget(currentProject?.entries || []);
  const folder = target?.mainProjectFolder || target?.projectFolder || target?.cwd;
  $('project-folder').hidden = !selectedProject || !folder;
  $('project-folder').textContent = folder || '';
  $('project-folder').title = folder || '';
  for (const lane of Object.keys(laneNames)) renderLane(lane, visible);
  $('mobile-lanes').innerHTML = Object.entries(laneNames).map(([lane, name]) => `<button role="tab" aria-selected="${mobileLane === lane}" aria-controls="lane-${lane}" tabindex="${mobileLane === lane ? 0 : -1}" data-lane="${lane}">${name}<span class="lane-count">${visible.filter(e => e.lane === lane).length}</span></button>`).join('');
  for (const lane of Object.keys(laneNames)) $(`lane-${lane}`).classList.toggle('mobile-active', lane === mobileLane);
  for (const lane of ['open', 'later']) {
    const tasks = columnTasks(visible, lane);
    const button = $('bulk-done-' + lane);
    button.hidden = tasks.length === 0;
    button.disabled = tasks.some(task => pendingDone.has(task.id));
    button.setAttribute('aria-busy', String(button.disabled));
    const label = `Mark all ${tasks.length} visible ${laneNames[lane]} tasks as done`;
    button.title = label;
    button.setAttribute('aria-label', label);
  }
  columnCollapse.update(visible);
  $('column-layout').hidden = view !== 'board';
  $('display-settings').hidden = view !== 'board';
  const noStatusMatches = statusFilter.active && board && visible.length === 0;
  $('status-no-results').hidden = !noStatusMatches;
  $('board').hidden = view !== 'board' || noStatusMatches;
  $('mobile-lanes').hidden = view !== 'board' || noStatusMatches;
  $('list-view').hidden = view !== 'list' || noStatusMatches;
  $('board-view-button').setAttribute('aria-pressed', String(view === 'board'));
  $('list-view-button').setAttribute('aria-pressed', String(view === 'list'));
  $('list-view').innerHTML = `<div class="list-head"><span>Task</span><span>Project</span><span>Activity</span><span class="list-instance">Instance</span></div>${visible.map(entry => `<div class="list-entry"><div class="list-row"><span class="list-task-slot"></span><span class="list-project">${projectLinksMarkup([entry], projectLabel(entry.task))}</span>${statusMarkup(entry.status, entry.task)}<span class="list-instance">${html(instanceName(entry.task))}</span></div>${entry.kind === 'chat' ? autoResolveMarkup(entry.task) : ''}</div>`).join('') || '<div class="empty">No matching tasks. Change your filters to see more.</div>'}`;
  bindProjectLinks($('list-view'));
  $('list-view').querySelectorAll('.list-entry').forEach((row, index) => {
    const actions = document.createElement('div');
    actions.className = 'list-task-row';
    const taskRow = row.querySelector('.list-row');
    const entry = visible[index];
    row.dataset.taskPendingKey = entryKey(entry);
    const open = taskOpenControl(entry, taskClickActions(entry, cardClick.value).primary, 'list-task', `<span class="lane-symbol ${entry.lane}">${entry.lane === 'resolved' ? icon('resolved') : ''}</span><span><strong class="task-markdown">${renderTitle(entry.task.title, { pending: entry.task.titlePending })}</strong><small>${laneNames[entry.lane]}${entry.task.pull ? ` · PR #${html(entry.task.pull.number)}` : ''}</small></span>`, true);
    row.querySelector('.list-task-slot').replaceWith(open);
    taskRow.addEventListener('click', event => {
      if (!event.target.closest('a, button')) open.click();
    });
    taskRow.before(actions);
    actions.append(taskRow);
    const alternate = alternateTaskControl(entry);
    if (alternate) actions.append(alternate);
    actions.append(terminalButton(entry));
    if (entry.kind === 'chat' && !isDone(entry.task)) actions.append(taskAutoControl(entry.task, 'list'));
    if (entry.kind === 'chat') appendTaskMoveError(row, entry.task);
  });
  updatePendingTaskStates();
  applyTaskHighlights();
  updateCountdowns();
  animateCardPositions(positions);
  const projectCount = new Set(visible.map(e => projectKey(e.task))).size;
  $('task-total').textContent = `${visible.length} ${visible.length === 1 ? 'task' : 'tasks'}${projectCount > 1 ? ` across ${projectCount} projects` : ''}`;
  restoreTaskFocus();
  restoreMoreActions();
}
function applyTaskHighlights() {
  for (const element of document.querySelectorAll('.task-card, .list-row')) {
    const key = element.dataset.highlightKey || element.dataset.detail;
    const state = taskHighlights.get(key);
    const elapsed = state ? performance.now() - state.startedAt : highlightDuration;
    const active = elapsed < highlightDuration;
    if (active && element.dataset.highlightStartedAt === String(state.startedAt)) continue;
    element.classList.remove('task-highlight-complete', 'task-highlight-attention');
    if (active) void element.offsetWidth;
    element.dataset.highlightStartedAt = active ? String(state.startedAt) : '';
    element.classList.toggle('task-highlight-complete', active && state.kind === 'complete');
    element.classList.toggle('task-highlight-attention', active && state.kind === 'attention');
    if (active) element.style.animationDelay = `-${elapsed}ms`;
    else element.style.removeProperty('animation-delay');
  }
}
function applyBoard(data) {
  const autoResolveDefaultChanged = board?.autoResolve?.enabled !== data.autoResolve?.enabled;
  const previousEntries = new Map(entries().map(entry => [entryKey(entry), entry]));
  for (const entry of boardEntries(data)) {
    const key = entryKey(entry);
    const previous = previousEntries.get(key);
    const highlight = taskHighlight(previous, entry);
    if (highlight) {
      clearTimeout(taskHighlights.get(key)?.timer);
      const state = { kind: highlight, startedAt: performance.now() };
      state.timer = setTimeout(() => {
        taskHighlights.delete(key);
        applyTaskHighlights();
      }, highlightDuration);
      taskHighlights.set(key, state);
    } else if (previous && (previous.status.attention !== entry.status.attention ||
        previous.task.codexStatus !== entry.task.codexStatus)) {
      clearTimeout(taskHighlights.get(key)?.timer);
      taskHighlights.delete(key);
    }
  }
  const newlyResolved = data.tasks.filter(task => task.autoResolve?.state === 'resolved' &&
    board?.tasks.some(previous => previous.id === task.id && previous.autoResolve?.state === 'pending' &&
      previous.autoResolve.turnId === task.autoResolve.turnId));
  columnCollapse.receive(data.columnLayout);
  board = data;
  serverOffset = Number.isFinite(data.serverNow) ? data.serverNow - Date.now() : 0;
  if (newlyResolved.length === 1) toast('Quick task automatically moved to Resolved.', () => void markDone(newlyResolved[0], false));
  else if (newlyResolved.length > 1) toast(`${newlyResolved.length} quick tasks automatically moved to Resolved.`);
  if (selectedProject && !entries().some(entry => projectKey(entry.task) === selectedProject)) selectedProject = '';
  const instance = $('instance-filter').value;
  $('instance-filter').replaceChildren(new Option('All instances', ''), ...board.instances.map(i => new Option(i.name, i.id)));
  $('instance-filter').value = board.instances.some(i => i.id === instance) ? instance : '';
  syncStatus.update(board);
  $('load-more').hidden = !board.hasMore;
  showError('issues', Object.values(board.sources || {}).filter(Boolean).join(' '));
  $('instance-summary').innerHTML = board.instances.map(i => `<div class="row"><i class="online ${i.enabled ? '' : 'paused'}"></i><span>${html(i.name)}</span><span>${i.enabled ? 'Sync on' : 'Paused'}</span></div>`).join('');
  todoUI.render(board);
  document.querySelectorAll('[data-new]').forEach(button => button.disabled = $('new-todo').disabled);
  renderTasks();
  if (detailDialog.open && selected) {
    const updated = entries().find(e => entryKey(e) === entryKey(selected))
      || (selected.kind === 'todo' && selected.task.threadId && entries().find(e => e.kind === 'chat' && e.task.id === `${selected.task.instanceId}-${selected.task.threadId}`));
    if (!updated) { detailDialog.close(); return; }
    if (autoResolveDefaultChanged || JSON.stringify(updated) !== JSON.stringify(selected)) { selected = updated; renderDetail(); }
  }
}
const load = () => feed.load();
function openEditor(task, trigger, suggestedUrl) {
  editing = { task, trigger };
  $('dialog-title').textContent = task.pull ? 'Change pull request' : 'Link a pull request';
  $('dialog-task').textContent = task.title;
  $('pull-url').value = suggestedUrl || task.pull?.url || '';
  $('auto-link').hidden = !task.pull;
  showError('link-error');
  dialog.showModal();
  $('pull-url').focus();
}
async function saveLink(url) {
  const task = editing.task;
  const buttons = [...$('link-form').querySelectorAll('button')];
  buttons.forEach(button => button.disabled = true);
  $('link-form').setAttribute('aria-busy', 'true');
  showError('link-error');
  try {
    await request(`/api/tasks/${encodeURIComponent(task.id)}/pull`, post({ url }));
    dialog.close();
    await load();
    toast(url ? 'PR link saved.' : 'Automatic PR matching enabled.');
  } catch (error) { showError('link-error', error.message); }
  finally { buttons.forEach(button => button.disabled = false); $('link-form').removeAttribute('aria-busy'); }
}
for (const lane of ['open', 'later']) {
  $('bulk-done-' + lane).addEventListener('click', () => {
    const tasks = columnTasks(filterEntries(entries(), filters()), lane);
    void markColumnDone(tasks);
  });
}
async function markColumnDone(tasks, restoring = false) {
  if (!tasks.length || tasks.some(task => pendingDone.has(task.id))) return;
  const destination = task => restoring ? (task.later ? 'later' : 'open') : 'resolved';
  tasks.forEach(task => beginTaskMove(task, destination(task)));
  renderTasks(true);
  if (detailDialog.open) renderDetail();
  try {
    const result = await runTaskBatch(tasks, async task => {
      await request(`/api/tasks/${encodeURIComponent(task.id)}/done`, post({ done: !restoring }));
      if (restoring && task.later) {
        await request(`/api/tasks/${encodeURIComponent(task.id)}/later`, post({ later: true }));
      }
    });
    const count = result.succeeded.length;
    for (const { task } of result.failed) taskMoveErrors.set(task.id, { lane: destination(task) });
    const message = `${count} ${count === 1 ? 'task' : 'tasks'} ${restoring ? 'restored' : 'marked as done'}.`;
    showError('action-error', result.failed.length ? `${result.failed.length} tasks could not be ${restoring ? 'restored' : 'marked as done'}. ${result.failed[0].error.message}` : undefined);
    toast(message, !restoring && count ? () => void markColumnDone(result.succeeded, true) : undefined);
    await load();
  } catch (error) { showError('action-error', error.message); }
  finally {
    tasks.forEach(task => pendingDone.delete(task.id));
    renderTasks(true);
    if (detailDialog.open) renderDetail();
    if (document.activeElement?.hidden) $('lane-open').querySelector('.column-toggle').focus({ preventScroll: true });
  }
}
function beginTaskMove(task, lane) {
  pendingDone.set(task.id, { lane, startedAt: Date.now() });
  taskMoveErrors.delete(task.id);
  $('task-action-status').textContent = lane === 'resolved' ? `Resolving ${task.title}. Card actions are temporarily disabled.`
    : `Moving ${task.title} to ${laneNames[lane]}. Card actions are temporarily disabled.`;
}
function appendTaskMoveError(root, task) {
  const error = taskMoveErrors.get(task.id);
  if (!error) return;
  const message = document.createElement('div');
  message.className = 'task-move-error';
  message.setAttribute('role', 'alert');
  const label = document.createElement('span');
  label.textContent = error.lane === 'resolved' ? 'Couldn’t resolve this task.' : 'Couldn’t move this task.';
  const retry = document.createElement('button');
  retry.className = 'task-move-retry';
  retry.textContent = 'Try again';
  retry.addEventListener('click', () => void moveTask(task, error.lane));
  message.append(label, retry);
  root.append(message);
}
function updatePendingTaskStates() {
  for (const root of document.querySelectorAll('#board .task-card, #list-view .list-entry')) {
    const key = root.dataset.highlightKey || root.dataset.taskPendingKey;
    renderTaskPending(root, key?.startsWith('chat:') ? pendingDone.get(key.slice(5)) : undefined);
  }
  if (selected) {
    const pending = selected.kind === 'chat' ? pendingDone.get(selected.task.id) : undefined;
    renderTaskPending($('detail-body'), pending);
    renderTaskPending($('detail-actions'), pending);
  }
}
async function moveTask(task, lane, focusRole) {
  if (pendingDone.has(task.id)) return;
  const previous = entries().find(entry => entry.kind === 'chat' && entry.task.id === task.id)?.lane;
  if (!previous || previous === lane) return;
  beginTaskMove(task, lane);
  renderTasks(true);
  if (detailDialog.open) renderDetail();
  try {
    await request(`/api/tasks/${encodeURIComponent(task.id)}/${lane === 'later' ? 'later' : 'done'}`,
      post(lane === 'later' ? { later: true } : { done: lane === 'resolved' }));
    showError('action-error');
    await load();
    toast(`Moved to ${laneNames[lane]}.`, () => moveTask(task, previous, focusRole));
  } catch (error) { taskMoveErrors.set(task.id, { lane }); showError('action-error', error.message); toast(error.message); }
  finally {
    const restoreFocus = focusRole && (document.activeElement === document.body
      || document.activeElement?.closest('.task-card')?.dataset.highlightKey === `chat:${task.id}`);
    pendingDone.delete(task.id);
    renderTasks(true);
    if (detailDialog.open) renderDetail();
    if (restoreFocus) {
      const attribute = focusRole === 'drag' ? 'dragTask' : focusRole;
      const key = focusRole === 'drag' ? `chat:${task.id}` : task.id;
      const control = [...$('board').querySelectorAll('button, [data-drag-task]')].find(el => el.dataset[attribute] === key && el.getClientRects().length);
      const currentLane = entries().find(entry => entry.kind === 'chat' && entry.task.id === task.id)?.lane;
      const more = focusRole === 'later' && [...$('board').querySelectorAll('.task-card')].find(card => card.dataset.highlightKey === `chat:${task.id}`)?.querySelector('.card-more-trigger');
      (more || (focusRole === 'drag' ? control?.querySelector('.card-drag-handle') : control) || $(`lane-${currentLane}`)?.querySelector('.column-toggle'))?.focus({ preventScroll: true });
    }
  }
}
const markDone = (task, done, trigger) => moveTask(task, done ? 'resolved' : 'open', trigger ? 'done' : undefined);
const markLater = (task, later, trigger) => moveTask(task, later ? 'later' : 'open', trigger ? 'later' : undefined);
async function actTodo(todo, operation) {
  if (pendingTodos.has(todo.id)) return;
  pendingTodos.add(todo.id);
  renderTasks();
  if (detailDialog.open) renderDetail();
  try {
    const success = await todoUI.act(todo, operation);
    if (success) {
      if (operation === 'remove' && selected?.task.id === todo.id) detailDialog.close();
      toast(operation === 'remove' ? 'Task removed.' : 'Sending task to Codex…');
    } else if (detailDialog.open) toast($('todo-error').textContent);
  } finally { pendingTodos.delete(todo.id); renderTasks(); if (detailDialog.open) renderDetail(); }
}
function openDetail(key) {
  if (isTaskEditing()) return;
  selected = entries().find(entry => entryKey(entry) === key);
  if (!selected) return;
  detailTab = 'prompt';
  renderDetail();
  detailDialog.showModal();
  void loadDetail();
}
function startTaskEdit(entry, field, target, trigger) {
  if (field === 'note' && !isTaskEditing()) {
    target.closest('.task-note-area').hidden = false;
    target.closest('.task-card')?.querySelector('[data-note]')?.setAttribute('aria-expanded', 'true');
  }
  editTaskField({ entry, field, target, trigger, request, apply: applyBoard,
    refresh: () => { renderTasks(true); if (detailDialog.open) renderDetail(); } });
}
function openRename(entry, trigger) {
  const target = trigger.closest('.card-title-row, .detail-title-row').querySelector('h3, h2');
  startTaskEdit(entry, 'title', target, trigger);
}
function noteControl(entry) {
  const area = document.createElement('div'); area.className = 'task-note-area';
  const note = document.createElement('div'); note.className = entry.task.note ? 'task-note task-markdown' : 'task-note task-note-empty';
  note.tabIndex = 0;
  note.setAttribute('role', 'button');
  if (entry.task.note) note.innerHTML = renderNote(entry.task.note);
  else note.innerHTML = `${icon('plus')}<span>Add note</span>`;
  note.setAttribute('aria-label', `${entry.task.note ? 'Edit' : 'Add'} note: ${entry.task.title}`);
  note.addEventListener('click', event => {
    if (!event.target.closest('a')) startTaskEdit(entry, 'note', note, note);
  });
  note.addEventListener('keydown', event => {
    if (event.target === note && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      startTaskEdit(entry, 'note', note, note);
    }
  });
  area.append(note);
  if (entry.task.note) {
    const more = document.createElement('button'); more.className = 'task-note-more'; more.textContent = 'Show more';
    more.hidden = true;
    more.setAttribute('aria-expanded', 'false');
    more.addEventListener('click', () => { const expanded = area.classList.toggle('expanded'); more.textContent = expanded ? 'Show less' : 'Show more'; more.setAttribute('aria-expanded', String(expanded)); });
    area.append(more);
    requestAnimationFrame(() => {
      const measure = () => { more.hidden = note.scrollHeight <= note.clientHeight + 1; };
      const animations = note.getAnimations?.() || [];
      if (animations.length) Promise.allSettled(animations.map(animation => animation.finished)).then(measure);
      else measure();
    });
  }
  return area;
}
function renderDetail() {
  if (isTaskEditing()) return;
  if (!selected) return;
  const { task, kind, lane, status } = selected;
  const focusId = detailDialog.contains(document.activeElement) ? document.activeElement.id : '';
  $('detail-body').innerHTML = `<div class="drawer-meta"><span class="project-mark"></span>${html(projectLabel(task))}${icon('chevron')}<span>${laneNames[lane]}</span></div><div class="detail-title-row"><h2 id="detail-title" class="task-markdown">${renderTitle(task.title, { pending: task.titlePending })}</h2></div><div class="detail-state">${statusMarkup(status, task)}${timeMarkup(task)}</div>${attentionMarkup(task, kind, status)}${kind === 'chat' ? autoResolveMarkup(task) : ''}<div class="detail-tabs" role="tablist" aria-label="Task content"><button role="tab" id="prompt-tab" data-detail-tab="prompt" aria-selected="${detailTab === 'prompt'}" tabindex="${detailTab === 'prompt' ? 0 : -1}" aria-controls="detail-content">Details</button>${kind === 'chat' ? `<button role="tab" id="chat-tab" data-detail-tab="chat" aria-selected="${detailTab === 'chat'}" tabindex="${detailTab === 'chat' ? 0 : -1}" aria-controls="detail-content">Read chat</button>` : ''}</div><div id="detail-content" role="tabpanel" aria-labelledby="${detailTab}-tab"></div><section class="detail-section"><h3>Details</h3><div class="property"><span>Codex instance</span><strong>${html(instanceName(task))}</strong></div><div class="property"><span>Project</span><strong>${html(projectLabel(task))}</strong></div>${task.projectFolder || task.cwd ? `<div class="property"><span>Folder</span><strong>${html(task.projectFolder || task.cwd)}</strong></div>` : ''}${task.branch ? `<div class="property"><span>Branch</span><strong>${html(task.branch)}</strong></div>` : ''}${kind === 'chat' ? `<div class="property"><span>Pull request</span><button class="link-control" id="detail-link-pr">${icon(task.pull ? 'pr' : 'link')}${task.pull ? `#${html(task.pull.number)} · Change PR` : 'Link a pull request'}</button></div>${task.pull ? `<div class="property"><span>PR status</span><a href="${html(task.pull.url)}" target="_blank" rel="noopener noreferrer" class="link-control">${html(task.pullState || 'Checking…')}${icon('open')}</a></div>` : ''}` : ''}</section>`;
  $('detail-body').querySelector('.detail-title-row').after(noteControl(selected));
  if (kind === 'chat' && !isDone(task)) $('detail-body').querySelector('.detail-state').append(taskAutoControl(task, 'detail'));
  if (kind === 'chat') appendPullSuggestions($('detail-body'), task, (suggestion, trigger) => openEditor(task, trigger, suggestion.url));
  const actions = $('detail-actions');
  $('detail-body').querySelector('.drawer-meta').innerHTML = `<span class="project-mark"></span>${projectLinksMarkup([selected], projectLabel(task))}${icon('chevron')}<span>${laneNames[lane]}</span>`;
  const projectProperty = [...$('detail-body').querySelectorAll('.property')].find(property => property.firstElementChild.textContent === 'Project');
  projectProperty.querySelector('strong').innerHTML = projectLinksMarkup([selected], projectLabel(task));
  bindProjectLinks($('detail-body'));
  actions.replaceChildren();
  actions.append(terminalButton(selected, true));
  if (kind === 'chat' || ['draft', 'uncertain'].includes(task.status)) {
    const rename = document.createElement('button');
    rename.className = 'icon-btn'; rename.id = 'detail-rename'; rename.innerHTML = icon('rename'); rename.title = 'Rename task'; rename.setAttribute('aria-label', 'Rename task');
    rename.addEventListener('click', () => openRename(selected, rename));
    $('detail-body').querySelector('.detail-title-row').append(rename);
  }
  if (kind === 'todo') {
    if (task.status !== 'sending') {
      const remove = document.createElement('button');
      remove.className = 'btn quiet danger'; remove.textContent = 'Remove task'; remove.id = 'detail-remove';
      remove.disabled = pendingTodos.has(task.id);
      remove.setAttribute('aria-busy', String(remove.disabled));
      remove.addEventListener('click', () => void actTodo(task, 'remove')); actions.append(remove);
    }
    if (['draft', 'uncertain'].includes(task.status)) {
      const send = document.createElement('button');
      send.id = 'detail-send'; send.className = 'btn primary'; send.disabled = pendingTodos.has(task.id);
      send.setAttribute('aria-busy', String(send.disabled));
      send.innerHTML = `${icon(task.status === 'uncertain' ? 'undo' : 'send')}${task.status === 'uncertain' ? 'Retry send' : 'Send to Codex'}`;
      send.addEventListener('click', () => void actTodo(task, 'send')); actions.append(send);
    }
  } else {
    if (!isDone(task)) {
      const later = document.createElement('button');
      later.id = 'detail-later'; later.className = 'btn quiet';
      later.innerHTML = `${icon(task.later ? 'undo' : 'clock')}${task.later ? 'Move to Open' : 'Move to On Hold'}`;
      later.addEventListener('click', () => void markLater(task, !task.later));
      actions.append(later);
    }
    const done = document.createElement('button');
    done.id = 'detail-done'; done.className = 'btn';
    done.innerHTML = `${icon(isDone(task) ? 'undo' : 'check')}${isDone(task) ? 'Move to Open' : 'Mark resolved'}`;
    done.addEventListener('click', () => void markDone(task, !isDone(task))); actions.append(done);
  }
  if (task.openUrl) {
    const open = document.createElement('a');
    open.className = 'btn primary'; open.id = 'detail-open-codex'; open.target = '_blank'; open.rel = 'noopener noreferrer';
    open.innerHTML = `Open in Codex${icon('chatgpt')}`; bindOpenInCodex(open, task.openUrl); actions.append(open);
  }
  renderDetailContent();
  updateCountdowns();
  if (kind === 'chat') appendTaskMoveError($('detail-body'), task);
  renderTaskPending($('detail-body'), kind === 'chat' ? pendingDone.get(task.id) : undefined);
  renderTaskPending(actions, kind === 'chat' ? pendingDone.get(task.id) : undefined);
  if (focusId) $(focusId)?.focus({ preventScroll: true });
}
function renderDetailContent() {
  if (!selected || !$('detail-content')) return;
  const state = detailData.get(entryKey(selected));
  const content = $('detail-content');
  content.setAttribute('aria-busy', String(Boolean(state?.loading)));
  const { task, kind } = selected;
  if (state?.error) { content.innerHTML = `<p class="form-error" role="alert">${html(state.error)}</p><button class="btn" id="detail-retry">Try again</button>`; return; }
  if (!state?.data) { content.innerHTML = '<p class="prompt-content" role="status">Loading task content…</p>'; return; }
  if (detailTab === 'prompt') {
    const text = kind === 'todo' ? state.data.prompt : [...state.data.messages].reverse().find(m => m.role === 'You')?.text;
    content.innerHTML = `<h3 class="content-label">${kind === 'todo' ? 'Prompt' : 'Latest saved request'}</h3><p class="prompt-content">${html(text || 'No saved request was found.')}</p>`;
  } else {
    content.innerHTML = `<div class="chat-controls"><a class="link-control" href="/chats/${encodeURIComponent(task.id)}" target="_blank" rel="noopener noreferrer">Open full transcript ${icon('open')}</a><button class="btn quiet" id="detail-refresh" ${state.loading ? 'disabled' : ''}>Refresh chat</button></div>${state.data.nextCursor ? `<button class="btn" id="detail-older" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Loading…' : 'Load earlier messages'}</button>` : ''}<ol class="chat-messages">${state.data.messages.map(m => `<li class="chat-message" data-role="${html(m.role)}"><h3>${html(m.role)}</h3><div class="markdown">${markdown.render(m.text)}</div></li>`).join('')}</ol>${state.data.messages.length ? '' : '<p class="prompt-content">No saved messages were found.</p>'}`;
  }
}
async function loadDetail(older = false, refresh = false) {
  if (!selected) return;
  const current = selected;
  const key = entryKey(current);
  let state = detailData.get(key);
  if (state?.loading || (state?.data && !older && !refresh && !state.error)) return;
  state ||= {};
  state.loading = true; state.error = null; detailData.set(key, state);
  if (detailDialog.open) { renderDetailContent(); updatePendingTaskStates(); }
  try {
    const query = older && state.data?.nextCursor ? `?${new URLSearchParams({ before: state.data.nextCursor })}` : '';
    const data = await request(current.kind === 'todo' ? `/api/todos/${encodeURIComponent(current.task.id)}` : `/api/chats/${encodeURIComponent(current.task.id)}${query}`);
    state.data = older ? { ...data, messages: [...data.messages, ...state.data.messages] } : data;
  } catch (error) { state.error = error.message; }
  finally {
    state.loading = false;
    if (detailDialog.open && selected && entryKey(selected) === key) { renderDetailContent(); updatePendingTaskStates(); }
  }
}
function chooseProject(key = '') { selectedProject = key; attentionOnly = false; renderTasks(); closeNavigation(); }
let navigationAnimationTimer;
function setNavigation(open) {
  const mobile = matchMedia('(max-width:760px)').matches;
  if (!mobile) {
    const collapsed = !open;
    const app = document.querySelector('.app');
    if (app.classList.contains('sidebar-collapsed') !== collapsed && !reducedMotion.matches) {
      clearTimeout(navigationAnimationTimer);
      app.classList.add('sidebar-animating');
      navigationAnimationTimer = setTimeout(() => app.classList.remove('sidebar-animating'), 300);
    }
    app.classList.toggle('sidebar-collapsed', collapsed);
    try { preferenceStorage.setItem('ai-board-sidebar', collapsed ? 'collapsed' : 'expanded'); } catch {}
  }
  $('rail').classList.toggle('open', mobile && open);
  $('rail').inert = mobile && !open;
  document.querySelector('.content').inert = mobile && open;
  if (mobile && open) { $('rail').setAttribute('role', 'dialog'); $('rail').setAttribute('aria-modal', 'true'); }
  else { $('rail').removeAttribute('role'); $('rail').removeAttribute('aria-modal'); }
  updateNavigationButton();
  if (mobile && open) $('all-projects').focus();
}
function closeNavigation() { if (matchMedia('(max-width:760px)').matches) setNavigation(false); }
function updateNavigationButton() {
  const mobile = matchMedia('(max-width:760px)').matches;
  const open = mobile ? $('rail').classList.contains('open') : !document.querySelector('.app').classList.contains('sidebar-collapsed');
  $('mobile-menu').setAttribute('aria-label', mobile ? 'Open navigation' : open ? 'Collapse sidebar' : 'Expand sidebar');
  $('mobile-menu').setAttribute('aria-expanded', String(open));
  $('mobile-menu').title = mobile ? 'Open navigation' : open ? 'Collapse sidebar' : 'Expand sidebar';
}
function setupNavigation() {
  try { document.querySelector('.app').classList.toggle('sidebar-collapsed', preferenceStorage.getItem('ai-board-sidebar') !== 'expanded'); } catch {}
  const reset = () => {
    $('rail').classList.remove('open'); $('rail').inert = matchMedia('(max-width:760px)').matches;
    document.querySelector('.content').inert = false; $('rail').removeAttribute('role'); $('rail').removeAttribute('aria-modal'); updateNavigationButton();
  };
  matchMedia('(max-width:760px)').addEventListener('change', reset); reset();
}
$('link-form').addEventListener('submit', event => { event.preventDefault(); void saveLink($('pull-url').value.trim()); });
$('auto-link').addEventListener('click', () => void saveLink(null));
$('cancel').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { if (editing?.trigger.isConnected) editing.trigger.focus(); else if (detailDialog.open) $('detail-link-pr')?.focus(); });
$('search').addEventListener('input', () => renderTasks());
$('instance-filter').addEventListener('change', () => renderTasks());
todayFilter.addEventListener('change', () => renderTasks());
sortSelect.addEventListener('change', () => {
  try { preferenceStorage.setItem('ai-board-sort', sortSelect.value); } catch {}
  renderTasks();
});
$('load-more').addEventListener('click', async () => {
  const button = $('load-more'); button.disabled = true; button.setAttribute('aria-busy', 'true'); button.textContent = 'Loading…';
  try { await request('/api/history/more', { method: 'POST' }); todayFilter.checked = false; await load(); renderTasks(); showError('action-error'); }
  catch (error) { showError('action-error', error.message || 'Could not load older chats.'); }
  finally { button.disabled = false; button.removeAttribute('aria-busy'); button.innerHTML = `${icon('clock')}Load more history`; }
});
$('refresh').addEventListener('click', async () => {
  syncStatus.startManual();
  try { await request('/api/refresh', { method: 'POST' }); await load(); }
  catch { syncStatus.error('Could not start sync'); }
});
document.addEventListener('click', event => {
  if (!event.target.closest('a, button, input, textarea, select, label, form')) {
    const card = event.target.closest('.task-card');
    if (card) { card.querySelector('.card-open')?.click(); return; }
  }
  const target = event.target.closest('button'); if (!target) return;
  if (target.dataset.close) { if (target.dataset.close === 'detail-dialog' && !cancelTaskEdit()) return; $(target.dataset.close).close(); return; }
  if (target.dataset.cancelAuto) { const task = board.tasks.find(t => t.id === target.dataset.cancelAuto); if (task) void cancelAutoResolve(task); return; }
  if (target.dataset.detail) { openDetail(target.dataset.detail); return; }
  if (target.dataset.project) { chooseProject(target.dataset.project); return; }
  if (target.hasAttribute('data-new')) { todoUI.open(); return; }
  if (target.dataset.lane) { mobileLane = target.dataset.lane; renderTasks(); document.querySelector(`[data-lane="${mobileLane}"]`).focus(); return; }
  if (target.dataset.detailTab) { detailTab = target.dataset.detailTab; renderDetail(); $(`${detailTab}-tab`).focus(); return; }
  if (target.dataset.todoAction) { const todo = board.todos.find(t => t.id === target.dataset.id); if (todo) void actTodo(todo, target.dataset.todoAction); return; }
  switch (target.id) {
    case 'all-projects': chooseProject(); break;
    case 'nav-attention': selectedProject = ''; attentionOnly = true; renderTasks(); closeNavigation(); break;
    case 'attention-filter': attentionOnly = !attentionOnly; renderTasks(); break;
    case 'board-view-button': view = 'board'; renderTasks(); break;
    case 'list-view-button': view = 'list'; renderTasks(); break;
    case 'clear-task-filters': clearTaskFilters(); break;
    case 'mobile-menu': setNavigation(matchMedia('(max-width:760px)').matches ? !$('rail').classList.contains('open') : document.querySelector('.app').classList.contains('sidebar-collapsed')); break;
    case 'nav-backdrop': closeNavigation(); $('mobile-menu').focus(); break;
    case 'detail-link-pr': openEditor(selected.task, target); break;
    case 'detail-older': void loadDetail(true); break;
    case 'detail-retry': case 'detail-refresh': void loadDetail(false, true); break;
    case 'toast-action': { const action = undo; $('toast').hidden = true; if (action) action(); break; }
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('rail').classList.contains('open')) { closeNavigation(); $('mobile-menu').focus(); return; }
  if (event.key === 'Tab' && $('rail').classList.contains('open')) {
    const controls = [...$('rail').querySelectorAll('a,button,select')].filter(el => el.getClientRects().length);
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
    return;
  }
  const lane = event.target.closest('[data-lane]'); const tab = event.target.closest('[data-detail-tab]');
  if ((lane || tab) && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    if (lane) { const lanes = [...$('mobile-lanes').querySelectorAll('[data-lane]')].map(tab => tab.dataset.lane); mobileLane = lanes[(lanes.indexOf(mobileLane) + (event.key === 'ArrowRight' ? 1 : lanes.length - 1)) % lanes.length]; renderTasks(); document.querySelector(`[data-lane="${mobileLane}"]`).focus(); }
    else if ($('chat-tab')) { detailTab = detailTab === 'prompt' ? 'chat' : 'prompt'; renderDetail(); $(`${detailTab}-tab`).focus(); }
    return;
  }
  if (event.defaultPrevented || cardDragging || document.querySelector('dialog[open]') || event.metaKey || event.ctrlKey || event.altKey || ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)) return;
  if (event.key === '/') { event.preventDefault(); $('search').focus(); }
  else if (event.key.toLowerCase() === 'n' && !$('new-todo').hidden && !$('new-todo').disabled) { event.preventDefault(); closeNavigation(); todoUI.open(); }
});
const settings = $('settings-dialog');
const settingsSections = setupSettingsSections(settings);
let settingsSaving = false;
function updateSettingsSummaries() {
  $('auto-resolve-summary').textContent = $('auto-resolve-enabled').checked ? 'On' : 'Off';
  const enabled = [...$('instances').querySelectorAll('input[type="checkbox"]')].filter(input => input.checked).length;
  $('instances-summary').textContent = `${enabled} syncing`;
  $('theme-summary').textContent = $('theme').selectedOptions[0].textContent.replace(' theme', '');
}
function instanceRow(instance) {
  const row = document.createElement('fieldset');
  row.className = 'instance-row';
  row.dataset.id = instance.id || '';
  const legend = document.createElement('legend');
  legend.textContent = instance.custom ? 'Additional instance' : instance.name;
  const field = (key, caption, placeholder = '') => {
    const label = document.createElement('label');
    label.textContent = caption;
    const input = document.createElement('input');
    input.type = 'text';
    input.name = key;
    input.placeholder = placeholder;
    input.required = key === 'name' || key === 'home';
    input.maxLength = key === 'name' ? 80 : 4096;
    input.value = instance[key] || '';
    label.append(input);
    return label;
  };
  const enabled = document.createElement('label');
  enabled.className = 'instance-toggle';
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.checked = instance.enabled;
  enabled.append(toggle, ' Sync');
  row.append(legend, field('name', 'Display name'), enabled);
  if (instance.custom) {
    row.append(field('home', 'Codex home', '/path/to/codex-home'),
      field('profile', 'Desktop profile folder (optional)', '/path/to/desktop-profile'),
      field('socket', 'App Server socket (optional)', '/path/to/app-server.sock'));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove instance';
    remove.addEventListener('click', () => { row.remove(); updateSettingsSummaries(); });
    row.append(remove);
  }
  return row;
}
$('settings').addEventListener('click', () => {
  if (!board) return;
  $('settings-error').hidden = true;
  $('auto-resolve-enabled').checked = board.autoResolve.enabled;
  $('resolve-pulls').checked = board.autoResolve.resolvePulls;
  $('auto-resolve-delay').value = board.autoResolve.delaySeconds;
  $('short-task-seconds').value = board.autoResolve.shortTaskSeconds;
  $('max-user-messages').value = board.autoResolve.maxUserMessages;
  $('instances').replaceChildren(...board.instances.map(instanceRow));
  $('settings-form').elements.cardClick.value = cardClick.value;
  theme.reset();
  updateSettingsSummaries();
  closeNavigation();
  settings.showModal();
});
$('add-instance').addEventListener('click', () => {
  const row = instanceRow({ custom: true, enabled: true });
  $('instances').append(row);
  settingsSections.open($('instances-section'));
  updateSettingsSummaries();
  row.querySelector('input').focus();
});
$('auto-resolve-enabled').addEventListener('change', () => {
  updateSettingsSummaries();
});
$('close-settings').addEventListener('click', () => { if (!settingsSaving) settings.close(); });
$('cancel-settings').addEventListener('click', () => { if (!settingsSaving) settings.close(); });
settings.addEventListener('cancel', event => { if (settingsSaving) event.preventDefault(); });
settings.addEventListener('close', () => { settingsSections.settle(); theme.reset(); });
$('settings-form').addEventListener('change', updateSettingsSummaries);
$('settings-form').addEventListener('invalid', event => {
  for (let section = event.target.closest('details'); section; section = section.parentElement.closest('details')) settingsSections.open(section);
}, true);
$('settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (settingsSaving) return;
  const clickPreference = $('settings-form').elements.cardClick.value;
  const themePreference = $('theme').value;
  const autoResolve = {
    enabled: $('auto-resolve-enabled').checked,
    resolvePulls: $('resolve-pulls').checked,
    delaySeconds: Number($('auto-resolve-delay').value),
    shortTaskSeconds: Number($('short-task-seconds').value),
    maxUserMessages: Number($('max-user-messages').value),
  };
  const values = [...document.querySelectorAll('.instance-row')].map(row => ({
    id: row.dataset.id,
    name: row.querySelector('[name="name"]').value,
    home: row.querySelector('[name="home"]')?.value,
    profile: row.querySelector('[name="profile"]')?.value,
    socket: row.querySelector('[name="socket"]')?.value,
    enabled: row.querySelector('input[type="checkbox"]').checked,
  }));
  const submit = event.submitter || $('settings-form').querySelector('[type="submit"]');
  settingsSaving = true;
  $('settings-form').setAttribute('aria-busy', 'true');
  submit.disabled = $('close-settings').disabled = $('cancel-settings').disabled = true;
  try {
    await request('/api/instances', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
    });
    await request('/api/settings', post({ autoResolve }));
    try {
      // Requeue unchanged selections too, so Save retries an earlier failed write.
      cardClick.save(clickPreference);
      theme.save(themePreference);
      await preferenceStorage.whenSaved();
    } catch {
      throw new Error('Could not save board preferences. Check the board connection and try Save again.');
    }
    renderTasks(true);
    settings.close();
    await load();
    toast('Settings saved.');
  } catch (error) {
    $('settings-error').textContent = error.message;
    $('settings-error').hidden = false;
  } finally {
    settingsSaving = false;
    $('settings-form').removeAttribute('aria-busy');
    submit.disabled = $('close-settings').disabled = $('cancel-settings').disabled = false;
  }
});
const todoUI = setupTodos(request, load, (sent) => {
  selectedProject = ''; attentionOnly = false; mobileLane = sent ? 'open' : 'todo'; $('search').value = ''; $('instance-filter').value = ''; toast(sent ? 'Task queued for Codex.' : 'Task saved to Todo.');
});
const feed = createBoardFeed({ fetchBoard: () => request('/api/board'), onBoard: applyBoard,
  onError: () => syncStatus.error('Board disconnected') });
setupNavigation();
setupSidebarResize(document.querySelector('.app'), $('rail'), $('sidebar-resize'));
const displaySettings = $('display-settings');
document.addEventListener('click', event => {
  if (!displaySettings.contains(event.target)) displaySettings.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && displaySettings.open) {
    displaySettings.open = false;
    displaySettings.querySelector('summary').focus();
  }
});
displaySettings.addEventListener('focusout', event => {
  if (!displaySettings.contains(event.relatedTarget)) displaySettings.open = false;
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { renderTasks(); void load(); } });
setInterval(updateCountdowns, 100);
setInterval(updateActivityTimes, 1000);
setInterval(updatePendingTaskStates, 1000);
renderTasks();
void load();
