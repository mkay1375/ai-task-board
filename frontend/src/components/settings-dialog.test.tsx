import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsDialog } from './settings-dialog.tsx';
import { usePreferences } from '../lib/preferences.ts';
import type { BoardSnapshot } from '../lib/types.ts';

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
  expect(localStorage.getItem('ai-board-card-click')).toBe('details');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(saved).toHaveBeenCalledOnce();
  expect(el<HTMLDialogElement>('settings-dialog').open).toBe(false);
});

it('blocks dismissal and editing while the save request is pending', async () => {
  const pending = deferred<Response>();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => pending.promise),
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
