import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsDialog } from './settings-dialog.tsx';
import { usePreferences } from '../lib/preferences.ts';
import type { BoardSnapshot } from '../lib/types.ts';

const persistence = vi.hoisted(() => ({
  values: new Map<string, string>(),
  writes: [] as string[],
  error: null as Error | null,
  barrier: null as Promise<void> | null,
}));
vi.mock('../../../public/preferences.js', () => ({
  preferenceStorage: {
    getItem: (key: string) => persistence.values.get(key) ?? null,
    setItem(key: string, value: string) {
      persistence.values.set(key, value);
      persistence.writes.push(key);
    },
    async whenSaved() {
      await persistence.barrier;
      if (persistence.error) throw persistence.error;
    },
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let root: Root;
let container: HTMLDivElement;
const saved = vi.fn();
let restoreAnimate: (() => void) | undefined;
function board(): BoardSnapshot {
  return {
    serverNow: Date.now(),
    historySince: 0,
    hasMore: false,
    loadedDays: 1,
    lastSync: null,
    refreshing: false,
    githubRefreshing: false,
    sources: {},
    columnLayout: null,
    pollSeconds: 60,
    tasks: [],
    todos: [],
    instances: [{ id: 'demo', name: 'Codex', enabled: true, custom: false }],
    autoResolve: {
      enabled: false,
      resolvePulls: true,
      delaySeconds: 30,
      shortTaskSeconds: 120,
      maxUserMessages: 3,
    },
  };
}
function Harness({ snapshot }: { snapshot: BoardSnapshot }) {
  const [open, setOpen] = useState(true);
  const preferences = usePreferences();
  return (
    <>
      <button id="reopen" onClick={() => setOpen(true)}>
        Settings
      </button>
      <SettingsDialog
        board={snapshot}
        open={open}
        onClose={() => setOpen(false)}
        onSaved={saved}
        cardClick={preferences.cardClick}
        theme={preferences.theme}
        soundEnabled={preferences.soundEnabled}
        onPreferencesChange={preferences.onSaved}
        notify={() => {}}
      />
    </>
  );
}
const el = <T extends HTMLElement>(id: string) =>
  container.querySelector<T>(`#${id}`)!;
const click = (id: string) => act(() => el(id).click());
async function select(id: string, value: string) {
  await act(() => {
    const input = el<HTMLSelectElement>(id);
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function submit() {
  await act(() => {
    el('settings-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  persistence.values.clear();
  persistence.writes = [];
  persistence.error = null;
  persistence.barrier = null;
  document.documentElement.dataset.theme = 'system';
  saved.mockReset();
  vi.stubGlobal('matchMedia', () =>
    Object.assign(new EventTarget(), { matches: true }),
  );
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function () {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function () {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200 })),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  restoreAnimate?.();
  restoreAnimate = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('keeps unsaved controls through background snapshots and discards them on cancel', async () => {
  const snapshot = board();
  await act(() => root.render(<Harness snapshot={snapshot} />));
  await click('card-click-details');
  await select('theme', 'dark');
  await act(() =>
    root.render(
      <Harness snapshot={{ ...snapshot, lastSync: '2026-12-09T12:00:00Z' }} />,
    ),
  );
  expect(el<HTMLInputElement>('card-click-details').checked).toBe(true);
  expect(el<HTMLSelectElement>('theme').value).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('system');
  await click('cancel-settings');
  await click('reopen');
  expect(el<HTMLInputElement>('card-click-codex').checked).toBe(true);
  expect(el<HTMLSelectElement>('theme').value).toBe('system');
  expect(saved).not.toHaveBeenCalled();
});

it('retains failed settings edits, then saves them in the existing endpoint order', async () => {
  let rejectSettings = true;
  const requests: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      requests.push({ path, body: JSON.parse(String(init?.body)) });
      if (path === '/api/settings' && rejectSettings) {
        rejectSettings = false;
        return new Response('{"error":"Please retry saving settings."}', {
          status: 503,
        });
      }
      return new Response('{}', { status: 200 });
    }),
  );
  await act(() => root.render(<Harness snapshot={board()} />));
  await click('auto-resolve-enabled');
  await click('card-click-details');
  await select('theme', 'dark');
  await submit();
  expect(el('settings-error').textContent).toBe(
    'Please retry saving settings.',
  );
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(true);
  expect(el<HTMLInputElement>('auto-resolve-enabled').checked).toBe(true);
  expect(document.documentElement.dataset.theme).toBe('system');
  await submit();
  expect(requests.map((request) => request.path)).toEqual([
    '/api/instances',
    '/api/settings',
    '/api/instances',
    '/api/settings',
  ]);
  expect(requests[3].body).toMatchObject({ autoResolve: { enabled: true } });
  expect(persistence.values.get('ai-board-card-click')).toBe('details');
  expect(persistence.values.get('ai-board-theme')).toBe('dark');
  expect(localStorage.getItem('ai-board-card-click')).toBeNull();
  expect(localStorage.getItem('ai-board-theme')).toBeNull();
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(saved).toHaveBeenCalledOnce();
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(false);
});

it('blocks dismissal and editing while the save request is pending', async () => {
  const pending = deferred<Response>();
  let reads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      ++reads === 1
        ? pending.promise
        : Promise.resolve(new Response('{}', { status: 200 })),
    ),
  );
  await act(() => root.render(<Harness snapshot={board()} />));
  await submit();
  expect(el<HTMLButtonElement>('cancel-settings').disabled).toBe(true);
  expect(el<HTMLInputElement>('card-click-details').disabled).toBe(true);
  await act(() =>
    el('settings-dialog').dispatchEvent(
      new Event('cancel', { bubbles: false, cancelable: true }),
    ),
  );
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(true);
  await act(() => pending.resolve(new Response('{}', { status: 200 })));
});

function animatedSections() {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => media);
  const original = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'animate',
  );
  restoreAnimate = () => {
    if (original)
      Object.defineProperty(HTMLElement.prototype, 'animate', original);
    else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  };
  const playbacks: {
    frames: Keyframe[];
    animation: {
      cancel: ReturnType<typeof vi.fn>;
      onfinish: (() => void) | null;
    };
  }[] = [];
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: vi.fn((frames: Keyframe[]) => {
      const animation = {
        cancel: vi.fn(),
        onfinish: null as (() => void) | null,
      };
      playbacks.push({ frames, animation });
      return animation as unknown as Animation;
    }),
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 300,
        bottom: 300,
        width: 300,
        height: this.classList.contains('settings-section-body') ? 240 : 100,
        toJSON: () => ({}),
      };
    },
  );
  return { media, playbacks };
}
const toggleSection = () =>
  act(() =>
    el('auto-resolve-section').querySelector<HTMLElement>('summary')!.click(),
  );

it('opens a collapsed section for validation and cancels an in-flight close immediately', async () => {
  const { playbacks } = animatedSections();
  await act(() => root.render(<Harness snapshot={board()} />));
  const section = el<HTMLDetailsElement>('auto-resolve-section');
  const reveal = el('auto-resolve-section-content');
  expect(section.open).toBe(false);
  let openDuringValidation = false;
  el('auto-resolve-delay').addEventListener(
    'invalid',
    () => {
      openDuringValidation = section.open;
    },
    { once: true },
  );
  await act(() =>
    el('auto-resolve-delay').dispatchEvent(
      new Event('invalid', { cancelable: true }),
    ),
  );
  expect(openDuringValidation).toBe(true);
  expect(section.open).toBe(true);
  expect(playbacks).toHaveLength(0);
  await toggleSection();
  expect(section.open).toBe(true);
  expect(reveal.hasAttribute('inert')).toBe(true);
  await act(() =>
    el('auto-resolve-delay').dispatchEvent(
      new Event('invalid', { cancelable: true }),
    ),
  );
  expect(section.open).toBe(true);
  expect(playbacks[0].animation.cancel).toHaveBeenCalled();
  expect(reveal.style.overflow).toBe('');
  expect(reveal.hasAttribute('inert')).toBe(false);
});

it('reverses section animations from the current height and settles the latest target', async () => {
  const { playbacks } = animatedSections();
  await act(() => root.render(<Harness snapshot={board()} />));
  const section = el<HTMLDetailsElement>('auto-resolve-section');
  const reveal = el('auto-resolve-section-content');
  await toggleSection();
  expect(reveal.style.overflow).toBe('hidden');
  await act(() => el('auto-resolve-delay').focus());
  await toggleSection();
  expect(section.open).toBe(true);
  expect(reveal.hasAttribute('inert')).toBe(true);
  expect(document.activeElement).toBe(section.querySelector('summary'));
  await toggleSection();
  expect(playbacks[0].animation.cancel).toHaveBeenCalled();
  expect(playbacks[1].animation.cancel).toHaveBeenCalled();
  expect(playbacks[2].frames[0].height).toBe('100px');
  await act(() => playbacks[2].animation.onfinish?.());
  expect(section.open).toBe(true);
  expect(reveal.hasAttribute('inert')).toBe(false);
  expect(reveal.style.overflow).toBe('');
  await toggleSection();
  await act(() => playbacks[3].animation.onfinish?.());
  expect(section.open).toBe(false);
  expect(section.querySelector('summary')?.getAttribute('aria-expanded')).toBe(
    'false',
  );
});

it('settles active section motion and uses immediate toggles after reduced motion is enabled', async () => {
  const { media, playbacks } = animatedSections();
  await act(() => root.render(<Harness snapshot={board()} />));
  await toggleSection();
  await act(() => {
    media.matches = true;
    media.dispatchEvent(new Event('change'));
  });
  expect(playbacks[0].animation.cancel).toHaveBeenCalled();
  expect(el('auto-resolve-section-content').style.overflow).toBe('');
  expect(el<HTMLDetailsElement>('auto-resolve-section').open).toBe(true);
  await toggleSection();
  expect(el<HTMLDetailsElement>('auto-resolve-section').open).toBe(false);
  expect(playbacks).toHaveLength(1);
});

it('settles section motion when the settings dialog closes and preserves expanded sections on reopening', async () => {
  const { playbacks } = animatedSections();
  await act(() => root.render(<Harness snapshot={board()} />));
  await toggleSection();
  await click('cancel-settings');
  expect(playbacks[0].animation.cancel).toHaveBeenCalled();
  expect(el('auto-resolve-section-content').style.overflow).toBe('');
  await click('reopen');
  expect(el<HTMLDetailsElement>('auto-resolve-section').open).toBe(true);
  expect(playbacks).toHaveLength(1);
});

it('retains the preference draft after a durable save failure and requeues the selections on retry', async () => {
  persistence.error = new Error('Board preference request failed.');
  await act(() => root.render(<Harness snapshot={board()} />));
  await click('card-click-details');
  await select('theme', 'dark');
  await submit();
  expect(el('settings-error').textContent).toBe(
    'Could not save board preferences. Check the board connection and try Save again.',
  );
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(true);
  expect(el<HTMLInputElement>('card-click-details').checked).toBe(true);
  expect(el<HTMLSelectElement>('theme').value).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('system');
  expect(saved).not.toHaveBeenCalled();
  persistence.error = null;
  await submit();
  expect(persistence.writes).toEqual([
    'ai-board-card-click',
    'ai-board-theme',
    'ai-board-sound',
    'ai-board-card-click',
    'ai-board-theme',
    'ai-board-sound',
  ]);
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(false);
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(localStorage.getItem('ai-board-theme')).toBeNull();
});

it('keeps settings locked until the board acknowledges durable preference writes', async () => {
  const pending = deferred<void>();
  persistence.barrier = pending.promise;
  await act(() => root.render(<Harness snapshot={board()} />));
  await click('card-click-details');
  await submit();
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(true);
  expect(el<HTMLButtonElement>('cancel-settings').disabled).toBe(true);
  expect(saved).not.toHaveBeenCalled();
  await act(() => pending.resolve());
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(false);
  expect(saved).toHaveBeenCalledOnce();
});
