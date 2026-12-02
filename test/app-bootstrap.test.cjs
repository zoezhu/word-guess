'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Run the production controller with a minimal DOM and a controllable bridge.
// Rendering geometry is covered separately by the real Electron smoke suite.
async function start(bootstrap, notifications = [], commands = []) {
  const [{ BUILTIN_BANK, DIFFICULTIES }, gameTools, bankTools] = await Promise.all([
    import('../src/data/questions.js'),
    import('../src/game.js'),
    import('../src/question-bank.js'),
  ]);
  let notifyBank;
  let notifyCommand;
  let finishLoad;
  let saved;
  const desktop = {
    onQuestionBankChanged(callback) {
      notifyBank = callback;
    },
    onPreferencesChanged() {},
    onCommand(callback) {
      notifyCommand = callback;
    },
    loadGame: () =>
      new Promise((resolve) => {
        finishLoad = () => resolve(bootstrap);
      }),
    saveState: async (value) => {
      saved = structuredClone(value);
    },
    setWindowState: async () => {},
  };
  const elements = new Map();
  const node = (name) => {
    if (!elements.has(name))
      elements.set(name, {
        dataset: {},
        style: {},
        value: '',
        hidden: false,
        textContent: '',
        addEventListener() {},
        setAttribute() {},
        removeAttribute() {},
        setSelectionRange() {},
        focus() {},
        blur() {},
        querySelector: node,
      });
    return elements.get(name);
  };
  const context = {
    console,
    DIFFICULTIES,
    BUILTIN_BANK,
    ...gameTools,
    ...bankTools,
    readSession() {
      throw new Error('Desktop bootstrap must use the atomic API');
    },
    writeSession: (value) => desktop.saveState(value),
    renderClue() {},
    createExplanationTooltip: () => ({ hide() {} }),
    window: { wordGuessDesktop: desktop, addEventListener() {} },
    document: { getElementById: node, body: node('body'), addEventListener() {} },
    setTimeout() {
      return 0;
    },
    clearTimeout() {},
    performance,
  };
  const source = fs
    .readFileSync(path.join(__dirname, '../src/app.js'), 'utf8')
    .replace(/^import\b[\s\S]*?;\r?\n/gm, '');
  const ready = vm.runInNewContext(`(async () => {${source}\n})()`, context);
  for (const { pack, revision } of notifications) notifyBank(pack, revision);
  for (const command of commands) notifyCommand?.(command);
  finishLoad();
  await ready;
  return saved;
}

test('an import arriving during bootstrap cannot discard the old current clue or draft', async () => {
  const { BUILTIN_BANK } = await import('../src/data/questions.js');
  const question = BUILTIN_BANK.questions[0];
  const state = { questionId: question.id, draft: '旧草稿', hintLevel: 1, seenIds: [question.id] };
  const next = {
    ...BUILTIN_BANK,
    version: '2099.1.1',
    questions: BUILTIN_BANK.questions.filter((q) => q.id !== question.id),
  };
  const saved = await start({ state, pack: BUILTIN_BANK, revision: 0 }, [
    { pack: next, revision: 1 },
  ]);
  assert.equal(saved.questionId, question.id);
  assert.equal(saved.draft, state.draft);
  assert.equal(saved.hintLevel, 1);
  assert.equal(saved.pinnedQuestion.id, question.id);
  assert.equal(saved.bankToken, `${next.id}@${next.version}`);
});

test('a queued older event cannot replace the newer library captured in atomic bootstrap', async () => {
  const { BUILTIN_BANK } = await import('../src/data/questions.js');
  const newest = { ...BUILTIN_BANK, version: '2099.1.2' };
  const earlier = { ...BUILTIN_BANK, version: '2099.1.1' };
  const state = { questionId: BUILTIN_BANK.questions[0].id, draft: '保留', hintLevel: 2 };
  const saved = await start({ state, pack: newest, revision: 2 }, [{ pack: earlier, revision: 1 }]);
  assert.equal(saved.bankToken, `${newest.id}@${newest.version}`);
  assert.equal(saved.draft, state.draft);
  assert.equal(saved.hintLevel, 2);
});

for (const { folded, commands, expected } of [
  { folded: true, commands: ['restore'], expected: false },
  { folded: false, commands: ['fold'], expected: true },
  { folded: true, commands: ['fold', 'restore'], expected: false },
  { folded: false, commands: ['restore', 'fold'], expected: true },
]) {
  test(`startup commands ${commands.join(' → ')} retain the last requested window state`, async () => {
    const { BUILTIN_BANK } = await import('../src/data/questions.js');
    const state = {
      questionId: BUILTIN_BANK.questions[0].id,
      draft: '保留草稿',
      hintLevel: 1,
      folded,
    };
    const saved = await start({ state, pack: BUILTIN_BANK, revision: 0 }, [], commands);
    assert.equal(saved.folded, expected);
    assert.equal(saved.questionId, state.questionId);
    assert.equal(saved.draft, state.draft);
    assert.equal(saved.hintLevel, state.hintLevel);
  });
}
