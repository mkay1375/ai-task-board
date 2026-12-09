import { preferenceStorage } from './preferences.js';
import { entryStatusKey, taskStatusFilters } from './board-model.js';

export function setupStatusFilter(root, chipsRow, onChange, storage = () => preferenceStorage) {
  const document = root.ownerDocument;
  const window = document.defaultView;
  const find = id => document.getElementById(id);
  const trigger = find('status-trigger');
  const panel = find('status-panel');
  const all = find('all-statuses');
  const options = find('status-options');
  const chips = find('status-chips');
  const key = 'ai-board-status-filter';
  const ids = taskStatusFilters.map(status => status.id);
  let selected = new Set(ids);
  let renderedSelection;
  try {
    const saved = JSON.parse(storage().getItem(key));
    if (Array.isArray(saved) && saved.every(id => ids.includes(id))) selected = new Set(saved);
  } catch {}
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  options.innerHTML = taskStatusFilters.map(status => `<label class="status-option"><input type="checkbox" value="${status.id}" id="status-${status.id}"><span class="status-mark ${status.id}">${icon(status.icon)}</span><span>${status.label}</span><span class="option-count" id="status-count-${status.id}"></span></label>`).join('');

  function position() {
    if (panel.hidden) return;
    panel.style.left = '0px';
    panel.style.top = '44px';
    panel.style.bottom = 'auto';
    const bounds = panel.getBoundingClientRect();
    if (bounds.right > window.innerWidth - 16) panel.style.left = `${window.innerWidth - 16 - bounds.right}px`;
    const below = window.innerHeight - bounds.top - 16;
    const above = trigger.getBoundingClientRect().top - 24;
    if (below < 220 && above > below) {
      panel.style.top = 'auto';
      panel.style.bottom = '44px';
      panel.style.maxHeight = `${Math.max(180, above)}px`;
    } else panel.style.maxHeight = `${Math.max(180, below)}px`;
  }
  function close(returnFocus = true) {
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus();
  }
  function update(entries, visibleCount) {
    const counts = new Map(ids.map(id => [id, 0]));
    for (const entry of entries) {
      const id = entryStatusKey(entry);
      counts.set(id, counts.get(id) + 1);
    }
    const active = selected.size !== ids.length;
    all.checked = !active;
    all.indeterminate = active && selected.size > 0;
    find('all-status-count').textContent = entries.length;
    for (const id of ids) {
      find('status-' + id).checked = selected.has(id);
      find('status-count-' + id).textContent = counts.get(id);
    }
    trigger.classList.toggle('filtered', active);
    trigger.setAttribute('aria-label', active ? `Filter by task status, ${selected.size} selected` : 'Filter by task status, all statuses');
    find('status-selection-count').hidden = !active;
    find('status-selection-count').textContent = selected.size;
    chipsRow.hidden = !active;
    const selection = ids.filter(id => selected.has(id)).join(',');
    if (selection !== renderedSelection) {
      renderedSelection = selection;
      chips.innerHTML = selected.size ? taskStatusFilters.filter(status => selected.has(status.id))
        .map(status => `<button class="status-chip" data-remove-status="${status.id}" aria-label="Remove ${status.label} filter">${status.label}${icon('close')}</button>`).join('')
        : '<span class="no-status-chip">No statuses selected</span>';
    }
    const total = `${visibleCount} ${visibleCount === 1 ? 'task' : 'tasks'}`;
    find('status-filtered-total').textContent = total;
    find('status-result-count').textContent = `${total} shown`;
    find('status-empty-description').textContent = selected.size ? 'Try another status or clear your other filters.' : 'Choose at least one status, or show all statuses.';
    position();
  }
  function change(next) {
    selected = next;
    try { storage().setItem(key, JSON.stringify([...selected])); } catch {}
    onChange();
  }
  function reset() { change(new Set(ids)); }
  trigger.addEventListener('click', () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    position();
    all.focus();
  });
  for (const id of ['close-status', 'done-status']) find(id).addEventListener('click', () => close());
  all.addEventListener('change', () => change(new Set(all.checked ? ids : [])));
  options.addEventListener('change', event => {
    if (!ids.includes(event.target.value)) return;
    const next = new Set(selected);
    if (event.target.checked) next.add(event.target.value); else next.delete(event.target.value);
    change(next);
  });
  chips.addEventListener('click', event => {
    const button = event.target.closest('[data-remove-status]');
    if (!button) return;
    const index = [...chips.querySelectorAll('button')].indexOf(button);
    const next = new Set(selected);
    next.delete(button.dataset.removeStatus);
    change(next);
    const remaining = chips.querySelectorAll('button');
    (remaining[Math.min(index, remaining.length - 1)] || find('reset-statuses')).focus();
  });
  for (const id of ['reset-statuses', 'empty-reset-statuses']) find(id).addEventListener('click', () => {
    reset();
    trigger.focus();
  });
  document.addEventListener('pointerdown', event => { if (!panel.hidden && !root.contains(event.target)) close(false); });
  document.addEventListener('focusin', event => { if (!panel.hidden && !root.contains(event.target)) close(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); close(); }
  });
  window.addEventListener('resize', position);
  return { get value() { return selected.size === ids.length ? null : ids.filter(id => selected.has(id)); },
    get active() { return selected.size !== ids.length; }, update, reset };
}
