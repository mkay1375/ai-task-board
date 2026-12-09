const menuControls = new WeakMap();

// Rendering can replace or move a card while its popover is in the top layer.
// Reopen that task's current menu with the same action focused after the redraw.
export function preserveCardMoreActions(root = document) {
  const menu = root.querySelector('.card-more-menu:popover-open');
  const focusedAction = menu?.contains(root.activeElement) ? root.activeElement.dataset.moreAction : null;
  return () => {
    if (!menu) return;
    const replacement = root.getElementById(menu.id);
    const controls = replacement && menuControls.get(replacement);
    if (!controls || !controls.trigger.getClientRects().length) {
      if (menu.matches(':popover-open')) menu.hidePopover();
      return;
    }
    if (replacement !== menu || !menu.matches(':popover-open')) controls.show(false, focusedAction);
  };
}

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
    action.dataset.moreAction = action.dataset.rename ? 'rename' : action.dataset.note ? 'note'
      : action.hasAttribute('data-later') ? 'later' : action.hasAttribute('data-auto-reset') ? 'reset'
      : (action.getAttribute('aria-label') || 'Task action').split(':')[0];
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
  const show = (last = false, focusedAction) => {
    menu.showPopover();
    const anchor = trigger.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(anchor.right - bounds.width, innerWidth - bounds.width - 12))}px`;
    menu.style.top = `${anchor.bottom + bounds.height + 6 <= innerHeight - 12 ? anchor.bottom + 6 : Math.max(12, anchor.top - bounds.height - 6)}px`;
    const options = items();
    (options.find(action => action.dataset.moreAction === focusedAction) || options[last ? options.length - 1 : 0])?.focus();
  };
  menuControls.set(menu, { trigger, show });
  trigger.addEventListener('click', () => menu.matches(':popover-open') ? close() : show());
  trigger.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault(); show(event.key === 'ArrowUp');
  });
  menu.addEventListener('toggle', event => trigger.setAttribute('aria-expanded', String(event.newState === 'open')));
  // Close before an action can synchronously render its pending state.
  menu.addEventListener('click', event => { if (event.target.closest('button, a')) close(); }, true);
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
