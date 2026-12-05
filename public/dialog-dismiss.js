export function setupDialogDismiss(dialog) {
  let startedOutside = false;
  const isOutside = event => {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
  };
  dialog.addEventListener('pointerdown', event => {
    startedOutside = dialog.open && event.button === 0 && isOutside(event);
  });
  dialog.addEventListener('pointercancel', () => { startedOutside = false; });
  dialog.addEventListener('close', () => { startedOutside = false; });
  dialog.addEventListener('click', event => {
    const dismiss = startedOutside && dialog.open && isOutside(event);
    startedOutside = false;
    // Use the same cancellation guards as Escape before closing.
    if (dismiss && dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  });
}
