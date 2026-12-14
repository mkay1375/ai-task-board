import { useCallback, useLayoutEffect, useState } from 'react';
import type { CardClickPreference, ThemePreference } from './types.ts';
import { preferenceStorage } from '../../../public/preferences.js';

export interface BrowserPreferences {
  cardClick: CardClickPreference;
  theme: ThemePreference;
  soundEnabled: boolean;
}

export function readPreferences(): BrowserPreferences {
  let cardClick: CardClickPreference = 'codex';
  let theme: ThemePreference = 'system';
  try {
    if (preferenceStorage.getItem('ai-board-card-click') === 'details')
      cardClick = 'details';
  } catch {}
  try {
    const saved = preferenceStorage.getItem('ai-board-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch {}
  let soundEnabled = true;
  try {
    soundEnabled = preferenceStorage.getItem('ai-board-sound') !== 'false';
  } catch {}
  return { cardClick, theme, soundEnabled };
}

export async function savePreferences(
  _previous: BrowserPreferences,
  next: BrowserPreferences,
): Promise<void> {
  try {
    // Reassert all values so Save can retry a write with an uncertain result.
    preferenceStorage.setItem('ai-board-card-click', next.cardClick);
    preferenceStorage.setItem('ai-board-theme', next.theme);
    preferenceStorage.setItem('ai-board-sound', String(next.soundEnabled));
    await preferenceStorage.whenSaved();
  } catch {
    throw new Error(
      'Could not save board preferences. Check the board connection and try Save again.',
    );
  }
}

export function usePreferences() {
  const [preferences, setPreferences] = useState(readPreferences);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
  }, [preferences.theme]);
  const onSaved = useCallback((next: BrowserPreferences) => {
    document.documentElement.dataset.theme = next.theme;
    setPreferences(next);
  }, []);
  return { ...preferences, onSaved };
}
