export function setupCardMoreActions(item, task, autoControl) {
  const titleRow = item.querySelector('.card-title-row');
  const actions = item.querySelector('.card-actions');
  const menu = document.createElement('div');
  menu.className = 'card-more-menu';
  menu.id = `card-more-${encodeURIComponent(task.id)}`;
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `More actions: ${task.title}`);
  const candidates = [...titleRow.querySelectorAll(':scope > button'),
    ...actions.querySelectorAll(':scope > button:not([data-done]), :scope > a'),
    ...item.querySelectorAll('.card-footer > .pr-number')];
  const reset = autoControl?.querySelector('[data-auto-reset]');
  if (reset) candidates.push(reset);
  for (const action of candidates) {
    const caption = action.dataset.rename ? 'Rename task' : action.dataset.note ? task.note ? 'Edit note' : 'Add note'
      : action.hasAttribute('data-later') ? task.later ? 'Move to Open' : 'Move to On Hold'
      : action.hasAttribute('data-auto-reset') ? 'Use Settings'
      : (action.getAttribute('aria-label') || 'Task action').split(':')[0];
    const glyph = action.querySelector('svg');
    const label = document.createElement('span');
    label.textContent = caption;
    action.replaceChildren(...(glyph ? [glyph, label] : [label]));
    action.classList.add('card-more-action');
    action.setAttribute('role', 'menuitem');
    action.dataset.taskFocusKey = item.dataset.highlightKey;
    action.dataset.taskFocusRole = 'more';
    action.dataset.taskFocusAction = 'more';
    menu.append(action);
  }
  actions.querySelectorAll('.card-action-separator').forEach(separator => separator.remove());
  if (autoControl) item.querySelector('.card-top-row').insertBefore(autoControl, item.querySelector('.card-drag-handle'));
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'icon-btn card-more-trigger';
  trigger.title = 'More task actions';
  trigger.setAttribute('aria-label', `More actions: ${task.title}`);
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', menu.id);
  trigger.dataset.taskFocusKey = item.dataset.highlightKey;
  trigger.dataset.taskFocusRole = 'more';
  trigger.dataset.taskFocusAction = 'more';
  trigger.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-more"/></svg>';
  titleRow.append(trigger, menu);
  const close = () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
  const items = () => [...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')];
  const show = (last = false) => {
    menu.showPopover();
    const anchor = trigger.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(anchor.right - bounds.width, innerWidth - bounds.width - 12))}px`;
    menu.style.top = `${anchor.bottom + bounds.height + 6 <= innerHeight - 12 ? anchor.bottom + 6 : Math.max(12, anchor.top - bounds.height - 6)}px`;
    const options = items();
    options[last ? options.length - 1 : 0]?.focus();
  };
  trigger.addEventListener('click', () => menu.matches(':popover-open') ? close() : show());
  trigger.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault(); show(event.key === 'ArrowUp');
  });
  menu.addEventListener('toggle', event => trigger.setAttribute('aria-expanded', String(event.newState === 'open')));
  menu.addEventListener('click', event => { if (event.target.closest('button, a')) close(); });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); trigger.focus(); return; }
    const options = items();
    const index = options.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % options.length
      : event.key === 'ArrowUp' ? (index - 1 + options.length) % options.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); options[next]?.focus(); }
  });
}
