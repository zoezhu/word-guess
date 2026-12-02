import test from 'node:test';
import assert from 'node:assert/strict';
import { createExplanationTooltip } from '../src/explanation-tooltip.js';

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  function target() {
    const listeners = new Map();
    let hovered = false;
    return {
      addEventListener: (type, callback) => listeners.set(type, callback),
      matches: (selector) => selector === ':hover' && hovered,
      dispatch: (type) => {
        if (type === 'pointerenter' || type === 'pointermove') hovered = true;
        if (type === 'pointerleave') hovered = false;
        listeners.get(type)?.({ pointerType: 'mouse' });
      },
    };
  }
  const previous = { document: globalThis.document, window: globalThis.window };
  const document = { ...target(), hidden: false };
  const window = target();
  globalThis.document = document;
  globalThis.window = window;
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  const bounds = { x: 100, y: 12, width: 98, height: 26, top: 12, bottom: 38 };
  const input = { ...target(), getBoundingClientRect: () => bounds };
  const shown = [];
  let hidden = 0;
  let content = null;
  let accepted = true;
  const controller = createExplanationTooltip({
    input,
    getContent: () => content,
    desktop: {
      showExplanation: async (anchor) => {
        shown.push(anchor);
        return accepted;
      },
      hideExplanation: async () => {
        hidden++;
      },
    },
  });
  return {
    input,
    document,
    window,
    controller,
    shown,
    get hidden() {
      return hidden;
    },
    accept: (value) => {
      accepted = value;
    },
    reveal: () => {
      content = { answer: '保时捷', explanation: '盾形车标中央有马与红黑条纹。' };
    },
    conceal: () => {
      content = null;
    },
  };
}

test('hover reveals explanations after 150 ms only when the answer is revealed', (t) => {
  const f = fixture(t);
  f.input.dispatch('pointerenter');
  t.mock.timers.tick(1000);
  assert.equal(f.shown.length, 0);
  f.reveal();
  f.input.dispatch('pointermove');
  t.mock.timers.tick(100);
  f.input.dispatch('pointermove');
  t.mock.timers.tick(49);
  assert.equal(f.shown.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(f.shown, [{ x: 100, y: 12, width: 98, height: 26 }]);
  f.input.dispatch('pointermove');
  t.mock.timers.tick(1000);
  assert.equal(f.shown.length, 1);
});

test('a quick departure or question change cancels delayed explanations', (t) => {
  const f = fixture(t);
  f.reveal();
  f.input.dispatch('pointerenter');
  t.mock.timers.tick(100);
  f.input.dispatch('pointerleave');
  t.mock.timers.tick(1000);
  assert.equal(f.shown.length, 0);
  f.input.dispatch('pointerenter');
  f.conceal();
  t.mock.timers.tick(150);
  assert.equal(f.shown.length, 0);
  f.reveal();
  f.input.dispatch('pointermove');
  t.mock.timers.tick(150);
  assert.equal(f.shown.length, 1);
  f.controller.hide();
  t.mock.timers.tick(1000);
  assert.equal(f.shown.length, 1);
  assert.ok(f.hidden > 0);
});

test('blur, resize and page visibility changes dismiss the tooltip', (t) => {
  const f = fixture(t);
  f.reveal();
  for (const [target, event] of [
    [f.input, 'blur'],
    [f.window, 'blur'],
    [f.window, 'resize'],
    [f.document, 'visibilitychange'],
  ]) {
    f.input.dispatch('pointerenter');
    t.mock.timers.tick(150);
    const before = f.hidden;
    target.dispatch(event);
    assert.equal(f.hidden, before + 1);
  }
});

test('a late layout resize re-arms a stationary hover without requiring another mouse move', (t) => {
  const f = fixture(t);
  f.reveal();
  f.input.dispatch('pointerenter');
  t.mock.timers.tick(100);
  f.window.dispatch('resize');
  t.mock.timers.tick(149);
  assert.equal(f.shown.length, 0);
  t.mock.timers.tick(1);
  assert.equal(f.shown.length, 1);
  f.window.dispatch('resize');
  f.input.dispatch('pointerleave');
  t.mock.timers.tick(500);
  assert.equal(f.shown.length, 1, 'leaving after resize still cancels the tooltip');
});

test('a declined native request can be retried on the next pointer move', async (t) => {
  const f = fixture(t);
  f.reveal();
  f.accept(false);
  f.input.dispatch('pointerenter');
  t.mock.timers.tick(150);
  await Promise.resolve();
  assert.equal(f.shown.length, 1);
  f.accept(true);
  f.input.dispatch('pointermove');
  t.mock.timers.tick(150);
  assert.equal(f.shown.length, 2);
});
