const laneNames = { open: 'Open', later: 'On Hold', resolved: 'Resolved' };

// Delegate from the board so cards can be reconciled between interactions.
export function setupCardDrag(root, { getEntry, canDrag, move, announce, onActiveChange }, viewport = window) {
  const document = root.ownerDocument;
  let drag;
  let frame;

  const laneId = lane => lane?.id.replace('lane-', '');
  const lanes = () => [...root.querySelectorAll('.lane')].filter(lane => !lane.hidden && laneNames[laneId(lane)]);
  function target(lane) {
    if (lane === drag.target) return;
    drag.target?.classList.remove('card-drop-target');
    drag.target = lane;
    lane?.classList.add('card-drop-target');
    if (lane) announce(`Move to ${laneNames[laneId(lane)]}. ${drag.pointerId === undefined ? 'Press Enter to drop.' : 'Release to drop.'}`);
  }
  function updatePointerTarget() {
    const lane = document.elementFromPoint(drag.x, drag.y)?.closest('.lane');
    target(lanes().includes(lane) && laneId(lane) !== drag.entry.lane ? lane : null);
  }
  function scroll() {
    if (!drag?.active || drag.pointerId === undefined) return;
    const rect = root.getBoundingClientRect();
    const speed = (position, start, end) => position < start + 40 ? -12 : position > end - 40 ? 12 : 0;
    root.scrollBy(speed(drag.x, Math.max(0, rect.left), Math.min(viewport.innerWidth, rect.right)), 0);
    viewport.scrollBy(0, speed(drag.y, 0, viewport.innerHeight));
    updatePointerTarget();
    frame = viewport.requestAnimationFrame(scroll);
  }
  function activate() {
    drag.active = true;
    drag.card.classList.add('card-drag-source');
    root.classList.add('card-dragging');
    drag.handle.setAttribute('aria-pressed', 'true');
    if (drag.pointerId !== undefined) {
      const ghost = drag.card.cloneNode(true);
      ghost.classList.remove('card-drag-source');
      ghost.classList.add('card-drag-preview');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.removeAttribute('id');
      ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
      ghost.style.width = `${Math.min(340, drag.card.getBoundingClientRect().width)}px`;
      document.body.append(ghost);
      drag.ghost = ghost;
      frame = viewport.requestAnimationFrame(scroll);
    }
    announce(`Picked up ${drag.entry.task.title}. Choose a lane; Escape cancels.`);
  }
  function begin(handle, pointer) {
    if (drag || handle.disabled) return false;
    const entry = getEntry(handle.dataset.dragTask);
    if (!entry || entry.kind !== 'chat' || !canDrag(entry)) return false;
    drag = { handle, entry, key: handle.dataset.dragTask, card: handle.closest('.task-card'), ...pointer };
    onActiveChange(true);
    handle.focus({ preventScroll: true });
    return true;
  }
  function finish(drop = false) {
    if (!drag) return;
    const previous = drag;
    const entry = getEntry(previous.key);
    const destination = laneId(previous.target);
    const shouldMove = drop && destination && entry && canDrag(entry) && entry.lane !== destination;
    drag = null;
    viewport.cancelAnimationFrame(frame);
    previous.ghost?.remove();
    previous.target?.classList.remove('card-drop-target');
    previous.card.classList.remove('card-drag-source');
    previous.handle.setAttribute('aria-pressed', 'false');
    root.classList.remove('card-dragging');
    if (previous.pointerId !== undefined && previous.handle.hasPointerCapture(previous.pointerId)) {
      previous.handle.releasePointerCapture(previous.pointerId);
    }
    onActiveChange(false);
    if (shouldMove) void move(entry, destination);
    else if (previous.active) announce('Move cancelled.');
  }
  root.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-drag-task]');
    if (!handle || event.button !== 0 || event.isPrimary === false || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!begin(handle, { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY })) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
    if (!drag.active) activate();
    event.preventDefault();
    drag.ghost.style.left = `${Math.min(drag.x + 12, viewport.innerWidth - drag.ghost.offsetWidth - 8)}px`;
    drag.ghost.style.top = `${drag.y + 12}px`;
    updatePointerTarget();
  });
  root.addEventListener('pointerup', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) {
      drag.x = event.clientX; drag.y = event.clientY;
      updatePointerTarget();
    }
    finish(Boolean(drag.active));
  });
  for (const type of ['pointercancel', 'lostpointercapture']) root.addEventListener(type, event => {
    if (drag?.pointerId === event.pointerId) finish();
  });
  // The handle never opens a chat, including the click generated after a drag.
  root.addEventListener('click', event => {
    if (event.target.closest('[data-drag-task]')) { event.preventDefault(); event.stopPropagation(); }
  });
  root.addEventListener('dragstart', event => {
    if (event.target.closest('[data-drag-task]')) event.preventDefault();
  });
  document.addEventListener('pointerdown', () => {
    if (drag && drag.pointerId === undefined) finish();
  });
  document.addEventListener('keydown', event => {
    if (drag && ['Escape', 'Tab'].includes(event.key)) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
      finish();
      return;
    }
    const handle = event.target.closest('[data-drag-task]');
    if (!handle || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if ([' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      if (drag?.pointerId !== undefined) return;
      if (drag) finish(true);
      else if (begin(handle)) activate();
    } else if (drag && drag.pointerId === undefined && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const available = lanes();
      const current = available.indexOf(drag.target || drag.card.closest('.lane'));
      const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
      let next = (current + step + available.length) % available.length;
      if (laneId(available[next]) === drag.entry.lane) next = (next + step + available.length) % available.length;
      target(available[next]);
      drag.target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });
  viewport.addEventListener('blur', () => finish());
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });
  return { get active() { return Boolean(drag); } };
}
