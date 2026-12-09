import { afterEach, expect, it, vi } from 'vitest';
import { readPreferences, savePreferences } from './preferences.ts';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('defaults to Codex and System when saved browser preferences are absent or unavailable', () => {
  expect(readPreferences()).toEqual({ cardClick: 'codex', theme: 'system' });
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  expect(readPreferences()).toEqual({ cardClick: 'codex', theme: 'system' });
});

it('rolls back a saved click preference if saving the theme fails', () => {
  localStorage.setItem('ai-board-card-click', 'codex');
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === 'ai-board-theme') throw new Error('Storage full');
    write.call(this, key, value);
  });
  expect(() =>
    savePreferences(
      { cardClick: 'codex', theme: 'system' },
      { cardClick: 'details', theme: 'dark' },
    ),
  ).toThrow('Could not save browser preferences');
  expect(localStorage.getItem('ai-board-card-click')).toBe('codex');
  expect(document.documentElement.dataset.theme).not.toBe('dark');
});
