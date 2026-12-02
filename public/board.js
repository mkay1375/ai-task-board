const $ = id => document.getElementById(id);
const dialog = $('link-dialog');
const template = $('task-template');
const projectFilter = $('project');
let board;
let editing;
let loadSequence = 0;
const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const times = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function repository(task) {
  return task.pull?.repository || task.repository || task.project;
}

function taskActivity(task) {
  if (task.pullState === 'merged') return 'PR merged';
  if (task.pullState === 'closed') return task.githubError ? 'Last check showed PR closed' : 'PR closed without merging';
  if (task.pullState === 'open') return task.githubError ? 'Last check showed PR open' : 'PR open';
  if (task.githubError) return 'GitHub check failed';
  return task.match || task.codexStatus;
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
  const date = new Date(task.mergedAt || (task.updatedAt || task.createdAt) * 1000);
  card.querySelector('.repository').textContent = repository(task);
  if (!Number.isNaN(date.getTime())) {
    const time = card.querySelector('time');
    time.dateTime = date.toISOString();
    time.title = date.toLocaleString();
    time.textContent = dates.format(date);
  }
  card.querySelector('h3').textContent = task.title;
  card.querySelector('.activity').textContent = taskActivity(task);
  const chat = card.querySelector('.chat-link');
  chat.href = `codex://threads/${encodeURIComponent(task.id)}`;
  chat.setAttribute('aria-label', `Open Codex chat: ${task.title}`);
  const pull = card.querySelector('.pr-link');
  if (task.pull) {
    pull.hidden = false;
    pull.href = task.pull.url;
    pull.target = '_blank';
    pull.rel = 'noopener noreferrer';
    pull.textContent = `PR #${task.pull.number}`;
    pull.title = task.pullTitle || '';
  }
  const link = card.querySelector('.link-button');
  link.dataset.id = task.id;
  link.textContent = task.pull ? 'Change PR' : 'Link PR';
  link.setAttribute('aria-label', `${link.textContent} for ${task.title}`);
  link.addEventListener('click', () => openEditor(task, link));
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
    list.replaceChildren(...tasks.map(taskCard));
  }
  $(`${id}-count`).textContent = tasks.length;
}

function render(previousTasks) {
  const { lastSync, sources, refreshing, tasks } = board;
  $('refresh').disabled = refreshing;
  $('sync-status').textContent = refreshing ? 'Syncing…'
    : lastSync ? `Synced at ${times.format(new Date(lastSync))}` : 'Waiting for first sync';
  $('issues').textContent = Object.values(sources).filter(Boolean).join(' ');
  $('issues').hidden = !$('issues').textContent;
  if (JSON.stringify(previousTasks) === JSON.stringify(tasks)) return;

  const projects = [...new Set(tasks.map(repository))].sort((a, b) => a.localeCompare(b));
  const selected = projectFilter.value;
  projectFilter.replaceChildren(new Option('All projects', ''),
    ...projects.map(project => new Option(project, project)));
  projectFilter.value = projects.includes(selected) ? selected : '';
  renderTasks();
}

function renderTasks() {
  const focus = document.activeElement?.dataset.id;
  const tasks = board.tasks.filter(task => !projectFilter.value || projectFilter.value === repository(task));
  const doing = tasks.filter(task => task.pullState !== 'merged').sort((a, b) => b.updatedAt - a.updatedAt);
  const done = tasks.filter(task => task.pullState === 'merged').sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
  renderLane('doing', doing, board.lastSync ? 'No chats awaiting a merge.' : 'Waiting for Codex chats…');
  renderLane('done', done, 'Merged pull requests will appear here.');
  if (focus) document.querySelector(`.link-button[data-id="${CSS.escape(focus)}"]`)?.focus();
}

async function load() {
  const sequence = ++loadSequence;
  try {
    const data = await request('/api/board');
    if (sequence !== loadSequence) return;
    const previousTasks = board?.lastSync ? board.tasks : null;
    board = data;
    render(previousTasks);
  } catch {
    $('sync-status').textContent = 'Board disconnected';
    $('refresh').disabled = false;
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
void load();
setInterval(load, 3000);
