import { taskAutoResolveEnabled } from './board-model.js';

export function createTaskAutoResolveControl(task, settings, { location = 'card', busy = false, onChange } = {}) {
  const enabled = taskAutoResolveEnabled(task, settings);
  const inherited = typeof task.autoResolveOverride !== 'boolean';
  const control = document.createElement('span');
  control.className = 'task-auto-control';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = `task-auto-icon${enabled ? ' is-active' : ''}`;
  toggle.dataset.autoTask = task.id;
  toggle.dataset.autoLocation = location;
  toggle.disabled = busy;
  toggle.setAttribute('aria-pressed', String(enabled));
  toggle.setAttribute('aria-busy', String(busy));
  toggle.setAttribute('aria-label', `Auto-resolve ${enabled ? 'on' : 'off'}: ${task.title}`);
  toggle.setAttribute('aria-describedby', 'task-auto-help');
  toggle.title = `Auto-resolve ${enabled ? 'on' : 'off'} · ${inherited ? 'From Settings' : 'Task override'}. Click to turn ${enabled ? 'off' : 'on'}.`;
  toggle.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-clock-check"/></svg>';
  toggle.addEventListener('click', () => onChange(!enabled));
  control.append(toggle);
  if (location === 'detail') {
    const caption = document.createElement('span');
    caption.className = 'task-auto-caption';
    caption.textContent = 'Auto resolve';
    control.append(caption);
  }
  if (!inherited && location !== 'card') {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'task-auto-reset';
    reset.dataset.autoReset = task.id;
    reset.disabled = busy;
    reset.title = `Use Settings (default: ${settings.enabled ? 'on' : 'off'})`;
    reset.setAttribute('aria-label', `Use Settings: ${task.title}`);
    reset.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-undo"/></svg>';
    if (location === 'detail') reset.append('Use Settings');
    reset.addEventListener('click', () => onChange(null));
    control.append(reset);
  }
  return control;
}
