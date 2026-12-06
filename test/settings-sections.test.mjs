import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../public/settings-sections.js', import.meta.url), 'utf8').replace('export ', '');
function fixture(reduce = false) {
  const animations = [];
  const summary = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(_, fn) { this.click = fn; }, focus() { this.focused = true; } };
  const content = { before() {}, getBoundingClientRect: () => ({ height: 240 }) };
  const reveal = { style: { removeProperty(k) { delete this[k]; } }, append() {}, contains: el => el === content,
    getBoundingClientRect: () => ({ height: 100 }), animate(frames) {
      const a = { frames, cancel() { this.cancelled = true; } }; animations.push(a); return a;
    } };
  const section = { id: 'example', open: false, dataset: {}, addEventListener(_, fn) { this.toggle = fn; }, querySelector: selector => selector === 'summary' ? summary : content };
  const media = { matches: reduce, addEventListener(_, fn) { this.change = fn; } };
  const document = { createElement: () => reveal, activeElement: content };
  const context = vm.createContext({ document, matchMedia: () => media, getComputedStyle: () => ({ opacity: '.5' }), ResizeObserver: class { observe() {} } });
  vm.runInContext(source, context);
  const controller = context.setupSettingsSections({ querySelectorAll: () => [section] });
  return { section, summary, reveal, media, animations, controller, click: () => summary.click({ preventDefault() {} }) };
}

test('closing waits for its animation and rapid reversals preserve the latest target', () => {
  const f = fixture();
  f.click();
  assert.equal(f.section.open, true);
  f.animations.at(-1).onfinish();
  f.click();
  assert.equal(f.section.open, true);
  assert.equal(f.reveal.inert, true);
  assert.equal(f.summary.focused, true);
  f.click();
  assert.equal(f.animations[1].cancelled, true);
  assert.equal(f.animations[2].frames[0].height, '100px');
  f.animations.at(-1).onfinish();
  assert.equal(f.section.open, true);
  assert.equal(f.reveal.inert, false);
  f.click();
  f.animations.at(-1).onfinish();
  assert.equal(f.section.open, false);
  assert.equal(f.summary.attrs['aria-expanded'], 'false');
});

test('validation opens immediately and reduced motion settles active animations', () => {
  const f = fixture();
  f.click();
  f.click();
  f.controller.open(f.section);
  assert.equal(f.section.open, true);
  assert.equal(f.reveal.inert, false);
  assert.equal(f.reveal.style.overflow, undefined);
  f.click();
  f.media.matches = true;
  f.media.change();
  assert.equal(f.section.open, false);
  f.click();
  assert.equal(f.section.open, true);
  assert.equal(f.reveal.inert, false);
  const reduced = fixture(true);
  reduced.click();
  assert.equal(reduced.animations.length, 0);
  assert.equal(reduced.section.open, true);
});

test('settled sections remain searchable and native expansion updates state', () => {
  const f = fixture();
  assert.equal(f.reveal.inert, false);
  f.section.open = true;
  f.section.toggle();
  assert.equal(f.summary.attrs['aria-expanded'], 'true');
  assert.equal(f.section.dataset.expanded, 'true');
  f.click();
  assert.equal(f.reveal.inert, true);
  f.animations.at(-1).onfinish();
  assert.equal(f.reveal.inert, false);
  assert.equal(f.section.open, false);
});
