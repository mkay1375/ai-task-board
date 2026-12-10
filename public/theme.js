import { preferenceStorage } from './preferences.js';

export function initializeTheme(select, { deferred = false, storage = preferenceStorage } = {}) {
  let theme = 'system';
  try { theme = storage.getItem('ai-board-theme') || 'system'; } catch {}
  if (!['system', 'light', 'dark'].includes(theme)) theme = 'system';
  document.documentElement.dataset.theme = theme;
  if (select) {
    select.value = theme;
    if (!deferred) select.addEventListener('change', () => {
      try { controller.save(select.value); } catch {}
    });
  }
  const controller = {
    get value() { return theme; },
    reset() { if (select) select.value = theme; },
    save(value) {
      if (!['system', 'light', 'dark'].includes(value)) value = 'system';
      storage.setItem('ai-board-theme', value);
      theme = value;
      document.documentElement.dataset.theme = theme;
      if (select) select.value = theme;
    },
  };
  return controller;
}
