'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGameStorage, MAX_STATE_BYTES } = require('../electron/game-storage.cjs');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'word-guess-storage-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return {
    directory,
    storage: createGameStorage(directory),
    stateFile: path.join(directory, 'state.json'),
    historyFile: path.join(directory, 'history.json'),
  };
}

test('legacy inline histories migrate without losing draft, hints, preferences or position', (t) => {
  const { directory, stateFile, storage } = fixture(t);
  const old = {
    version: 1,
    anchor: { right: 700, top: 900 },
    game: {
      version: 1,
      questionId: 'idiom-chicken',
      draft: '草稿',
      hintLevel: 1,
      folded: true,
      preferences: {
        layout: 'stacked',
        selectedCategories: ['idioms'],
        selectedDifficulties: ['normal'],
      },
      seenIds: ['idiom-chicken'],
    },
  };
  fs.writeFileSync(stateFile, JSON.stringify(old));
  const read = storage.read();
  assert.deepEqual(read, old);
  read.game.version = 2;
  read.game.roundSeenIds = [...read.game.seenIds];
  storage.write(read);
  const onDisk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(onDisk.game.seenIds, undefined);
  assert.equal(onDisk.historyVersion, 1);
  const restored = createGameStorage(directory).read();
  assert.deepEqual(restored.game, read.game);
  assert.deepEqual(restored.anchor, old.anchor);
});

test('large histories do not enlarge the draft file or get rewritten on each keystroke', (t) => {
  const { directory, stateFile, historyFile, storage } = fixture(t);
  const game = {
    questionId: 'question-1',
    draft: '',
    seenIds: Array.from({ length: 10000 }, (_, i) => `question-${i}`),
    roundSeenIds: Array.from({ length: 9000 }, (_, i) => `question-${i}`),
  };
  storage.write({ game, anchor: null });
  const inode = fs.statSync(historyFile).ino;
  assert.ok(fs.statSync(historyFile).size > MAX_STATE_BYTES);
  assert.ok(fs.statSync(stateFile).size < MAX_STATE_BYTES);
  game.draft = '新的输入';
  storage.write({ game, anchor: null });
  assert.equal(fs.statSync(historyFile).ino, inode);
  assert.deepEqual(createGameStorage(directory).read().game, game);
});

test('a broken history file preserves the rest of the current game', (t) => {
  const { directory, historyFile, storage } = fixture(t);
  storage.write({
    game: { questionId: 'question-1', draft: '保留', hintLevel: 2, seenIds: ['question-1'] },
    anchor: null,
  });
  fs.writeFileSync(historyFile, '{bad');
  const restored = createGameStorage(directory).read();
  assert.equal(restored.game.draft, '保留');
  assert.equal(restored.game.hintLevel, 2);
  assert.deepEqual(restored.game.seenIds, []);
});

test('an oversized current state is rejected before either file changes', (t) => {
  const { stateFile, historyFile, storage } = fixture(t);
  storage.write({ game: { draft: 'old', seenIds: ['old'] }, anchor: null });
  const state = fs.readFileSync(stateFile, 'utf8');
  const history = fs.readFileSync(historyFile, 'utf8');
  assert.throws(
    () => storage.write({ game: { draft: 'x'.repeat(MAX_STATE_BYTES + 1), seenIds: ['new'] } }),
    /size limit/,
  );
  assert.equal(fs.readFileSync(stateFile, 'utf8'), state);
  assert.equal(fs.readFileSync(historyFile, 'utf8'), history);
});
