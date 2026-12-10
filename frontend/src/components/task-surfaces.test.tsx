import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardSnapshot, TaskEntry } from '../lib/types.ts';
import type { TaskActions } from '../lib/task-actions.ts';
import { TaskCard } from './task-card.tsx';
import {
  InlineEditor,
  StatusView,
  TaskMarkdown,
  useNativeDialog,
} from './task-shared.tsx';

const snapshot = (): BoardSnapshot => ({
  serverNow: Date.now(),
  historySince: 0,
  hasMore: false,
  loadedDays: 1,
  lastSync: null,
  refreshing: false,
  githubRefreshing: false,
  sources: {},
  columnLayout: null,
  instances: [{ id: 'demo', name: 'Codex', enabled: true, custom: false }],
  autoResolve: {
    enabled: false,
    resolvePulls: true,
    delaySeconds: 30,
    shortTaskSeconds: 120,
    maxUserMessages: 3,
  },
  tasks: [],
  todos: [],
  pollSeconds: 60,
});
const entry = (): TaskEntry => ({
  kind: 'chat',
  lane: 'open',
  task: {
    id: 'sample',
    instanceId: 'demo',
    title: 'Sample task',
    codexStatus: 'Codex running',
    note: 'An existing note.',
    openUrl: 'codex://threads/sample',
    cwd: '/workspace/demo-project',
  },
  status: { kind: 'progress', label: 'Codex running', icon: 'clock' },
});
const actions = (): TaskActions => ({
  pending: new Map(),
  moveErrors: new Map(),
  autoPending: new Set(),
  cancelPending: new Set(),
  terminalPending: new Set(),
  error: '',
  announcement: '',
  notify: vi.fn(),
  moveTask: vi.fn(async () => {}),
  markColumnDone: vi.fn(async () => {}),
  setAutoResolve: vi.fn(async () => {}),
  cancelAutoResolve: vi.fn(async () => {}),
  editTask: vi.fn(async () => {}),
  openTerminal: vi.fn(async () => {}),
  linkPull: vi.fn(async () => {}),
  menuTask: null,
  menuFocus: undefined,
  showMenu: vi.fn(),
  closeMenu: vi.fn(),
  focusMenu: vi.fn(),
});
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
    this: Element,
    selector,
  ) {
    return selector === ':popover-open'
      ? this.getAttribute('data-test-popover') === 'open'
      : matches.call(this, selector);
  });
  Object.assign(HTMLElement.prototype, {
    showPopover() {
      (this as HTMLElement).setAttribute('data-test-popover', 'open');
    },
    hidePopover() {
      (this as HTMLElement).removeAttribute('data-test-popover');
    },
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('task Markdown parity', () => {
  it('keeps title block markers literal while rendering inline formatting without nested links', () => {
    container.innerHTML = renderToStaticMarkup(
      <TaskMarkdown
        text={'# **Heading**\n- [reference](https://example.com)'}
        title
      />,
    );
    expect(container.textContent).toBe('# Heading\n- reference');
    expect(container.querySelector('strong')?.textContent).toBe('Heading');
    expect(container.querySelectorAll('h1,ul,li,a')).toHaveLength(0);
    expect(container.querySelectorAll('br')).toHaveLength(1);
  });
  it('renders soft line breaks and literal HTML without executing markup or fetching images', () => {
    container.innerHTML = renderToStaticMarkup(
      <TaskMarkdown
        text={
          'First line\nSecond line\n\n<div>\nLiteral text\n</div>\n\n![Image description](https://example.com/private.png)\n\n[Unsafe](javascript:alert(1))'
        }
      />,
    );
    expect(container.querySelectorAll('br').length).toBeGreaterThanOrEqual(3);
    expect(container.textContent).toContain('<div>');
    expect(container.textContent).toContain('</div>');
    expect(container.textContent).toContain('Image description');
    expect(container.querySelectorAll('img,script')).toHaveLength(0);
    expect(container.querySelector('a')?.getAttribute('href')).not.toContain(
      'javascript:',
    );
  });
  it('uses the single-line placeholder only for explicitly pending titles', () => {
    expect(
      renderToStaticMarkup(<TaskMarkdown text="A title" title />),
    ).not.toContain('task-title-placeholder');
    const pending = renderToStaticMarkup(
      <TaskMarkdown text="" title pending />,
    );
    expect(pending).toContain('task-title-placeholder');
    expect(pending).toContain('Waiting for a title');
  });
});

it('advances running time from a fixed server snapshot instead of freezing its clock', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  const board = snapshot();
  board.serverNow = 120000;
  const item = entry();
  item.task.turn = { id: 'turn', startedAt: 60000 };
  await act(() => root.render(<StatusView entry={item} board={board} />));
  expect(container.textContent).toContain('1m 0s');
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(container.textContent).toContain('1m 2s');
});

it('locks all pending card actions and exposes slow feedback while preserving a keyboard exit', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  const item = entry();
  const controller = actions();
  controller.pending = new Map([
    [item.task.id, { lane: 'resolved', startedAt: Date.now() }],
  ]);
  const onOpenDetails = vi.fn();
  await act(() =>
    root.render(
      <TaskCard
        entry={item}
        board={snapshot()}
        cardClick="codex"
        actions={controller}
        onOpenDetails={onOpenDetails}
      />,
    ),
  );
  const card = container.querySelector('.task-card')!;
  expect(card.getAttribute('data-task-pending')).toBe('resolved');
  expect(card.getAttribute('tabindex')).toBe('-1');
  expect(card.querySelectorAll('a[href]')).toHaveLength(0);
  expect(
    [...card.querySelectorAll<HTMLButtonElement>('button')].every(
      (button) => button.disabled,
    ),
  ).toBe(true);
  await act(() =>
    card.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  expect(onOpenDetails).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(card.textContent).toContain('Still resolving');
  expect(card.textContent).toContain('Taking longer than usual.');
});

it('retains the editor draft through server snapshots and rejects empty titles', async () => {
  const item = entry();
  const controller = actions();
  const finish = vi.fn();
  await act(() =>
    root.render(
      <InlineEditor
        task={item.task}
        field="title"
        actions={controller}
        onFinish={finish}
      />,
    ),
  );
  const input = container.querySelector('textarea')!;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!.set!;
  await act(() => {
    setter.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(() =>
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
  expect(controller.editTask).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Enter a task title.');
  await act(() => {
    setter.call(input, 'A draft title');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(() =>
    root.render(
      <InlineEditor
        task={{ ...item.task, title: 'A new server title' }}
        field="title"
        actions={controller}
        onFinish={finish}
      />,
    ),
  );
  expect(input.value).toBe('A draft title');
});

function visibleRects() {
  return [new DOMRect(0, 0, 24, 24)] as unknown as DOMRectList;
}
it('restores focus to an available menu action when a pushed snapshot removes the focused action', async () => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
    visibleRects,
  );
  const item = entry();
  item.task.autoResolveOverride = true;
  const controller = actions();
  controller.menuTask = item.task.id;
  controller.menuFocus = 'reset';
  const render = (next: TaskEntry) => (
    <TaskCard
      entry={next}
      board={snapshot()}
      cardClick="codex"
      actions={controller}
      onOpenDetails={vi.fn()}
    />
  );
  await act(() => root.render(render(item)));
  const reset = container.querySelector('[data-more-action="reset"]');
  expect(document.activeElement).toBe(reset);
  await act(() =>
    root.render(
      render({ ...item, task: { ...item.task, autoResolveOverride: null } }),
    ),
  );
  expect(reset?.isConnected).toBe(false);
  expect(document.activeElement).toBe(
    container.querySelector('[data-more-action="rename"]'),
  );
  expect(
    container
      .querySelector('.card-more-menu')
      ?.getAttribute('data-test-popover'),
  ).toBe('open');
  expect(controller.closeMenu).not.toHaveBeenCalled();
});
it('does not steal unrelated focus when a background snapshot removes a menu action', async () => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
    visibleRects,
  );
  const item = entry();
  item.task.autoResolveOverride = true;
  const controller = actions();
  controller.menuTask = item.task.id;
  controller.menuFocus = 'reset';
  await act(() =>
    root.render(
      <TaskCard
        entry={item}
        board={snapshot()}
        cardClick="codex"
        actions={controller}
        onOpenDetails={vi.fn()}
      />,
    ),
  );
  const unrelated = document.createElement('button');
  unrelated.textContent = 'Other control';
  document.body.append(unrelated);
  unrelated.focus();
  await act(() =>
    root.render(
      <TaskCard
        entry={{ ...item, task: { ...item.task, autoResolveOverride: null } }}
        board={snapshot()}
        cardClick="codex"
        actions={controller}
        onOpenDetails={vi.fn()}
      />,
    ),
  );
  expect(document.activeElement).toBe(unrelated);
  expect(controller.closeMenu).not.toHaveBeenCalled();
  unrelated.remove();
});
it('closes an open task menu when its anchor becomes hidden', async () => {
  let hidden = false;
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
    function (this: HTMLElement) {
      return hidden && this.classList.contains('card-more-trigger')
        ? ([] as unknown as DOMRectList)
        : visibleRects();
    },
  );
  const item = entry();
  const controller = actions();
  controller.menuTask = item.task.id;
  const render = () => (
    <TaskCard
      entry={item}
      board={snapshot()}
      cardClick="codex"
      actions={controller}
      onOpenDetails={vi.fn()}
    />
  );
  await act(() => root.render(render()));
  expect(
    container
      .querySelector('.card-more-menu')
      ?.getAttribute('data-test-popover'),
  ).toBe('open');
  hidden = true;
  await act(() => root.render(render()));
  expect(controller.closeMenu).toHaveBeenCalledOnce();
  expect(
    container
      .querySelector('.card-more-menu')
      ?.hasAttribute('data-test-popover'),
  ).toBe(false);
});
it('clears a backdrop pointer gesture when a native dialog closes before reopening', async () => {
  const close = vi.fn();
  const prototype = HTMLDialogElement.prototype;
  const oldShow = Object.getOwnPropertyDescriptor(prototype, 'showModal');
  const oldClose = Object.getOwnPropertyDescriptor(prototype, 'close');
  Object.defineProperty(prototype, 'showModal', {
    configurable: true,
    value() {
      (this as HTMLDialogElement).setAttribute('open', '');
    },
  });
  Object.defineProperty(prototype, 'close', {
    configurable: true,
    value() {
      (this as HTMLDialogElement).removeAttribute('open');
      (this as HTMLDialogElement).dispatchEvent(new Event('close'));
    },
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  function Harness({ open }: { open: boolean }) {
    const ref = useRef<HTMLDialogElement>(null);
    useNativeDialog(ref, open, close);
    return <dialog ref={ref}>Synthetic dialog</dialog>;
  }
  try {
    await act(() => root.render(<Harness open />));
    const dialog = container.querySelector('dialog')!;
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 50, 50),
    );
    dialog.dispatchEvent(
      new MouseEvent('pointerdown', {
        bubbles: true,
        button: 0,
        clientX: 80,
        clientY: 80,
      }),
    );
    await act(() => dialog.close());
    await act(() => root.render(<Harness open={false} />));
    await act(() => root.render(<Harness open />));
    dialog.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: 80, clientY: 80 }),
    );
    expect(close).not.toHaveBeenCalled();
    dialog.dispatchEvent(
      new MouseEvent('pointerdown', {
        bubbles: true,
        button: 0,
        clientX: 80,
        clientY: 80,
      }),
    );
    dialog.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: 80, clientY: 80 }),
    );
    expect(close).toHaveBeenCalledOnce();
  } finally {
    if (oldShow) Object.defineProperty(prototype, 'showModal', oldShow);
    else Reflect.deleteProperty(prototype, 'showModal');
    if (oldClose) Object.defineProperty(prototype, 'close', oldClose);
    else Reflect.deleteProperty(prototype, 'close');
  }
});
