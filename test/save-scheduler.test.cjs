'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSaveScheduler } = require('../electron/save-scheduler.cjs');

test('a burst shares one promise and writes the latest state after 180 ms idle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let draft = 'first';
  const writes = [];
  const scheduler = createSaveScheduler({ write: () => writes.push(draft) });

  const first = scheduler.schedule();
  t.mock.timers.tick(100);
  draft = 'latest';
  assert.equal(scheduler.schedule(), first);
  t.mock.timers.tick(179);
  assert.deepEqual(writes, []);
  t.mock.timers.tick(1);
  assert.deepEqual(writes, ['latest']);
  await first;
  t.mock.timers.tick(1000);
  assert.deepEqual(writes, ['latest']);
});

test('continuous input writes within one second and starts a fresh batch', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let draft = 0;
  const writes = [];
  const scheduler = createSaveScheduler({ write: () => writes.push(draft) });
  const first = scheduler.schedule();

  for (let i = 1; i <= 9; i++) {
    t.mock.timers.tick(100);
    draft = i;
    assert.equal(scheduler.schedule(), first);
  }
  t.mock.timers.tick(99);
  assert.deepEqual(writes, []);
  t.mock.timers.tick(1);
  assert.deepEqual(writes, [9]);
  await first;

  draft = 10;
  const next = scheduler.schedule();
  assert.notEqual(next, first);
  t.mock.timers.tick(179);
  assert.deepEqual(writes, [9]);
  t.mock.timers.tick(1);
  assert.deepEqual(writes, [9, 10]);
  await next;
  t.mock.timers.tick(1000);
  assert.deepEqual(writes, [9, 10]);
});

test('exit flush is synchronous, clears timers, and does not rewrite clean state', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let writes = 0;
  const scheduler = createSaveScheduler({
    write: () => {
      writes++;
    },
  });
  scheduler.flush();
  assert.equal(writes, 0);

  const pending = scheduler.schedule();
  t.mock.timers.tick(30);
  scheduler.flush();
  assert.equal(writes, 1);
  await pending;
  scheduler.flush();
  t.mock.timers.tick(2000);
  assert.equal(writes, 1);
});

test('a failed batch rejects all callers and the next batch can save newer state', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let fail = true;
  let draft = 'first';
  let attempts = 0;
  const writes = [];
  const failure = new Error('disk unavailable');
  const scheduler = createSaveScheduler({
    write() {
      attempts++;
      if (fail) throw failure;
      writes.push(draft);
    },
  });

  const first = scheduler.schedule();
  const second = scheduler.schedule();
  assert.equal(second, first);
  const rejections = Promise.all([
    assert.rejects(first, (error) => error === failure),
    assert.rejects(second, (error) => error === failure),
  ]);
  t.mock.timers.tick(180);
  await rejections;
  t.mock.timers.tick(2000);
  assert.equal(attempts, 1);

  fail = false;
  draft = 'latest';
  const recovered = scheduler.schedule();
  assert.notEqual(recovered, first);
  t.mock.timers.tick(180);
  await recovered;
  assert.deepEqual(writes, ['latest']);
  scheduler.flush();
  assert.equal(attempts, 2);
});

test('exit flush can retry unsaved state after a failed scheduled write', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  const scheduler = createSaveScheduler({
    write() {
      if (++attempts === 1) throw new Error('temporary failure');
    },
  });
  const rejected = assert.rejects(scheduler.schedule(), /temporary failure/);
  t.mock.timers.tick(180);
  await rejected;

  scheduler.flush();
  assert.equal(attempts, 2);
  scheduler.flush();
  t.mock.timers.tick(2000);
  assert.equal(attempts, 2);
});
