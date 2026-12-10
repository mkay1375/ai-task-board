import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createCardMotion,
  createTaskTextMotion,
  useTaskHighlights,
} from './card-motion.ts';
import type { TaskEntry } from './types.ts';

interface FakeAnimation {
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
}
interface Playback {
  element: HTMLElement;
  frames: Keyframe[];
  duration: number;
  animation: FakeAnimation;
}
const originalAnimate = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'animate',
);
const controllers: { destroy(): void }[] = [];
afterEach(() => {
  controllers.forEach((controller) => controller.destroy());
  controllers.length = 0;
  if (originalAnimate)
    Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
  else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function animationFixture() {
  vi.useFakeTimers();
  const playbacks: Playback[] = [];
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value(
      this: HTMLElement,
      frames: Keyframe[],
      options: { duration: number },
    ) {
      const animation: FakeAnimation = { cancel: vi.fn(), onfinish: null };
      playbacks.push({
        element: this,
        frames,
        duration: options.duration,
        animation,
      });
      return animation as unknown as Animation;
    },
  });
  const media = Object.assign(new EventTarget(), {
    matches: false,
  }) as unknown as MediaQueryList;
  return { playbacks, media };
}
function boardFixture() {
  const animation = animationFixture();
  const root = document.createElement('div');
  const open = document.createElement('section');
  open.className = 'lane';
  open.id = 'lane-open';
  const later = document.createElement('section');
  later.className = 'lane';
  later.id = 'lane-later';
  const first = document.createElement('ul');
  const second = document.createElement('ul');
  open.append(first);
  later.append(second);
  root.append(open, later);
  document.body.append(root);
  const card = document.createElement('li');
  card.className = 'task-card';
  card.dataset.highlightKey = 'chat:demo';
  card.innerHTML = '<button id="demo-control">Example task</button>';
  first.append(card);
  let rect = { left: 0, top: 0, width: 300, height: 140 };
  vi.spyOn(card, 'getBoundingClientRect').mockImplementation(
    () => ({ ...rect }) as DOMRect,
  );
  const motion = createCardMotion(root, animation.media);
  controllers.push(motion);
  return {
    ...animation,
    root,
    card,
    first,
    second,
    motion,
    rect: (next: typeof rect) => {
      rect = next;
    },
  };
}
it('uses an inert cross-lane copy and retains in-flight animation through metadata snapshots', () => {
  const f = boardFixture();
  f.motion.update('same filters', 'open');
  f.second.append(f.card);
  f.rect({ left: 400, top: 50, width: 300, height: 140 });
  f.motion.update('same filters', 'later');
  const ghost = document.querySelector<HTMLElement>('.card-motion-ghost');
  expect(ghost?.inert).toBe(true);
  expect(ghost?.getAttribute('aria-hidden')).toBe('true');
  expect(ghost?.querySelector('[id]')).toBeNull();
  expect(f.playbacks.map((value) => value.duration)).toEqual([520, 520]);
  f.card.setAttribute('data-title', 'Metadata changed');
  f.rect({ left: 420, top: 70, width: 300, height: 140 });
  f.motion.update('same filters', 'later');
  expect(f.playbacks).toHaveLength(2);
  expect(
    f.playbacks.every((value) => !value.animation.cancel.mock.calls.length),
  ).toBe(true);
  f.playbacks.forEach((value) => value.animation.onfinish?.());
  expect(document.querySelector('.card-motion-ghost')).toBeNull();
});
it('skips filter changes and active drag snapshots, and clears overlays on scroll or reduced motion', () => {
  const f = boardFixture();
  f.motion.update('all', 'open');
  f.root.classList.add('card-dragging');
  document.body.append(f.card);
  f.motion.update('all', 'open');
  f.first.append(f.card);
  f.root.classList.remove('card-dragging');
  f.motion.update('all', 'open');
  expect(f.playbacks).toHaveLength(0);
  f.second.append(f.card);
  f.rect({ left: 400, top: 50, width: 300, height: 140 });
  f.motion.update('filtered', 'later');
  expect(f.playbacks).toHaveLength(0);
  f.first.append(f.card);
  f.rect({ left: 0, top: 0, width: 300, height: 140 });
  f.motion.update('filtered', 'open');
  expect(f.playbacks).toHaveLength(2);
  document.dispatchEvent(new Event('scroll'));
  expect(document.querySelector('.card-motion-ghost')).toBeNull();
  Object.assign(f.media, { matches: true });
  f.media.dispatchEvent(new Event('change'));
  f.second.append(f.card);
  f.motion.update('filtered', 'later');
  expect(f.playbacks).toHaveLength(2);
});
it('fades rich-text changes without replacing canonical controls or restarting on unchanged text', () => {
  const { playbacks, media } = animationFixture();
  const card = document.createElement('li');
  card.className = 'task-card';
  card.innerHTML =
    '<div class="card-title-row"><h3><button>Original title</button></h3></div><div class="task-note"><p>Original note</p></div>';
  document.body.append(card);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return {
        left: 30,
        top: 40,
        width: 280,
        height: this.textContent?.includes('Updated') ? 44 : 22,
      } as DOMRect;
    },
  );
  const motion = createTaskTextMotion(card, media);
  controllers.push(motion);
  motion.update();
  const title = card.querySelector('h3')!;
  title.innerHTML = '<button><strong>Updated title</strong></button>';
  card.querySelector('.task-note')!.innerHTML =
    '<p>Updated note<br>Second line</p>';
  const button = title.querySelector('button');
  const click = vi.fn();
  button?.addEventListener('click', click);
  motion.update();
  button?.click();
  expect(click).toHaveBeenCalledOnce();
  expect(title.querySelector('button')).toBe(button);
  expect(playbacks.map((value) => value.duration)).toEqual([
    180, 320, 180, 320,
  ]);
  expect(playbacks[1].frames.map((frame) => frame.height)).toEqual([
    '22px',
    '44px',
  ]);
  const ghosts = [
    ...document.querySelectorAll<HTMLElement>('.task-text-ghost'),
  ];
  expect(ghosts).toHaveLength(2);
  expect(
    ghosts.every(
      (ghost) => ghost.inert && ghost.getAttribute('aria-hidden') === 'true',
    ),
  ).toBe(true);
  motion.update();
  expect(playbacks).toHaveLength(4);
  expect(
    playbacks.every((value) => !value.animation.cancel.mock.calls.length),
  ).toBe(true);
  window.dispatchEvent(new Event('resize'));
  expect(document.querySelectorAll('.task-text-ghost')).toHaveLength(0);
  expect(title.style.height).toBe('');
});
it('skips title control-only changes and cleans superseded rich-text overlays', () => {
  const { playbacks, media } = animationFixture();
  const card = document.createElement('li');
  card.innerHTML =
    '<div class="card-title-row"><h3><a>Same title</a></h3></div><p class="task-note">Original note</p>';
  document.body.append(card);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 200,
    height: 20,
  } as DOMRect);
  const motion = createTaskTextMotion(card, media);
  controllers.push(motion);
  motion.update();
  card.querySelector('h3')!.innerHTML =
    '<button><strong>Same title</strong></button>';
  card.querySelector('.task-note')!.textContent = 'New note';
  motion.update();
  expect(playbacks).toHaveLength(2);
  const old = [...playbacks];
  card.querySelector('.task-note')!.textContent = 'Latest note';
  motion.update();
  expect(old.every((value) => value.animation.cancel.mock.calls.length)).toBe(
    true,
  );
  old.forEach((value) => value.animation.onfinish?.());
  expect(document.querySelectorAll('.task-text-ghost')).toHaveLength(1);
  motion.destroy();
  expect(document.querySelectorAll('.task-text-ghost')).toHaveLength(0);
});
it('keeps task highlights anchored to activity changes and expires after 1.8 seconds', async () => {
  vi.useFakeTimers();
  const environment = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let highlights = new Map<string, { kind: string; startedAt: number }>();
  function Harness({ entries }: { entries: TaskEntry[] }) {
    highlights = useTaskHighlights(entries);
    return null;
  }
  const running: TaskEntry = {
    kind: 'chat',
    lane: 'open',
    status: { kind: 'progress', icon: 'clock', label: 'Codex running' },
    task: {
      id: 'demo',
      instanceId: 'demo',
      title: 'Example',
      codexStatus: 'Codex running',
      turn: { id: 'turn' },
    },
  };
  const completed: TaskEntry = {
    ...running,
    status: { kind: 'complete', icon: 'check', label: 'Turn completed' },
    task: { ...running.task, codexStatus: 'Last turn completed' },
  };
  try {
    await act(() => root.render(<Harness entries={[running]} />));
    expect(highlights.size).toBe(0);
    await act(() => root.render(<Harness entries={[completed]} />));
    expect(highlights.get('chat:demo')?.kind).toBe('complete');
    const start = highlights.get('chat:demo')?.startedAt;
    await act(() =>
      root.render(
        <Harness
          entries={[
            {
              ...completed,
              task: { ...completed.task, title: 'Metadata title' },
            },
          ]}
        />,
      ),
    );
    expect(highlights.get('chat:demo')?.startedAt).toBe(start);
    await act(() => vi.advanceTimersByTimeAsync(1799));
    expect(highlights.size).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(highlights.size).toBe(0);
  } finally {
    await act(() => root.unmount());
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  }
});

it('clears in-flight movement overlays when a card pickup starts', () => {
  const f = boardFixture();
  f.motion.update('all', 'open');
  f.second.append(f.card);
  f.rect({ left: 400, top: 50, width: 300, height: 140 });
  f.motion.update('all', 'later');
  expect(document.querySelector('.card-motion-ghost')).not.toBeNull();
  f.root.dispatchEvent(new Event('board-card-drag-start', { bubbles: true }));
  expect(document.querySelector('.card-motion-ghost')).toBeNull();
  expect(
    f.playbacks.every((value) => value.animation.cancel.mock.calls.length),
  ).toBe(true);
});
