import { preferenceStorage } from './preferences.js';
export function setupProjectCollapse(root, storage = () => preferenceStorage) {
  const storageKey = 'ai-board-collapsed-projects';
  let collapsed = new Set();
  try {
    const saved = JSON.parse(storage().getItem(storageKey));
    if (Array.isArray(saved)) collapsed = new Set(saved.filter(key => typeof key === 'string'));
  } catch {}
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-project-collapse]');
    if (!button || !root.contains(button)) return;
    const key = button.dataset.projectCollapse;
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    const expanded = !collapsed.has(key);
    button.closest('.group').classList.toggle('project-collapsed', !expanded);
    button.setAttribute('aria-expanded', String(expanded));
    button.setAttribute('aria-label', `${expanded ? 'Collapse' : 'Expand'} ${button.dataset.projectName}`);
    try { storage().setItem(storageKey, JSON.stringify([...collapsed])); } catch {}
  });
  return key => collapsed.has(key);
}
