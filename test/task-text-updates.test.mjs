import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskTextUpdates } from '../public/task-text-updates.js';

const titleSelector = '.card-title-row h3';
const noteSelector = '.task-note';

function fixture(t) {
  const animations = [], ghosts = [], events = new Map();
  const reducedMotion = { matches: false };
  const listen = (name, callback) => events.set(name, callback);
  const document = {
    hidden: false, addEventListener: listen,
    body: { append: ghost => ghosts.push(ghost) },
    defaultView: {
      scrollX: 10, scrollY: 20, addEventListener: listen,
      getComputedStyle: () => ({ display: 'block', font: '15px sans-serif', color: '#222',
        letterSpacing: 'normal', textAlign: 'left', whiteSpace: 'normal' }),
    },
  };
  function field(innerHTML, height, selector) {
    return {
      innerHTML, textContent: innerHTML, selector, style: {}, attributes: new Map([['id', 'original']]),
      classList: { add() {} },
      getBoundingClientRect: () => ({ left: 30, top: 40, width: 280, height }),
      cloneNode() { return field(this.innerHTML, height, selector); },
      setAttribute(name, value) { this.attributes.set(name, value); },
      removeAttribute(name) { this.attributes.delete(name); },
      querySelectorAll: () => [],
      remove() { this.removed = true; },
      animate(frames, options) {
        const animation = { target: this, frames, options, cancel() { this.cancelled = true; } };
        animations.push(animation);
        return animation;
      },
    };
  }
  function card(title = 'Short title', note = '<p>Short note</p>', titleHeight = 22, noteHeight = 20) {
    return {
      nodes: [field(title, titleHeight, titleSelector), field(note, noteHeight, noteSelector)],
      get innerHTML() { return this.nodes.map(node => node.innerHTML).join(''); },
      get childNodes() { return this.nodes; },
      querySelector(selector) { return this.nodes.find(node => node.selector === selector); },
      replaceChildren(...nodes) { this.nodes = nodes; },
      closest() { return this.collapsed; },
      animate() {},
    };
  }
  const animator = createTaskTextUpdates({ document, reducedMotion });
  t.after(() => animator.clear());
  const finish = () => animations.filter(animation => !animation.cancelled).forEach(animation => animation.onfinish());
  return { animator, card, document, reducedMotion, animations, ghosts, events, finish };
}

test('changed rich text fades and resizes, retaining the new markup and handlers without a highlight', t => {
  const f = fixture(t);
  const card = f.card();
  const next = f.card('<strong>Longer title</strong>', '<p>First line<br>Second line<br>Third line</p>', 66, 60);
  let clicked = false;
  next.querySelector(noteSelector).click = () => { clicked = true; };
  f.animator.update(card, next);
  assert.equal(card.innerHTML, next.innerHTML, 'animation leaves canonical card HTML intact');
  card.querySelector(noteSelector).click();
  assert.equal(clicked, true);
  const incoming = f.animations.filter(animation => animation.options.duration === 320);
  assert.deepEqual(incoming.map(animation => animation.frames.map(frame => frame.height)), [['22px', '66px'], ['20px', '60px']]);
  assert.ok(incoming.every(animation => animation.frames[0].opacity === 0 && animation.frames[1].opacity === 1));
  assert.ok(f.animations.every(animation => animation.frames.every(frame => !('backgroundColor' in frame) && !('color' in frame))));
  assert.equal(f.ghosts.length, 2);
  assert.ok(f.ghosts.every(ghost => ghost.inert && ghost.attributes.get('aria-hidden') === 'true' && !ghost.attributes.has('id')));
  assert.equal(f.ghosts[0].style.top, '60px', 'copies account for document scroll');
  f.finish();
  assert.ok(f.ghosts.every(ghost => ghost.removed));
  assert.ok(f.animations.every(animation => animation.cancelled));
});

test('unchanged snapshots retain in-flight animations and unchanged fields stay still', t => {
  const f = fixture(t);
  const card = f.card();
  const next = f.card('A longer title', '<p>Short note</p>', 44);
  f.animator.update(card, next);
  assert.equal(f.animations.length, 2, 'only the title animates');
  const title = card.querySelector(titleSelector);
  f.animator.update(card, f.card('A longer title', '<p>Short note</p>', 44));
  assert.equal(card.querySelector(titleSelector), title);
  assert.equal(f.animations.length, 2);
  assert.ok(f.animations.every(animation => !animation.cancelled));
  assert.ok(f.ghosts.every(ghost => !ghost.removed));
});

test('unchanged title text skips animation when its control or markup changes', t => {
  const f = fixture(t);
  const card = f.card('<a href="/old">Same title</a>');
  const next = f.card('<button><strong>Same title</strong></button>', '<p>Updated note</p>');
  card.querySelector(titleSelector).textContent = 'Same title';
  next.querySelector(titleSelector).textContent = 'Same title';
  f.animator.update(card, next);
  assert.equal(card.querySelector(titleSelector), next.querySelector(titleSelector), 'latest title control is installed');
  assert.equal(f.animations.length, 2, 'only the changed note animates');
  assert.ok(f.animations.every(animation => animation.target.selector === noteSelector));
  assert.equal(f.ghosts.length, 1);
});

test('a pending single-line title uses the existing fade and height animation when its title arrives', t => {
  const f = fixture(t);
  const pending = '<span class="task-title-placeholder" aria-hidden="true"></span><span class="sr-only">Waiting for a title</span>';
  const card = f.card(pending);
  card.querySelector(titleSelector).textContent = 'Waiting for a title';
  f.animator.update(card, f.card('Add keyboard shortcuts'));
  assert.equal(card.querySelector(titleSelector).textContent, 'Add keyboard shortcuts');
  assert.equal(f.animations.length, 2, 'only the title fades out and in');
  assert.deepEqual(f.animations.map(animation => animation.options.duration), [180, 320]);
  assert.deepEqual(f.animations[1].frames.map(frame => frame.height), ['22px', '22px']);
  assert.equal(f.ghosts[0].innerHTML, pending);
  f.animator.update(card, f.card('Add keyboard shortcuts'));
  assert.equal(f.animations.length, 2, 'routine snapshots do not restart the arrival animation');
  f.finish();
  assert.ok(f.ghosts.every(ghost => ghost.removed));
});

test('multiline text shrinks back to a single line and rapid updates clean up superseded layers', t => {
  const f = fixture(t);
  const card = f.card('Long title', '<p>Long note</p>', 66, 60);
  f.animator.update(card, f.card('Short title', '<p>Short note</p>'));
  const first = [...f.animations];
  assert.deepEqual(first.filter(animation => animation.options.duration === 320).map(animation => animation.frames.map(frame => frame.height)), [['66px', '22px'], ['60px', '20px']]);
  f.animator.update(card, f.card('Latest title', '<p>Latest note</p>', 44, 40));
  assert.ok(first.every(animation => animation.cancelled));
  assert.ok(f.ghosts.slice(0, 2).every(ghost => ghost.removed));
  first.forEach(animation => animation.onfinish());
  assert.ok(f.ghosts.slice(2).every(ghost => !ghost.removed), 'stale completion cannot remove newer copies');
  assert.equal(card.querySelector(titleSelector).innerHTML, 'Latest title');
  f.finish();
  assert.ok(f.ghosts.every(ghost => ghost.removed));
});

test('reduced motion, hidden tabs and collapsed or zero-size cards update immediately', t => {
  for (const mode of ['reduced', 'hidden', 'collapsed', 'zero', 'unsupported']) {
    const f = fixture(t);
    const card = f.card();
    if (mode === 'reduced') f.reducedMotion.matches = true;
    if (mode === 'hidden') f.document.hidden = true;
    if (mode === 'collapsed') card.collapsed = {};
    if (mode === 'zero') card.nodes.forEach(node => { node.getBoundingClientRect = () => ({ width: 0, height: 0 }); });
    if (mode === 'unsupported') card.animate = undefined;
    const next = f.card('New title', '<p>New note</p>', 44, 40);
    f.animator.update(card, next);
    assert.equal(card.innerHTML, next.innerHTML, mode);
    assert.equal(f.animations.length, 0, mode);
    assert.equal(f.ghosts.length, 0, mode);
  }
});

test('scrolling, resizing and hiding the tab remove transient copies and restore natural layout', t => {
  const f = fixture(t);
  const card = f.card();
  for (const event of ['scroll', 'resize', 'visibilitychange']) {
    f.document.hidden = false;
    f.animator.update(card, f.card(event, '<p>Short note</p>', 44));
    if (event === 'visibilitychange') f.document.hidden = true;
    f.events.get(event)();
    assert.ok(f.animations.every(animation => animation.cancelled));
    assert.ok(f.ghosts.every(ghost => ghost.removed));
    assert.deepEqual(card.querySelector(titleSelector).style, {}, 'height and clipping never persist as inline styles');
  }
});

test('metadata-only changes and animation failures leave the latest controls usable', t => {
  const f = fixture(t);
  const card = f.card();
  const metadataOnly = f.card();
  metadataOnly.nodes.push({ innerHTML: 'New status' });
  f.animator.update(card, metadataOnly);
  assert.equal(f.animations.length, 0);
  const next = f.card('Updated title');
  next.querySelector(titleSelector).animate = () => { throw new Error('Animation unavailable'); };
  assert.doesNotThrow(() => f.animator.update(card, next));
  assert.equal(card.innerHTML, next.innerHTML);
  assert.ok(f.ghosts.every(ghost => ghost.removed));
});
