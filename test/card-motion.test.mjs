import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/board.js', import.meta.url), 'utf8');
const functions = source.slice(source.indexOf('function clearCardMotion()'), source.indexOf('function renderTasks('));
function fixture() {
  const animations = [], ghosts = [], cardMotion = new Set(), reducedMotion = { matches: false };
  const card = (key, lane, left, top, width = 300) => ({
    dataset: { highlightKey: key }, style: {}, classList: { add() {}, remove() {} },
    getBoundingClientRect: () => ({ left, top, width, height: 140 }), closest: () => ({ id: lane }),
    cloneNode: () => card(key, lane, left, top, width), setAttribute() {}, removeAttribute() {},
    querySelectorAll: () => [], remove() { this.removed = true; },
    animate(frames, options) {
      const animation = { frames, options, cancel() { this.cancelled = true; } };
      animations.push(animation); return animation;
    },
  });
  const board = { hidden: false, cards: [], querySelectorAll() { return this.cards; } };
  const context = vm.createContext({ cardMotion, reducedMotion, $: () => board,
    document: { body: { append: ghost => ghosts.push(ghost) } } });
  vm.runInContext(functions, context);
  return { context, card, board, animations, ghosts, cardMotion, reducedMotion };
}

test('lane moves travel with an inert copy; completion and interruption remove overlays', () => {
  const f = fixture();
  f.board.cards = [f.card('chat:a', 'open', 0, 0)];
  const before = f.context.captureCardPositions();
  f.board.cards = [f.card('chat:a', 'resolved', 400, 50)];
  f.context.animateCardPositions(before);
  assert.equal(f.ghosts.length, 1);
  assert.equal(f.ghosts[0].inert, true);
  assert.equal(f.animations[1].options.duration, 520);
  f.animations[1].onfinish();
  assert.equal(f.ghosts[0].removed, true);
  f.context.clearCardMotion();
  assert.equal(f.cardMotion.size, 0);
  assert.ok(f.animations.every(a => a.cancelled));
});

test('status regrouping slides cards; unchanged snapshots stay quiet', () => {
  const f = fixture();
  f.board.cards = [f.card('chat:a', 'open', 0, 0)];
  const before = f.context.captureCardPositions();
  f.context.animateCardPositions(before);
  assert.equal(f.animations.length, 0);
  f.board.cards = [f.card('chat:a', 'open', 0, 200)];
  f.context.animateCardPositions(before);
  assert.equal(f.animations[0].options.duration, 380);
  assert.equal(f.ghosts.length, 0);
});

test('dispatch identity bridges a sent Todo to its chat; hidden and reduced-motion boards stay quiet', () => {
  const f = fixture();
  const todo = f.card('todo:one', 'todo', 0, 0);
  todo.dataset.motionAlias = 'chat:instance-thread';
  f.board.cards = [todo];
  const before = f.context.captureCardPositions();
  f.board.cards = [f.card('chat:instance-thread', 'open', 400, 0)];
  f.context.animateCardPositions(before);
  assert.equal(f.ghosts.length, 1);
  f.context.clearCardMotion(); f.animations.length = 0;
  f.reducedMotion.matches = true;
  f.context.animateCardPositions(before);
  assert.equal(f.animations.length, 0);
  assert.equal(f.context.captureCardPositions().size, 0);
  f.reducedMotion.matches = false; f.board.hidden = true;
  f.context.animateCardPositions(before);
  assert.equal(f.animations.length, 0);
});
