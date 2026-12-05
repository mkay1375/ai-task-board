import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDialogDismiss } from '../public/dialog-dismiss.js';

function fixture() {
  const dialog = new EventTarget();
  dialog.open = true;
  dialog.getBoundingClientRect = () => ({ left: 100, top: 100, right: 400, bottom: 400 });
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event('close')); };
  setupDialogDismiss(dialog);
  const send = (type, x, y, button = 0) => {
    const event = new Event(type);
    Object.assign(event, { clientX: x, clientY: y, button });
    dialog.dispatchEvent(event);
  };
  return { dialog, send };
}

test('a primary click starting and ending on the backdrop closes the dialog', () => {
  const { dialog, send } = fixture();
  let cancelled = 0;
  dialog.addEventListener('cancel', () => cancelled++);
  send('pointerdown', 20, 200);
  send('click', 20, 200);
  assert.equal(cancelled, 1);
  assert.equal(dialog.open, false);
});

test('inside clicks, drags across the boundary, cancelled pointers and secondary clicks stay open', () => {
  for (const [start, end, button, cancel] of [
    [200, 200, 0, false], [200, 20, 0, false], [20, 200, 0, false],
    [20, 20, 0, true], [20, 20, 2, false],
  ]) {
    const { dialog, send } = fixture();
    send('pointerdown', start, 200, button);
    if (cancel) send('pointercancel', 20, 200);
    send('click', end, 200, button);
    assert.equal(dialog.open, true);
  }
});

test('cancel guards can block dismissal while an edit is saving', () => {
  const { dialog, send } = fixture();
  const guard = event => event.preventDefault();
  dialog.addEventListener('cancel', guard);
  send('pointerdown', 20, 200);
  send('click', 20, 200);
  assert.equal(dialog.open, true);
  dialog.removeEventListener('cancel', guard);
  send('pointerdown', 20, 200);
  send('click', 20, 200);
  assert.equal(dialog.open, false);
});

test('closing clears an unfinished gesture before reopening', () => {
  const { dialog, send } = fixture();
  send('pointerdown', 20, 200);
  dialog.close();
  dialog.open = true;
  send('click', 20, 200);
  assert.equal(dialog.open, true);
});
