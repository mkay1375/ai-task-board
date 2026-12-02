import { setTaskAction } from './task-actions.js';
import { bindOpenInCodex } from './open-codex.js';
import { setupTodos } from './todos.js';

const $ = id => document.getElementById(id);
const dialog = $('link-dialog');
const template = $('task-template');
const projectFilter = $('project');
const todayFilter = $('today-only');
let board;
let editing;
let loadSequence = 0;
let renderedDay;
let pollTimer;
const activityDates = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'numeric', day: 'numeric' });
const isDone = task => task.manualDone || task.pullState === 'merged';
const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const times = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function projectKey(task) {
  return task.repository || task.projectFolder || task.project || 'Codex';
}

const codexStatuses = {
  'Codex running': ['', 'progress'],
  'Last recorded turn is in progress': ['', 'progress'],
  'Waiting for approval': ['◇', 'warning'],
  'Waiting for input': ['◇', 'warning'],
  'Last turn completed': ['✓', 'complete'],
  'Last turn failed': ['!', 'warning'],
  'Last turn interrupted': ['Ⅱ', 'warning'],
  'Codex reported an error': ['!', 'warning'],
};

function taskStatus(task) {
  if (task.manualDone) return ['✓', 'complete', 'Marked done'];
  if (task.pullState === 'merged') return ['✓', 'complete', 'PR merged'];
  const activity = codexStatuses[task.codexStatus];
  if (activity?.[1] === 'progress') return [...activity, task.codexStatus];
  if (task.githubError) return ['!', 'warning', 'GitHub check failed'];
  if (task.pullState === 'closed') return ['×', 'warning', 'PR closed without merging'];
  if (task.pullState === 'open') return ['↗', 'running', 'PR open'];
  if (task.match) return ['!', 'warning', task.match];
  return [...(activity || ['–', 'unknown']), task.codexStatus || 'Activity unavailable'];
}

function openEditor(task, trigger) {
  editing = { task, trigger };
  $('dialog-title').textContent = task.pull ? 'Change pull request' : 'Link a pull request';
  $('dialog-task').textContent = task.title;
  $('pull-url').value = task.pull?.url || '';
  $('auto-link').hidden = !task.pull;
  $('link-error').hidden = true;
  dialog.showModal();
  $('pull-url').focus();
}

function taskCard(task) {
  const card = template.content.cloneNode(true);
  const date = new Date((task.createdAt ?? task.updatedAt) * 1000);
  const folder = card.querySelector('.folder');
  const instance = board.instances.find(instance => instance.id === task.instanceId)?.name;
  folder.textContent = [task.project, instance].filter(Boolean).join(' · ');
  const status = card.querySelector('.status-icon');
  const [icon, kind, label] = taskStatus(task);
  status.textContent = icon;
  status.dataset.kind = kind;
  status.title = label;
  status.setAttribute('aria-label', label);
  folder.title = task.projectFolder || folder.textContent;
  if (!Number.isNaN(date.getTime())) {
    const time = card.querySelector('time');
    time.dateTime = date.toISOString();
    time.title = `Created ${date.toLocaleString()}`;
    time.textContent = dates.format(date);
  }
  card.querySelector('h4').textContent = task.title;
  const chat = card.querySelector('.chat-link');
  bindOpenInCodex(chat, task.openUrl);
  setTaskAction(chat, 'open', `Open in ${instance || 'Codex'}`, task.title);
  const transcript = card.querySelector('.transcript-link');
  transcript.href = `/chats/${encodeURIComponent(task.id)}`;
  setTaskAction(transcript, 'chat', 'Read chat in a new tab', task.title);
  const pull = card.querySelector('.pr-link');
  if (task.pull) {
    pull.hidden = false;
    pull.href = task.pull.url;
    pull.target = '_blank';
    pull.rel = 'noopener noreferrer';
    setTaskAction(pull, 'pull', `Open PR #${task.pull.number}`, task.title);
    if (task.pullTitle) pull.title += ` · ${task.pullTitle}`;
  }
  const link = card.querySelector('.link-button');
  link.dataset.id = task.id;
  setTaskAction(link, task.pull ? 'edit' : 'link', task.pull ? 'Change PR' : 'Link PR', task.title);
  link.addEventListener('click', () => openEditor(task, link));
  const done = card.querySelector('.done-button');
  done.hidden = task.pullState === 'merged' && !task.manualDone;
  const doneLabel = task.manualDone ? (task.pullState === 'merged' ? 'Clear manual Done' : 'Move to Doing') : 'Mark done';
  setTaskAction(done, task.manualDone ? 'undo' : 'check', doneLabel, task.title);
  done.addEventListener('click', async () => {
    done.disabled = true;
    try {
      await request(`/api/tasks/${encodeURIComponent(task.id)}/done`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: !task.manualDone }),
      });
      $('action-error').hidden = true;
      await load();
    } catch (error) {
      $('action-error').textContent = error.message;
      $('action-error').hidden = false;
    } finally {
      done.disabled = false;
    }
  });
  return card;
}

function renderLane(id, tasks, emptyText) {
  const list = $(id);
  if (!tasks.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = emptyText;
    list.replaceChildren(empty);
  } else {
    list.replaceChildren(...groupProjects(tasks).map(project => {
      const group = document.createElement('li');
      group.className = 'project-group';
      group.dataset.activity = project.activity;
      const title = document.createElement('h3');
      title.textContent = project.name;
      title.title = project.key;
      const cards = document.createElement('ul');
      cards.className = 'project-tasks';
      cards.append(...project.tasks.map(taskCard));
      group.append(title, cards);
      return group;
    }));
  }
  $(`${id}-count`).textContent = tasks.length;
}

function groupProjects(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    const key = projectKey(task);
    if (!groups.has(key)) groups.set(key, { key, name: task.project || key, tasks: [], activity: 0 });
    const project = groups.get(key);
    project.tasks.push(task);
    project.activity = Math.max(project.activity, task.updatedAt ?? task.createdAt ?? 0);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.key.localeCompare(b.key));
}

function render(previousTasks) {
  const { lastSync, sources, refreshing, tasks } = board;
  $('refresh').disabled = refreshing;
  $('load-more').hidden = !board.hasMore;
  $('sync-status').textContent = refreshing ? 'Syncing…'
    : lastSync ? `Synced at ${times.format(new Date(lastSync))}` : 'Waiting for first sync';
  $('issues').textContent = Object.values(sources).filter(Boolean).join(' ');
  $('issues').hidden = !$('issues').textContent;
  if (JSON.stringify(previousTasks) === JSON.stringify(tasks)) {
    if (todayFilter.checked && activityDates.format() !== renderedDay) renderTasks();
    return;
  }

  const projects = groupProjects(tasks);
  const selected = projectFilter.value;
  projectFilter.replaceChildren(new Option('All projects', ''),
    ...projects.map(project => new Option(project.name, project.key)));
  projectFilter.value = projects.some(project => project.key === selected) ? selected : '';
  renderTasks();
}

function renderTasks() {
  if (!board) return;
  const focus = document.activeElement?.dataset.id;
  renderedDay = activityDates.format();
  const projectTasks = board.tasks.filter(task => !projectFilter.value || projectFilter.value === projectKey(task));
  const folder = $('project-folder');
  const folders = [...new Set(projectTasks.map(task => task.projectFolder).filter(Boolean))].sort();
  folder.hidden = !projectFilter.value || folders.length === 0;
  $('board-description').hidden = !folder.hidden;
  folder.textContent = folders.length === 1 ? folders[0] : `${folders.length} project folders`;
  folder.title = folders.join('\n');

  const tasks = projectTasks.filter(task => {
    const activityAt = task.updatedAt ?? task.createdAt;
    return !todayFilter.checked || (Number.isFinite(activityAt) && activityDates.format(activityAt * 1000) === renderedDay);
  }).sort((a, b) => (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt));
  const doing = tasks.filter(task => !isDone(task));
  const done = tasks.filter(isDone);
  const doingEmpty = todayFilter.checked ? 'No chats active today awaiting a merge.' : 'No chats awaiting a merge.';
  const doneEmpty = todayFilter.checked ? 'No completed chats active today.' : 'Completed chats will appear here.';
  renderLane('doing', doing, board.lastSync ? doingEmpty : 'Waiting for Codex chats…');
  renderLane('done', done, board.lastSync ? doneEmpty : 'Waiting for Codex chats…');
  if (focus) document.querySelector(`.link-button[data-id="${CSS.escape(focus)}"]`)?.focus();
}

async function load() {
  clearTimeout(pollTimer);
  const sequence = ++loadSequence;
  try {
    const data = await request('/api/board');
    if (sequence !== loadSequence) return;
    const previousTasks = board?.lastSync && JSON.stringify(board.instances) === JSON.stringify(data.instances)
      ? board.tasks : null;
    board = data;
    render(previousTasks);
    todoUI.render(board);
  } catch {
    $('sync-status').textContent = 'Board disconnected';
    $('refresh').disabled = false;
  } finally {
    if (sequence === loadSequence) pollTimer = setTimeout(load, board?.refreshing ? 250 : 3000);
  }
}

async function saveLink(url) {
  const { task } = editing;
  const buttons = [...$('link-form').querySelectorAll('button')];
  for (const button of buttons) button.disabled = true;
  $('link-error').hidden = true;
  try {
    await request(`/api/tasks/${encodeURIComponent(task.id)}/pull`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
    });
    dialog.close();
    await load();
  } catch (error) {
    $('link-error').textContent = error.message || 'The PR link could not be saved.';
    $('link-error').hidden = false;
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

$('link-form').addEventListener('submit', event => {
  event.preventDefault();
  void saveLink($('pull-url').value.trim());
});
$('auto-link').addEventListener('click', () => void saveLink(null));
$('cancel').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  const { task, trigger } = editing;
  (trigger.isConnected ? trigger : document.querySelector(`.link-button[data-id="${CSS.escape(task.id)}"]`))?.focus();
});
projectFilter.addEventListener('change', renderTasks);
todayFilter.addEventListener('change', renderTasks);
$('load-more').addEventListener('click', async () => {
  const button = $('load-more');
  button.disabled = true;
  button.textContent = 'Loading…';
  try {
    await request('/api/history/more', { method: 'POST' });
    todayFilter.checked = false;
    await load();
    renderTasks();
  } catch (error) {
    $('action-error').textContent = error.message || 'Could not load older chats.';
    $('action-error').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Load more';
  }
});
$('refresh').addEventListener('click', async () => {
  $('refresh').disabled = true;
  try {
    await request('/api/refresh', { method: 'POST' });
    await load();
  } catch {
    $('sync-status').textContent = 'Could not start sync';
    $('refresh').disabled = false;
  }
});
const settings = $('settings-dialog');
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
    remove.addEventListener('click', () => row.remove());
    row.append(remove);
  }
  return row;
}
$('settings').addEventListener('click', () => {
  if (!board) return;
  $('settings-error').hidden = true;
  $('instances').replaceChildren(...board.instances.map(instanceRow));
  settings.showModal();
});
$('add-instance').addEventListener('click', () => {
  const row = instanceRow({ custom: true, enabled: true });
  $('instances').append(row);
  row.querySelector('input').focus();
});
$('close-settings').addEventListener('click', () => settings.close());
$('settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  const values = [...document.querySelectorAll('.instance-row')].map(row => ({
    id: row.dataset.id,
    name: row.querySelector('[name="name"]').value,
    home: row.querySelector('[name="home"]')?.value,
    profile: row.querySelector('[name="profile"]')?.value,
    socket: row.querySelector('[name="socket"]')?.value,
    enabled: row.querySelector('input[type="checkbox"]').checked,
  }));
  const submit = event.submitter;
  submit.disabled = true;
  try {
    await request('/api/instances', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
    });
    settings.close();
    await load();
  } catch (error) {
    $('settings-error').textContent = error.message;
    $('settings-error').hidden = false;
  } finally {
    submit.disabled = false;
  }
});
const todoUI = setupTodos(request, load);
void load();
