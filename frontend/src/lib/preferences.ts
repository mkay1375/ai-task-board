import { useCallback, useLayoutEffect, useState } from 'react';
import type { CardClickPreference, ThemePreference } from './types.ts';
import { preferenceStorage } from '../../../public/preferences.js';

export interface BrowserPreferences {
  cardClick: CardClickPreference;
  theme: ThemePreference;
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
  return { cardClick, theme };
}

export async function savePreferences(
  _previous: BrowserPreferences,
  next: BrowserPreferences,
): Promise<void> {
  try {
    // Reassert both values so Save can retry a write with an uncertain result.
    preferenceStorage.setItem('ai-board-card-click', next.cardClick);
    preferenceStorage.setItem('ai-board-theme', next.theme);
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
