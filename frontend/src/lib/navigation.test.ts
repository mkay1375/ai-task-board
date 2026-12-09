import { afterEach, expect, it, vi } from 'vitest';
import { createSidebarResize } from './navigation.ts';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.style.removeProperty('--sidebar-width');
  localStorage.clear();
  vi.restoreAllMocks();
});
function fixture() {
  const root = document.createElement('div');
  const rail = document.createElement('aside');
  const handle = document.createElement('button');
  root.append(rail, handle);
  document.body.append(root);
  vi.spyOn(rail, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width:
          Number.parseFloat(
            document.documentElement.style.getPropertyValue('--sidebar-width'),
          ) || 280,
      }) as DOMRect,
  );
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1200);
  handle.setPointerCapture = vi.fn();
  handle.hasPointerCapture = () => true;
  handle.releasePointerCapture = vi.fn();
  return {
    root,
    rail,
    handle,
    resize: createSidebarResize(root, rail, handle),
  };
}
it('restores width, supports keyboard limits and reset, and removes handlers on cleanup', () => {
  localStorage.setItem('ai-board-sidebar-width', '320');
  const { handle, resize } = fixture();
  expect(
    document.documentElement.style.getPropertyValue('--sidebar-width'),
  ).toBe('320px');
  handle.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
  );
  expect(localStorage.getItem('ai-board-sidebar-width')).toBe('480');
  handle.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Home', bubbles: true }),
  );
  expect(localStorage.getItem('ai-board-sidebar-width')).toBe('220');
  handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  expect(localStorage.getItem('ai-board-sidebar-width')).toBeNull();
  resize.destroy();
  handle.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
  );
  expect(
    document.documentElement.style.getPropertyValue('--sidebar-width'),
  ).toBe('');
});
it('cancels a pointer resize and restores the previous width on unmount', () => {
  const { root, handle, resize } = fixture();
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, {
      clientX: x,
      button: 0,
      bubbles: true,
    });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    handle.dispatchEvent(event);
  };
  pointer('pointerdown', 280);
  pointer('pointermove', 360);
  expect(root.classList.contains('sidebar-resizing')).toBe(true);
  expect(
    document.documentElement.style.getPropertyValue('--sidebar-width'),
  ).toBe('360px');
  pointer('pointercancel', 360);
  expect(
    document.documentElement.style.getPropertyValue('--sidebar-width'),
  ).toBe('');
  expect(root.classList.contains('sidebar-resizing')).toBe(false);
  pointer('pointerdown', 280);
  pointer('pointermove', 350);
  resize.destroy();
  expect(root.classList.contains('sidebar-resizing')).toBe(false);
  expect(
    document.documentElement.style.getPropertyValue('--sidebar-width'),
  ).toBe('');
});
