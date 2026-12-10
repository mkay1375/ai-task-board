import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useNativeDialog } from './native-dialog.ts';

let root: Root;
let container: HTMLDivElement;
function Harness({ canClose = true }: { canClose?: boolean }) {
  const [open, setOpen] = useState(true);
  const dialog = useNativeDialog(open, () => setOpen(false), canClose);
  return (
    <>
      <button id="open-dialog" onClick={() => setOpen(true)}>
        Open
      </button>
      <button id="hide-dialog" onClick={() => setOpen(false)}>
        Hide
      </button>
      <dialog id="test-dialog" {...dialog}>
        <button id="inside">Inside</button>
      </dialog>
    </>
  );
}
const el = <T extends HTMLElement>(id: string) =>
  container.querySelector<T>(`#${id}`)!;
async function send(type: string, x: number, button = 0) {
  await act(() =>
    el('test-dialog').dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: 200,
        button,
      }),
    ),
  );
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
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
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(() => root.render(<Harness />));
  vi.spyOn(el('test-dialog'), 'getBoundingClientRect').mockReturnValue({
    x: 100,
    y: 100,
    left: 100,
    top: 100,
    right: 400,
    bottom: 400,
    width: 300,
    height: 300,
    toJSON: () => ({}),
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

it.each([
  [200, 200, 0, false],
  [200, 20, 0, false],
  [20, 200, 0, false],
  [20, 20, 0, true],
  [20, 20, 2, false],
])(
  'keeps the dialog open for boundary gestures %s → %s with button %s, cancelled %s',
  async (start, end, button, cancelled) => {
    await send('pointerdown', start, button);
    if (cancelled) await send('pointercancel', end, button);
    await send('click', end, button);
    expect(el<HTMLDialogElement>('test-dialog').open).toBe(true);
    await send('pointerdown', 20);
    await send('click', 20);
    expect(el<HTMLDialogElement>('test-dialog').open).toBe(false);
  },
);

it('clears unfinished backdrop gestures when the controlled dialog closes and reopens', async () => {
  await send('pointerdown', 20);
  await act(() => el('hide-dialog').click());
  await act(() => el('open-dialog').click());
  await send('click', 20);
  expect(el<HTMLDialogElement>('test-dialog').open).toBe(true);
});

it('honors pending guards for both Escape and backdrop dismissal', async () => {
  await act(() => root.render(<Harness canClose={false} />));
  const cancel = new Event('cancel', { cancelable: true });
  await act(() => el('test-dialog').dispatchEvent(cancel));
  expect(cancel.defaultPrevented).toBe(true);
  await send('pointerdown', 20);
  await send('click', 20);
  expect(el<HTMLDialogElement>('test-dialog').open).toBe(true);
  await act(() => root.render(<Harness canClose />));
  await act(() =>
    el('test-dialog').dispatchEvent(new Event('cancel', { cancelable: true })),
  );
  expect(el<HTMLDialogElement>('test-dialog').open).toBe(false);
});
