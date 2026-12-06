const laneNames = { open: 'Open', later: 'On Hold', resolved: 'Resolved' };

// Move the original element; the source keeps only an empty layout placeholder.
export function setupCardDrag(root, { getEntry, canDrag, move, announce, onActiveChange }, viewport = window) {
  const document = root.ownerDocument;
  const holdDelay = 180;
  let drag;
  let frame;
  let swallowClick = false;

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
  function positionCard() {
    drag.card.style.left = `${drag.x - drag.offsetX}px`;
    drag.card.style.top = `${drag.y - drag.offsetY}px`;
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
    if (!drag || drag.active || !drag.card.isConnected || !canDrag(drag.entry)) return;
    viewport.clearTimeout(drag.timer);
    drag.active = true;
    onActiveChange(true);
    const rect = drag.card.getBoundingClientRect();
    const placeholder = document.createElement('li');
    placeholder.className = 'card-drag-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.style.height = `${rect.height}px`;
    placeholder.style.marginBottom = viewport.getComputedStyle(drag.card).marginBottom;
    drag.card.before(placeholder);
    drag.placeholder = placeholder;
    drag.originalStyle = drag.card.getAttribute('style');
    drag.card.classList.add('card-is-dragging');
    const width = Math.max(200, rect.width - 24);
    // Keep the grab point under the pointer as the lifted card becomes narrower.
    drag.offsetX *= width / rect.width;
    Object.assign(drag.card.style, { position: 'fixed', width: `${width}px`, height: 'auto',
      left: `${rect.left + 12}px`, top: `${rect.top - 4}px`, margin: '0' });
    document.body.append(drag.card);
    root.classList.add('card-dragging');
    document.documentElement.classList.add('whole-card-dragging');
    if (drag.pointerId !== undefined) {
      try {
        drag.card.setPointerCapture(drag.pointerId);
      } catch {
        // A release outside the window may arrive before the hold timer fires.
        finish();
        return;
      }
      positionCard();
      updatePointerTarget();
      frame = viewport.requestAnimationFrame(scroll);
    } else drag.card.focus({ preventScroll: true });
    announce(`Picked up ${drag.entry.task.title}. Choose a lane; Escape cancels.`);
  }
  function begin(card, pointer) {
    if (drag) return false;
    const entry = getEntry(card.dataset.dragTask);
    if (!entry || entry.kind !== 'chat' || !canDrag(entry)) return false;
    const rect = card.getBoundingClientRect();
    drag = { card, entry, key: card.dataset.dragTask, sourceLane: card.closest('.lane'),
      offsetX: pointer ? pointer.x - rect.left : rect.width / 2,
      offsetY: pointer ? pointer.y - rect.top : rect.height / 2, ...pointer };
    return true;
  }
  function finish(drop = false) {
    if (!drag) return;
    const previous = drag;
    const entry = getEntry(previous.key);
    const destination = laneId(previous.target);
    const shouldMove = previous.active && drop && destination && entry && canDrag(entry) && entry.lane !== destination;
    drag = null;
    viewport.clearTimeout(previous.timer);
    viewport.cancelAnimationFrame(frame);
    if (!previous.active) return;
    if (previous.pointerId !== undefined) {
      swallowClick = true;
      if (previous.card.hasPointerCapture(previous.pointerId)) previous.card.releasePointerCapture(previous.pointerId);
    }
    previous.target?.classList.remove('card-drop-target');
    previous.card.classList.remove('card-is-dragging');
    if (previous.originalStyle === null) previous.card.removeAttribute('style');
    else previous.card.setAttribute('style', previous.originalStyle);
    previous.placeholder.replaceWith(previous.card);
    root.classList.remove('card-dragging');
    document.documentElement.classList.remove('whole-card-dragging');
    // Put focus on the restored card before rendering replaces its descendants.
    previous.card.focus({ preventScroll: true });
    onActiveChange(false);
    if (shouldMove) void move(entry, destination);
    else announce('Move cancelled.');
  }
  document.addEventListener('pointerdown', event => {
    if (event.isPrimary === false || (drag?.pointerId !== undefined && drag.pointerId !== event.pointerId)) return;
    if (drag) finish();
    swallowClick = false;
    const card = event.target.closest('.task-card[data-drag-task]');
    if (!card || !root.contains(card) || event.button !== 0 || event.isPrimary === false || event.ctrlKey || event.metaKey || event.altKey) return;
    const control = event.target.closest('button, a, input, select, textarea, summary, [contenteditable], [role="button"], [role="link"]');
    if (control && card.contains(control)) return;
    if (!begin(card, { pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY })) return;
    drag.timer = viewport.setTimeout(activate, holdDelay);
  });
  document.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Recover if the window missed both the release and capture-loss events.
    // Cancel rather than infer a drop location from a later mouse movement.
    if (event.pointerType !== 'touch' && event.buttons === 0) { finish(); return; }
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) >= 6) activate();
    if (!drag?.active) return;
    event.preventDefault();
    positionCard();
    updatePointerTarget();
  }, { passive: false });
  document.addEventListener('pointerup', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) {
      drag.x = event.clientX; drag.y = event.clientY;
      positionCard(); updatePointerTarget();
    }
    finish(Boolean(drag.active));
  });
  for (const type of ['pointercancel', 'lostpointercapture']) document.addEventListener(type, event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Touch capture moves from the pressed child to the lifted card.
    if (type === 'lostpointercapture' && drag.card.hasPointerCapture(event.pointerId)) return;
    finish();
  });
  // Capture the release click even though the actual card moved outside the board.
  document.addEventListener('click', event => {
    if (!swallowClick || event.detail === 0) return;
    swallowClick = false;
    event.preventDefault(); event.stopImmediatePropagation();
  }, true);
  document.addEventListener('dragstart', event => {
    if (event.target.closest('.task-card[data-drag-task]')) event.preventDefault();
  });
  document.addEventListener('contextmenu', event => {
    if (drag?.active) { event.preventDefault(); return; }
    if (drag) finish();
  });
  document.addEventListener('keydown', event => {
    if (drag && ['Escape', 'Tab'].includes(event.key)) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
      finish(); return;
    }
    const card = event.target.closest('.task-card[data-drag-task]');
    if (!card || card !== event.target || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if ([' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      if (drag?.pointerId !== undefined) return;
      if (drag) finish(true);
      else if (begin(card)) activate();
    } else if (drag && drag.pointerId === undefined && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const available = lanes();
      const current = available.indexOf(drag.target || drag.sourceLane);
      const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
      let next = (current + step + available.length) % available.length;
      if (laneId(available[next]) === drag.entry.lane) next = (next + step + available.length) % available.length;
      target(available[next]);
      drag.target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const rect = drag.target.getBoundingClientRect();
      const width = drag.card.getBoundingClientRect().width;
      drag.card.style.left = `${Math.max(8, Math.min(rect.left + 12, viewport.innerWidth - width - 8))}px`;
      drag.card.style.top = `${Math.max(8, rect.top + 85)}px`;
    }
  });
  viewport.addEventListener('blur', () => finish());
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });
  return { get active() { return Boolean(drag?.active); } };
}
