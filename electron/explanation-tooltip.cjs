'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { clampBounds } = require('./window-geometry.cjs');

const CONTENT_CHANNEL = 'word-guess:explanation-content';
const SIZE_CHANNEL = 'word-guess:explanation-size';
const MAX_HEIGHT = 160;
const GAP = 4;

function validateTooltipAnchor(value, parentBounds) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !['x', 'y', 'width', 'height'].every((key) => Number.isFinite(value[key])) ||
    value.x < 0 ||
    value.y < 0 ||
    value.width <= 0 ||
    value.height <= 0 ||
    value.x + value.width > parentBounds.width + 0.5 ||
    value.y + value.height > parentBounds.height + 0.5
  )
    throw new TypeError('Invalid explanation anchor');
  return { x: value.x, y: value.y, width: value.width, height: value.height };
}

function tooltipBounds(parentBounds, anchor, width, height, workArea) {
  const below = parentBounds.y + anchor.y + anchor.height + GAP;
  const y =
    below + height <= workArea.y + workArea.height
      ? below
      : parentBounds.y + anchor.y - GAP - height;
  return clampBounds(
    { x: parentBounds.x + anchor.x + anchor.width - width, y, width, height },
    workArea,
  );
}

function explanationContent(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value.id))
    return null;
  for (const [key, limit] of [
    ['answer', 64],
    ['explanation', 500],
  ]) {
    if (
      typeof value[key] !== 'string' ||
      !value[key].trim() ||
      Array.from(value[key]).length > limit ||
      /[\u0000-\u001f]/u.test(value[key])
    )
      return null;
  }
  return { id: value.id, answer: value.answer, explanation: value.explanation };
}

/** A warm, non-focusable child provides a fast tooltip without resizing the game. */
function createExplanationTooltip({ parent, BrowserWindow, ipcMain, getContent, getWorkArea }) {
  const filename = path.join(__dirname, '..', 'src', 'explanation.html');
  const url = pathToFileURL(filename).href;
  let disposed = false;
  let loaded = false;
  let sequence = 0;
  let request = null;
  let window = new BrowserWindow({
    parent,
    title: 'word-guess · 解题说明',
    width: 360,
    height: MAX_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    focusable: false,
    alwaysOnTop: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    roundedCorners: false,
    webPreferences: {
      preload: path.join(__dirname, 'explanation-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
      devTools: false,
    },
  });
  window.setIgnoreMouseEvents(true, { forward: true });
  if (process.platform === 'darwin') {
    window.setVisibleOnAllWorkspaces(false, {
      visibleOnFullScreen: false,
      skipTransformProcessType: true,
    });
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const name of ['will-navigate', 'will-redirect']) {
    window.webContents.on(name, (event, target) => {
      if (target !== url) event.preventDefault();
    });
  }
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('render-process-gone', hide);

  function hide() {
    sequence++;
    request = null;
    if (window && !window.isDestroyed()) window.hide();
  }

  function currentRequest() {
    if (disposed || !request || parent.isDestroyed() || !parent.isVisible()) return null;
    const content = explanationContent(getContent());
    if (
      !content ||
      content.id !== request.content.id ||
      content.answer !== request.content.answer ||
      content.explanation !== request.content.explanation
    )
      return null;
    return request;
  }

  function refresh() {
    if (request && !currentRequest()) hide();
  }

  function sendContent() {
    const pending = currentRequest();
    if (!pending || !loaded || !window || window.isDestroyed()) return;
    window.setBounds(
      tooltipBounds(
        parent.getContentBounds(),
        pending.anchor,
        pending.width,
        MAX_HEIGHT,
        getWorkArea(),
      ),
      false,
    );
    window.webContents.send(CONTENT_CHANNEL, {
      token: pending.token,
      width: pending.width,
      ...pending.content,
    });
  }

  function show(value) {
    if (disposed || parent.isDestroyed()) return false;
    const bounds = parent.getContentBounds();
    const anchor = validateTooltipAnchor(value, bounds);
    hide();
    const content = explanationContent(getContent());
    if (!content || !parent.isVisible() || !window || window.isDestroyed()) return false;
    const width = Math.max(1, Math.min(bounds.width - 16, 360, getWorkArea().width));
    request = { token: ++sequence, anchor, width, content };
    sendContent();
    return true;
  }

  function receiveSize(event, token, height) {
    if (
      !window ||
      window.isDestroyed() ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== url ||
      !Number.isSafeInteger(token) ||
      !Number.isInteger(height) ||
      height < 1 ||
      height > MAX_HEIGHT
    )
      return;
    const pending = currentRequest();
    // Leaving the input invalidates both in-flight page loads and size replies.
    if (!pending || token !== pending.token) return;
    window.setBounds(
      tooltipBounds(
        parent.getContentBounds(),
        pending.anchor,
        pending.width,
        height,
        getWorkArea(),
      ),
      false,
    );
    window.showInactive();
  }
  ipcMain.on(SIZE_CHANNEL, receiveSize);
  const hideEvents = ['blur', 'move', 'moved', 'resize', 'hide', 'minimize'];
  for (const name of hideEvents) parent.on(name, hide);
  parent.webContents.on('did-start-loading', hide);
  parent.once('closed', dispose);
  window.once('closed', () => {
    window = null;
    hide();
  });
  window
    .loadFile(filename)
    .then(() => {
      if (disposed) return;
      loaded = true;
      sendContent();
    })
    .catch((error) => {
      hide();
      if (!disposed) console.warn('[word-guess] Explanation tooltip unavailable:', error.message);
    });

  function dispose() {
    if (disposed) return;
    disposed = true;
    hide();
    ipcMain.removeListener(SIZE_CHANNEL, receiveSize);
    for (const name of hideEvents) parent.removeListener(name, hide);
    parent.removeListener('closed', dispose);
    parent.webContents.removeListener('did-start-loading', hide);
    if (window && !window.isDestroyed()) window.destroy();
    window = null;
  }

  return { show, hide, refresh, dispose };
}

module.exports = { createExplanationTooltip, validateTooltipAnchor, tooltipBounds };
