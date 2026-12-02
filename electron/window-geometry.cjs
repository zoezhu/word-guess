'use strict';

const SHADOW_MARGIN = 8;
const GAME_SIZES = Object.freeze({
  line: Object.freeze({ width: 360, height: 40 }),
  stacked: Object.freeze({ width: 212, height: 82 }),
  folded: Object.freeze({ width: 34, height: 20 }),
});

function validateWindowState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid window state');
  if (!['line', 'stacked'].includes(value.layout)) throw new TypeError('Invalid layout');
  if (typeof value.folded !== 'boolean') throw new TypeError('Invalid folded flag');
  return { layout: value.layout, folded: value.folded };
}

function windowSize(state) {
  const game = GAME_SIZES[state.folded ? 'folded' : state.layout];
  return {
    width: game.width + SHADOW_MARGIN * 2,
    height: game.height + SHADOW_MARGIN * 2,
  };
}

function validAnchor(value) {
  return (
    value &&
    Number.isFinite(value.right) &&
    Number.isFinite(value.top) &&
    Math.abs(value.right) < 1000000 &&
    Math.abs(value.top) < 1000000
  );
}

function defaultAnchor(workArea) {
  return { right: workArea.x + workArea.width - 32, top: workArea.y + 48 };
}

function clampBounds(bounds, workArea) {
  const width = Math.max(1, Math.min(Math.round(bounds.width), workArea.width));
  const height = Math.max(1, Math.min(Math.round(bounds.height), workArea.height));
  return {
    x: Math.round(Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - width))),
    y: Math.round(Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - height))),
    width,
    height,
  };
}

// Keep an independent anchor so clamping at a screen edge does not accumulate
// drift when the user alternates between one row, two rows, and the folded dot.
function boundsForState(state, anchor, workArea) {
  const desired = validAnchor(anchor) ? anchor : defaultAnchor(workArea);
  const size = windowSize(state);
  return clampBounds(
    {
      x: desired.right + SHADOW_MARGIN - size.width,
      y: desired.top - SHADOW_MARGIN,
      ...size,
    },
    workArea,
  );
}

function anchorFromBounds(bounds) {
  return { right: bounds.x + bounds.width - SHADOW_MARGIN, top: bounds.y + SHADOW_MARGIN };
}

module.exports = {
  SHADOW_MARGIN,
  GAME_SIZES,
  validateWindowState,
  windowSize,
  validAnchor,
  defaultAnchor,
  clampBounds,
  boundsForState,
  anchorFromBounds,
};
