'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('tooltip measurement waits for the native viewport width and follows text wrapping without duplicate replies', () => {
  let onContent;
  let onObservedResize;
  let cardHeight = 74;
  const messages = [];
  const handlers = new Map();
  const card = { getBoundingClientRect: () => ({ height: cardHeight }) };
  const answer = { textContent: '' };
  const explanation = { textContent: '' };
  const window = {
    innerWidth: 360,
    addEventListener: (name, callback) => handlers.set(name, callback),
    wordGuessExplanation: {
      onContent: (callback) => {
        onContent = callback;
      },
      measured: (token, height) => messages.push([token, height]),
    },
  };
  class ResizeObserver {
    constructor(callback) {
      onObservedResize = callback;
    }
    observe(element) {
      assert.equal(element, card);
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/explanation.js'), 'utf8'), {
    window,
    ResizeObserver,
    document: {
      querySelector: (selector) =>
        ({
          '.explanation-card': card,
          '.explanation-answer': answer,
          '.explanation-text': explanation,
        })[selector],
    },
  });
  onContent({ token: 1, width: 212, answer: '温水煮青蛙', explanation: '较窄窗口中的长说明。' });
  assert.deepEqual(messages, [], 'old wide viewport must not produce a premature height');
  window.innerWidth = 212;
  cardHeight = 110;
  handlers.get('resize')();
  assert.deepEqual(messages, [[1, 118]]);
  onObservedResize();
  assert.equal(messages.length, 1, 'unchanged height must not cause resize feedback loops');
  cardHeight = 128;
  onObservedResize();
  assert.deepEqual(messages.at(-1), [1, 136]);
  onContent({ token: 2, width: 212, answer: '新题', explanation: '<img src=x>作为纯文字显示' });
  assert.deepEqual(messages.at(-1), [2, 136], 'new requests still need their own acknowledgement');
  assert.equal(explanation.textContent, '<img src=x>作为纯文字显示');
  cardHeight = 240;
  onObservedResize();
  assert.deepEqual(messages.at(-1), [2, 160]);
});
