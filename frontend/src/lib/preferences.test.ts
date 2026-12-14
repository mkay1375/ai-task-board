import { afterEach, expect, it, vi } from 'vitest';
import { preferenceStorage } from '../../../public/preferences.js';
import { resetTestPreferences } from '../test/preference-storage.ts';
import { readPreferences, savePreferences } from './preferences.ts';

vi.mock('../../../public/preferences.js', async () => ({
  preferenceStorage: (await import('../test/preference-storage.ts'))
    .testPreferenceStorage,
}));
afterEach(() => {
  vi.restoreAllMocks();
  resetTestPreferences();
  localStorage.clear();
});

it('defaults to Codex and System when saved board preferences are absent or unavailable', () => {
  expect(readPreferences()).toEqual({
    cardClick: 'codex',
    theme: 'system',
    soundEnabled: true,
  });
  vi.spyOn(preferenceStorage, 'getItem').mockImplementation(() => {
    throw new Error('Unavailable');
  });
  expect(readPreferences()).toEqual({
    cardClick: 'codex',
    theme: 'system',
    soundEnabled: true,
  });
});
it('reads canonical board preferences rather than stale browser import values', () => {
  localStorage.setItem('ai-board-theme', 'light');
  localStorage.setItem('ai-board-card-click', 'codex');
  preferenceStorage.setItem('ai-board-theme', 'dark');
  preferenceStorage.setItem('ai-board-card-click', 'details');
  preferenceStorage.setItem('ai-board-sound', 'false');
  expect(readPreferences()).toEqual({
    cardClick: 'details',
    theme: 'dark',
    soundEnabled: false,
  });
});
it('waits for durable acknowledgement and never writes browser storage', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(preferenceStorage, 'whenSaved').mockReturnValue(pending);
  const browserWrite = vi.spyOn(Storage.prototype, 'setItem');
  const saving = savePreferences(
    { cardClick: 'codex', theme: 'system', soundEnabled: true },
    { cardClick: 'details', theme: 'dark', soundEnabled: false },
  );
  let saved = false;
  void saving.then(() => {
    saved = true;
  });
  await Promise.resolve();
  expect(saved).toBe(false);
  expect(browserWrite).not.toHaveBeenCalled();
  release();
  await saving;
  expect(readPreferences()).toEqual({
    cardClick: 'details',
    theme: 'dark',
    soundEnabled: false,
  });
});
it('requeues unchanged selections after failure and awaits their retry', async () => {
  const next = {
    cardClick: 'details',
    theme: 'dark',
    soundEnabled: false,
  } as const;
  const whenSaved = vi
    .spyOn(preferenceStorage, 'whenSaved')
    .mockRejectedValueOnce(new Error('Lost response'));
  await expect(savePreferences(next, next)).rejects.toThrow(
    'Could not save board preferences. Check the board connection and try Save again.',
  );
  const write = vi.spyOn(preferenceStorage, 'setItem');
  whenSaved.mockResolvedValue(undefined);
  await savePreferences(next, next);
  expect(write.mock.calls).toEqual([
    ['ai-board-card-click', 'details'],
    ['ai-board-theme', 'dark'],
    ['ai-board-sound', 'false'],
  ]);
  expect(whenSaved).toHaveBeenCalledTimes(2);
});
