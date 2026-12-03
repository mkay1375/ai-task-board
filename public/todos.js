import { projectName } from './board-model.js';
import { setupSkillAutocomplete } from './skill-autocomplete.js';

const $ = id => document.getElementById(id);
const json = body => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

export function setupTodos(request, reload, onSaved = () => {}) {
  const dialog = $('todo-dialog');
  const form = $('todo-form');
  const instance = $('todo-instance');
  const folder = $('todo-cwd');
  const projectStatus = $('todo-project-status');
  const prompt = $('todo-prompt');
  const autocomplete = setupSkillAutocomplete(prompt, $('skill-menu'), $('skill-options'), $('skill-status'),
    (instanceId, cwd) => request('/api/skills', json({ instanceId, cwd })));
  let projectRequest = 0;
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
      for (const { name } of projects) nameCounts.set(projectName(name), (nameCounts.get(projectName(name)) || 0) + 1);
      folder.replaceChildren(new Option(projects.length ? 'Select a project' : 'No projects available', ''));
      for (const { name, path } of projects) {
        const option = new Option(nameCounts.get(projectName(name)) > 1 ? `${projectName(name)} · ${path}` : projectName(name), path);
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

  function open() {
    if (!board?.instances.some(item => item.enabled)) return;
    form.reset();
    $('todo-name').placeholder = 'AI-generated when saved';
    message($('todo-form-error'));
    instance.replaceChildren(...board.instances.filter(item => item.enabled)
      .map(item => new Option(item.name, item.id)));
    void loadProjects();
    dialog.showModal();
  }
  $('new-todo').addEventListener('click', open);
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
      onSaved();
      await reload();
    } catch (error) {
      message($('todo-form-error'), error.message);
    } finally {
      event.submitter.disabled = false;
      event.submitter.textContent = saveLabel;
    }
  });

  return {
    open,
    async act(todo, operation) {
      message($('todo-error'));
      try {
        await request(`/api/todos/${encodeURIComponent(todo.id)}/${operation}`, { method: 'POST' });
        await reload();
        return true;
      } catch (error) {
        message($('todo-error'), error.message);
        return false;
      }
    },
    render(state) {
      board = state;
      $('new-todo').disabled = !board.instances.some(item => item.enabled);
    },
  };
}
