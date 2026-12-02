import { setTaskAction } from './task-actions.js';
import { bindOpenInCodex } from './open-codex.js';
import { setupSkillAutocomplete } from './skill-autocomplete.js';

const $ = id => document.getElementById(id);
const json = body => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

export function setupTodos(request, reload) {
  const dialog = $('todo-dialog');
  const form = $('todo-form');
  const instance = $('todo-instance');
  const folder = $('todo-cwd');
  const projectStatus = $('todo-project-status');
  const prompt = $('todo-prompt');
  const autocomplete = setupSkillAutocomplete(prompt, $('skill-menu'), $('skill-options'), $('skill-status'),
    (instanceId, cwd) => request('/api/skills', json({ instanceId, cwd })));
  let projectRequest = 0;
  let previous;
  let board;

  function message(element, value = '') {
    element.textContent = value;
    element.hidden = !value;
  }

  async function loadProjects() {
    const sequence = ++projectRequest;
    const instanceId = instance.value;
    autocomplete.setContext(instanceId, '');
    folder.disabled = true;
    folder.replaceChildren(new Option('Loading projects…', ''));
    message(projectStatus);
    try {
      const projects = await request(`/api/projects?instanceId=${encodeURIComponent(instanceId)}`);
      if (sequence !== projectRequest) return;
      projects.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.path.localeCompare(b.path));
      const nameCounts = new Map();
      for (const { name } of projects) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
      folder.replaceChildren(new Option(projects.length ? 'Select a project' : 'No projects available', ''));
      for (const { name, path } of projects) {
        const option = new Option(nameCounts.get(name) > 1 ? `${name} · ${path}` : name, path);
        option.title = path;
        folder.add(option);
      }
    } catch (error) {
      if (sequence !== projectRequest) return;
      folder.replaceChildren(new Option('Projects unavailable', ''));
      message(projectStatus, error.message);
    } finally {
      if (sequence === projectRequest) folder.disabled = false;
    }
  }

  $('new-todo').addEventListener('click', () => {
    form.reset();
    $('todo-name').placeholder = 'AI-generated when saved';
    message($('todo-form-error'));
    instance.replaceChildren(...board.instances.filter(item => item.enabled)
      .map(item => new Option(item.name, item.id)));
    void loadProjects();
    dialog.showModal();
  });
  $('cancel-todo').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    projectRequest += 1;
    autocomplete.setContext('', '');
  });
  instance.addEventListener('change', loadProjects);
  folder.addEventListener('change', () => autocomplete.setContext(instance.value, folder.value));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!folder.value) {
      message($('todo-form-error'), 'Choose a Codex project.');
      return;
    }
    event.submitter.disabled = true;
    const saveLabel = event.submitter.textContent;
    if (!$('todo-name').value.trim()) event.submitter.textContent = 'Generating title…';
    message($('todo-form-error'));
    try {
      await request('/api/todos', json({
        title: $('todo-name').value,
        instanceId: instance.value,
        cwd: folder.value,
        prompt: prompt.value,
        skills: autocomplete.paths(),
      }));
      dialog.close();
      await reload();
    } catch (error) {
      message($('todo-form-error'), error.message);
    } finally {
      event.submitter.disabled = false;
      event.submitter.textContent = saveLabel;
    }
  });

  function card(todo) {
    const item = document.createElement('li');
    item.className = 'task todo-card';
    const title = document.createElement('h3');
    title.textContent = todo.title;
    const metadata = document.createElement('div');
    metadata.className = 'task-top';
    const name = board.instances.find(item => item.id === todo.instanceId)?.name || 'Removed instance';
    metadata.textContent = `${name} · ${todo.cwd.split('/').filter(Boolean).at(-1) || '/'}`;
    metadata.title = todo.cwd;
    item.append(metadata, title);
    const feedback = todo.error || ({ sent: 'Sent to Codex', sending: 'Sending…',
      uncertain: 'Check the chat before retrying.' })[todo.status];
    if (feedback) {
      const note = document.createElement('p');
      note.className = 'todo-feedback';
      note.textContent = feedback;
      item.append(note);
    }
    const actions = document.createElement('div');
    actions.className = 'task-actions';
    function action(icon, label, operation) {
      const button = document.createElement('button');
      button.type = 'button';
      setTaskAction(button, icon, label, todo.title);
      button.addEventListener('click', async () => {
        button.disabled = true;
        message($('todo-error'));
        try {
          await request(`/api/todos/${todo.id}/${operation}`, { method: 'POST' });
          await reload();
        } catch (error) {
          message($('todo-error'), error.message);
        } finally {
          button.disabled = false;
        }
      });
      actions.append(button);
    }
    if (todo.status === 'draft') action('send', 'Send to Codex', 'send');
    if (todo.status === 'uncertain') action('undo', 'Retry send', 'send');
    if (todo.openUrl) {
      const open = document.createElement('a');
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      setTaskAction(open, 'open', `Open in ${name}`, todo.title);
      bindOpenInCodex(open, todo.openUrl);
      actions.append(open);
    }
    if (todo.status !== 'sending') action('remove', 'Remove task', 'remove');
    if (actions.childElementCount) item.append(actions);
    return item;
  }

  return {
    render(state) {
      board = state;
      const key = JSON.stringify([board.todos, board.instances]);
      if (key === previous) return;
      previous = key;
      $('new-todo').disabled = !board.instances.some(instance => instance.enabled);
      $('todo-count').textContent = board.todos.length;
      const cards = board.todos.slice().reverse().map(card);
      if (!cards.length) {
        const empty = document.createElement('li');
        empty.className = 'empty';
        empty.textContent = 'No tasks yet.';
        cards.push(empty);
      }
      $('todo-items').replaceChildren(...cards);
    },
  };
}
