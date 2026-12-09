import { useCallback, useLayoutEffect, useState } from 'react';
import type { CardClickPreference, ThemePreference } from './types.ts';

export interface BrowserPreferences {
  cardClick: CardClickPreference;
  theme: ThemePreference;
}

export function readPreferences(): BrowserPreferences {
  let cardClick: CardClickPreference = 'codex';
  let theme: ThemePreference = 'system';
  try {
    if (localStorage.getItem('ai-board-card-click') === 'details')
      cardClick = 'details';
  } catch {}
  try {
    const saved = localStorage.getItem('ai-board-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch {}
  return { cardClick, theme };
}

export function savePreferences(
  previous: BrowserPreferences,
  next: BrowserPreferences,
) {
  let savedClick = false;
  try {
    if (next.cardClick !== previous.cardClick) {
      localStorage.setItem('ai-board-card-click', next.cardClick);
      savedClick = true;
    }
    if (next.theme !== previous.theme)
      localStorage.setItem('ai-board-theme', next.theme);
  } catch {
    if (savedClick) {
      try {
        localStorage.setItem('ai-board-card-click', previous.cardClick);
      } catch {}
    }
    throw new Error(
      'Could not save browser preferences. Allow browser storage and try again.',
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
