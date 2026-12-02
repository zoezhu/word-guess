'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateWindowState,
  windowSize,
  boundsForState,
  anchorFromBounds,
} = require('../electron/window-geometry.cjs');

const workArea = { x: 0, y: 24, width: 1440, height: 876 };
const line = { layout: 'line', folded: false };
const stacked = { ...line, layout: 'stacked' };
const anchor = { right: 1100, top: 80 };

test('all three compact sizes include only eight pixels of shadow padding', () => {
  assert.deepEqual(windowSize(line), { width: 376, height: 56 });
  assert.deepEqual(windowSize(stacked), { width: 228, height: 98 });
  assert.deepEqual(windowSize({ ...line, folded: true }), { width: 50, height: 36 });
});

test('switching layouts and folding preserves the visible right edge', () => {
  for (const state of [
    line,
    stacked,
    { ...line, folded: true },
    { ...stacked, folded: true },
    line,
  ]) {
    assert.deepEqual(anchorFromBounds(boundsForState(state, anchor, workArea)), anchor);
  }
});

test('changing layout while folded leaves the dot size and position unchanged', () => {
  assert.deepEqual(
    boundsForState({ ...line, folded: true }, anchor, workArea),
    boundsForState({ ...stacked, folded: true }, anchor, workArea),
  );
});

test('two rows near the bottom stay visible without shifting the saved anchor', () => {
  const lowAnchor = { right: 1300, top: 850 };
  const before = boundsForState(line, lowAnchor, workArea);
  const expanded = boundsForState(stacked, lowAnchor, workArea);
  assert.equal(expanded.y + expanded.height, workArea.y + workArea.height);
  assert.deepEqual(boundsForState(line, lowAnchor, workArea), before);
});

test('layout switching at left edge does not accumulate drift', () => {
  const leftAnchor = { right: 230, top: 80 };
  const before = boundsForState(stacked, leftAnchor, workArea);
  for (let index = 0; index < 20; index++) {
    assert.equal(boundsForState(line, leftAnchor, workArea).x, 0);
    assert.deepEqual(boundsForState(stacked, leftAnchor, workArea), before);
  }
});

test('negative monitor coordinates and small work areas are handled', () => {
  const secondary = { x: -1280, y: -200, width: 1280, height: 720 };
  const bounds = boundsForState(line, { right: -10, top: -190 }, secondary);
  assert.ok(bounds.x >= secondary.x);
  assert.ok(bounds.y >= secondary.y);
  assert.ok(bounds.x + bounds.width <= 0);
  assert.ok(bounds.y + bounds.height <= 520);
  const tiny = { x: 10, y: 20, width: 200, height: 40 };
  assert.deepEqual(boundsForState(line, anchor, tiny), tiny);
});

test('window IPC only accepts a valid layout and folded flag', () => {
  for (const state of [
    null,
    {},
    [],
    { ...line, layout: '__proto__' },
    { ...line, folded: 'yes' },
  ]) {
    assert.throws(() => validateWindowState(state), TypeError);
  }
  assert.deepEqual(validateWindowState(line), line);
  assert.deepEqual(
    validateWindowState({ ...stacked, folded: true, settingsOpen: true, settingsHeight: 900 }),
    {
      layout: 'stacked',
      folded: true,
    },
  );
});
