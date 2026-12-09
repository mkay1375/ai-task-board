import { preferenceStorage } from './preferences.js';
import { projectName } from './board-model.js';
import { setupSkillAutocomplete } from './skill-autocomplete.js';

const $ = id => document.getElementById(id);
const json = body => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const preferencesKey = 'ai-board-task-preferences';

export function setupTodos(request, reload, onSaved = () => {}) {
  const dialog = $('todo-dialog');
  const form = $('todo-form');
  const instance = $('todo-instance');
  const folder = $('todo-cwd');
  const projectStatus = $('todo-project-status');
  const prompt = $('todo-prompt');
  const model = $('todo-model');
  const reasoning = $('todo-reasoning');
  const autocomplete = setupSkillAutocomplete(prompt, $('skill-menu'), $('skill-options'), $('skill-status'),
    (instanceId, cwd) => request('/api/skills', json({ instanceId, cwd })));
  let projectRequest = 0;
  let modelRequest = 0;
  let models = [];
  let submitting = false;
  let board;
  let preferences = {};
  try {
    const stored = JSON.parse(preferenceStorage.getItem(preferencesKey));
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) preferences = stored;
  } catch {}

  const instancePreferences = () => preferences.instances?.[instance.value] || {};

  function rememberSelections() {
    preferences = {
      instanceId: instance.value,
      instances: {
        ...preferences.instances,
        [instance.value]: { cwd: folder.value, model: model.value, reasoningEffort: reasoning.value },
      },
    };
    try { preferenceStorage.setItem(preferencesKey, JSON.stringify(preferences)); } catch {}
  }

  function message(element, value = '') {
    element.textContent = value;
    element.hidden = !value;
  }

  function updateReasoning() {
    const selected = models.find(item => item.model === model.value);
    reasoning.replaceChildren(new Option(selected?.defaultReasoningEffort
      ? `Model default (${selected.defaultReasoningEffort})` : 'Model default', ''));
    for (const effort of selected?.supportedReasoningEfforts || []) {
      const option = new Option(effort.reasoningEffort, effort.reasoningEffort);
      option.title = effort.description || '';
      reasoning.add(option);
    }
    reasoning.disabled = !selected?.supportedReasoningEfforts?.length;
  }

  async function loadModels() {
    const sequence = ++modelRequest;
    models = [];
    model.replaceChildren(new Option('Codex default', ''));
    model.disabled = true;
    updateReasoning();
    message($('todo-model-status'), 'Loading available models…');
    try {
      const catalog = await request(`/api/models?instanceId=${encodeURIComponent(instance.value)}`);
      if (sequence !== modelRequest) return;
      models = catalog;
      for (const item of models) model.add(new Option(item.displayName || item.model, item.model));
      const saved = instancePreferences();
      if (models.some(item => item.model === saved.model)) model.value = saved.model;
      updateReasoning();
      if ([...reasoning.options].some(option => option.value === saved.reasoningEffort)) {
        reasoning.value = saved.reasoningEffort;
      }
      message($('todo-model-status'), models.length ? '' : 'No models available. Using Codex defaults.');
    } catch (error) {
      if (sequence !== modelRequest) return;
      message($('todo-model-status'), error.message);
    } finally {
      if (sequence === modelRequest) model.disabled = submitting || !models.length;
    }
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
      const saved = instancePreferences();
      if (projects.some(project => project.path === saved.cwd)) folder.value = saved.cwd;
      autocomplete.setContext(instanceId, folder.value);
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
    if (board.instances.some(item => item.enabled && item.id === preferences.instanceId)) {
      instance.value = preferences.instanceId;
    }
    void loadProjects();
    void loadModels();
    dialog.showModal();
  }
  $('new-todo').addEventListener('click', open);
  $('cancel-todo').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    projectRequest += 1;
    modelRequest += 1;
    autocomplete.setContext('', '');
  });
  dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
  instance.addEventListener('change', () => { void loadProjects(); void loadModels(); });
  model.addEventListener('change', updateReasoning);
  folder.addEventListener('change', () => autocomplete.setContext(instance.value, folder.value));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting) return;
    if (!folder.value) {
      message($('todo-form-error'), 'Choose a Codex project.');
      return;
    }
    const submitter = event.submitter || $('save-todo');
    const send = submitter.value === 'send';
    const saveLabel = submitter.textContent;
    const controls = [...form.querySelectorAll('button,input,textarea,select')];
    const disabled = controls.map(control => control.disabled);
    submitting = true;
    form.setAttribute('aria-busy', 'true');
    controls.forEach(control => { control.disabled = true; });
    submitter.textContent = !$('todo-name').value.trim() ? 'Generating title…' : send ? 'Sending…' : 'Saving…';
    message($('todo-form-error'));
    try {
      await request('/api/todos', json({
        title: $('todo-name').value,
        instanceId: instance.value,
        cwd: folder.value,
        prompt: prompt.value,
        skills: autocomplete.paths(),
        ...(model.value && { model: model.value }),
        ...(reasoning.value && { reasoningEffort: reasoning.value }),
        send,
      }));
      rememberSelections();
      dialog.close();
      onSaved(send);
      await reload();
    } catch (error) {
      message($('todo-form-error'), error.message);
    } finally {
      submitting = false;
      form.removeAttribute('aria-busy');
      controls.forEach((control, index) => { control.disabled = disabled[index]; });
      model.disabled = !models.length;
      submitter.textContent = saveLabel;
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
