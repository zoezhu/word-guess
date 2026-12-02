'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const {
  createExplanationTooltip,
  validateTooltipAnchor,
  tooltipBounds,
} = require('../electron/explanation-tooltip.cjs');

const sizeChannel = 'word-guess:explanation-size';
const anchor = { x: 160, y: 12, width: 120, height: 26 };
const area = { x: 0, y: 24, width: 1440, height: 876 };

function fixture() {
  const ipcMain = new EventEmitter();
  const parent = new EventEmitter();
  parent.webContents = new EventEmitter();
  parent.isDestroyed = () => false;
  parent.isVisible = () => true;
  parent.getContentBounds = () => ({ x: 200, y: 200, width: 376, height: 56 });
  let content = { id: 'brand-031', answer: '保时捷', explanation: '盾形车标内有马和红黑配色。' };
  let child;
  let finishLoad;
  class Window extends EventEmitter {
    constructor(options) {
      super();
      child = this;
      this.options = options;
      this.visible = false;
      this.destroyed = false;
      this.sent = [];
      this.webContents = new EventEmitter();
      this.webContents.mainFrame = { url: '' };
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = (channel, data) => this.sent.push({ channel, data });
    }
    isDestroyed() {
      return this.destroyed;
    }
    hide() {
      this.visible = false;
    }
    showInactive() {
      this.visible = true;
    }
    setIgnoreMouseEvents(value) {
      this.ignoresMouse = value;
    }
    setVisibleOnAllWorkspaces(value) {
      this.allWorkspaces = value;
    }
    setBounds(value) {
      this.bounds = value;
    }
    loadFile(filename) {
      this.webContents.mainFrame.url = pathToFileURL(filename).href;
      return new Promise((resolve) => {
        finishLoad = resolve;
      });
    }
    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }
  }
  const controller = createExplanationTooltip({
    parent,
    BrowserWindow: Window,
    ipcMain,
    getContent: () => content,
    getWorkArea: () => area,
  });
  return {
    controller,
    parent,
    child,
    ipcMain,
    setContent(value) {
      content = value;
    },
    async ready() {
      finishLoad();
      await Promise.resolve();
    },
    measure(
      token,
      height = 82,
      event = { sender: child.webContents, senderFrame: child.webContents.mainFrame },
    ) {
      ipcMain.emit(sizeChannel, event, token, height);
    },
  };
}

test('tooltip anchors must be finite input rectangles wholly inside the main window', () => {
  const bounds = { width: 376, height: 56 };
  assert.deepEqual(validateTooltipAnchor(anchor, bounds), anchor);
  for (const invalid of [
    null,
    [],
    {},
    { ...anchor, x: -1 },
    { ...anchor, y: Infinity },
    { ...anchor, width: 0 },
    { ...anchor, height: 90 },
    { ...anchor, x: 300 },
    { ...anchor, width: '120' },
  ]) {
    assert.throws(() => validateTooltipAnchor(invalid, bounds), TypeError);
  }
});

test('tooltip flips above near the bottom and clamps both horizontal screen edges', () => {
  const parent = { x: 0, y: 850, width: 376, height: 56 };
  const above = tooltipBounds(parent, anchor, 360, 100, area);
  assert.equal(above.y, parent.y + anchor.y - 4 - 100);
  assert.equal(above.x, 0);
  const below = tooltipBounds({ ...parent, x: 1400, y: 100 }, anchor, 212, 82, area);
  assert.equal(below.y, 100 + anchor.y + anchor.height + 4);
  assert.equal(below.x + below.width, area.width);
});

test('leaving during first load or measurement prevents a delayed tooltip from appearing', async (t) => {
  const data = fixture();
  t.after(() => data.controller.dispose());
  data.controller.show(anchor);
  data.controller.hide();
  await data.ready();
  assert.equal(data.child.sent.length, 0);
  assert.equal(data.child.visible, false);
  data.controller.show(anchor);
  const oldToken = data.child.sent.at(-1).data.token;
  data.controller.hide();
  data.measure(oldToken);
  assert.equal(data.child.visible, false);
  data.controller.show(anchor);
  const currentToken = data.child.sent.at(-1).data.token;
  data.measure(oldToken);
  assert.equal(data.child.visible, false);
  data.measure(currentToken);
  assert.equal(data.child.visible, true);
  assert.equal(data.child.options.focusable, false);
  assert.equal(data.child.options.alwaysOnTop, false);
  assert.equal(data.child.options.parent, data.parent);
  assert.equal(data.child.ignoresMouse, true);
});

test('only the tooltip page may report bounded sizes and only current revealed content appears', async (t) => {
  const data = fixture();
  t.after(() => data.controller.dispose());
  await data.ready();
  data.controller.show(anchor);
  const token = data.child.sent.at(-1).data.token;
  data.measure(token, 82, { sender: {}, senderFrame: data.child.webContents.mainFrame });
  data.measure(token, 82, {
    sender: data.child.webContents,
    senderFrame: { url: 'file:///other.html' },
  });
  data.measure(token, 161);
  data.measure(token, NaN);
  assert.equal(data.child.visible, false);
  data.setContent(null);
  data.measure(token);
  assert.equal(data.child.visible, false);
  assert.equal(data.controller.show(anchor), false);
  data.setContent({ id: 'a', answer: '答案', explanation: 'x'.repeat(501) });
  assert.equal(data.controller.show(anchor), false);
});

test('parent movement, blur, hidden state and changed questions hide the tooltip; dispose removes listeners', async () => {
  const data = fixture();
  await data.ready();
  for (const event of ['blur', 'move', 'moved', 'resize', 'hide', 'minimize']) {
    data.controller.show(anchor);
    data.measure(data.child.sent.at(-1).data.token);
    assert.equal(data.child.visible, true);
    data.parent.emit(event);
    assert.equal(data.child.visible, false, event);
  }
  data.controller.show(anchor);
  const token = data.child.sent.at(-1).data.token;
  data.measure(token);
  data.setContent({ id: 'next', answer: '下一题', explanation: '新题的说明' });
  data.controller.refresh();
  data.measure(token);
  assert.equal(data.child.visible, false);
  data.controller.dispose();
  assert.equal(data.child.destroyed, true);
  assert.equal(data.ipcMain.listenerCount(sizeChannel), 0);
  assert.equal(data.parent.listenerCount('move'), 0);
  assert.equal(data.parent.webContents.listenerCount('did-start-loading'), 0);
  assert.equal(data.controller.show(anchor), false);
});
