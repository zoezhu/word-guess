'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createQuestionLibrary } = require('../electron/question-library.cjs');

async function fixture(t) {
  const [{ BUILTIN_BANK }, bankTools, { normalizeAnswer }] = await Promise.all([
    import('../src/data/questions.js'),
    import('../src/question-bank.js'),
    import('../src/answer.js'),
  ]);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'word-guess-library-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const options = {
    directory,
    builtin: BUILTIN_BANK,
    ...bankTools,
    normalizeAnswer,
    maxBytes: bankTools.MAX_PACK_BYTES,
  };
  return {
    directory,
    options,
    library: createQuestionLibrary(options),
    fresh: () => ({ ...structuredClone(BUILTIN_BANK), version: '2099.1.1' }),
  };
}

test('imported snapshots survive restart, while inspect never changes the active library', async (t) => {
  const { options, library, fresh } = await fixture(t);
  const candidate = fresh();
  const original = library.getPack();
  library.inspect(candidate);
  assert.equal(library.getPack(), original);
  library.install(candidate);
  assert.equal(library.isImported(), true);
  const restarted = createQuestionLibrary(options);
  assert.equal(restarted.getPack().version, candidate.version);
  assert.equal(restarted.isImported(), true);
  assert.throws(() => restarted.install(candidate), /版本号更高/);
  restarted.restoreBuiltin();
  const restored = createQuestionLibrary(options);
  assert.equal(restored.getPack().version, options.builtin.version);
  assert.equal(restored.isImported(), false);
});

test('IDs cannot change their answer/category, including after removal and app restart', async (t) => {
  const { options, library, fresh } = await fixture(t);
  const candidate = fresh();
  // A unique additional clue, followed by its retirement in the next snapshot.
  const extra = {
    ...candidate.questions[0],
    id: 'custom-stable-id',
    answer: '独立测试答案',
    emoji: ['🪷', '🛸', '🎐', '🧲'],
    arrangement: undefined,
  };
  candidate.questions.push(extra);
  library.install(candidate);
  const removed = fresh();
  removed.version = '2099.1.2';
  library.install(removed);
  const restarted = createQuestionLibrary(options);
  const reused = fresh();
  reused.version = '2099.1.3';
  reused.questions.push({ ...extra, answer: '不同测试答案' });
  assert.throws(() => restarted.install(reused), /必须使用新 ID/);
  const changed = fresh();
  changed.version = '2099.1.3';
  changed.questions[0].answer = '另一个有效答案';
  assert.throws(() => restarted.install(changed), /必须使用新 ID/);
  const repaired = fresh();
  repaired.version = '2099.1.3';
  repaired.questions[0].explanation += '补充说明。';
  assert.doesNotThrow(() => restarted.install(repaired));
});

test('failed atomic replacement keeps both the active bank and existing file unchanged', async (t) => {
  const { directory, library, fresh } = await fixture(t);
  library.install(fresh());
  const filename = path.join(directory, 'question-library.json');
  const saved = fs.readFileSync(filename, 'utf8');
  const before = library.getPack();
  const candidate = fresh();
  candidate.version = '2099.1.2';
  t.mock.method(fs, 'renameSync', () => {
    throw new Error('simulated disk failure');
  });
  assert.throws(() => library.install(candidate), /已保留原版/);
  assert.equal(library.getPack(), before);
  assert.equal(fs.readFileSync(filename, 'utf8'), saved);
  assert.equal(
    fs.readdirSync(directory).some((name) => name.endsWith('.tmp')),
    false,
  );
});

test('corrupt local library falls back to the offline builtin and reports the problem', async (t) => {
  const { directory, options } = await fixture(t);
  const filename = path.join(directory, 'question-library.json');
  fs.writeFileSync(filename, '{not json');
  const fallback = createQuestionLibrary(options);
  assert.equal(fallback.getPack().version, options.builtin.version);
  assert.ok(fallback.getWarning().includes('已使用内置题库'));
  assert.equal(fs.readFileSync(filename, 'utf8'), '{not json');
});

test('builtin-only updates remember retired IDs from both the first and later app releases', async (t) => {
  const { directory, options } = await fixture(t);
  const filename = path.join(directory, 'question-library.json');
  const retired = options.builtin.questions[0];
  const extra = {
    ...retired,
    id: 'later-builtin-id',
    answer: '内置新增测试答案',
    emoji: ['🪷', '🛸', '🎐', '🧲'],
    arrangement: undefined,
  };
  const expanded = {
    ...options.builtin,
    version: '2099.1.1',
    questions: [...options.builtin.questions.filter((q) => q.id !== retired.id), extra],
  };
  assert.equal(JSON.parse(fs.readFileSync(filename, 'utf8')).source, 'builtin');
  const updated = createQuestionLibrary({ ...options, builtin: expanded });
  assert.equal(updated.getWarning(), null);
  assert.equal(updated.getPack().version, expanded.version);
  const reduced = {
    ...expanded,
    version: '2099.1.2',
    questions: expanded.questions.filter((q) => q.id !== extra.id),
  };
  const restarted = createQuestionLibrary({ ...options, builtin: reduced });
  for (const removed of [retired, extra]) {
    const reused = {
      ...reduced,
      version: '2099.1.3',
      questions: [...reduced.questions, { ...removed, answer: '完全不同的新答案' }],
    };
    assert.throws(() => restarted.install(reused), /必须使用新 ID/);
  }
  const before = fs.readFileSync(filename, 'utf8');
  const inode = fs.statSync(filename).ino;
  createQuestionLibrary({ ...options, builtin: reduced });
  assert.equal(fs.readFileSync(filename, 'utf8'), before);
  assert.equal(fs.statSync(filename).ino, inode, 'unchanged identities do not rewrite the library');
});

test('recording new builtin identities keeps the imported selection across later app releases', async (t) => {
  const { directory, options, library, fresh } = await fixture(t);
  const imported = fresh();
  library.install(imported);
  const extra = {
    ...options.builtin.questions[0],
    id: 'new-bundled-id',
    answer: '应用新增测试答案',
    emoji: ['🪷', '🛸', '🎐', '🧲'],
    arrangement: undefined,
  };
  const expanded = {
    ...options.builtin,
    version: '2100.1.1',
    questions: [...options.builtin.questions, extra],
  };
  const updated = createQuestionLibrary({ ...options, builtin: expanded });
  assert.equal(updated.getPack().version, imported.version);
  assert.equal(updated.isImported(), true);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'question-library.json'), 'utf8'));
  assert.equal(saved.source, 'imported');
  assert.equal(saved.pack.version, imported.version);
  assert.ok(saved.identities[extra.id]);
  const restarted = createQuestionLibrary({
    ...options,
    builtin: { ...options.builtin, version: '2100.1.2' },
  });
  assert.equal(restarted.getPack().version, imported.version);
  assert.equal(restarted.isImported(), true);
  const candidate = fresh();
  candidate.version = '2100.1.3';
  candidate.questions.push({ ...extra, answer: '不同的新答案' });
  assert.throws(() => restarted.install(candidate), /必须使用新 ID/);
});

test('a startup identity-write failure keeps the game playable and reports a retryable warning', async (t) => {
  const { directory, options } = await fixture(t);
  const filename = path.join(directory, 'question-library.json');
  fs.unlinkSync(filename);
  const failure = t.mock.method(fs, 'renameSync', () => {
    throw new Error('simulated disk failure');
  });
  const library = createQuestionLibrary(options);
  assert.equal(library.getPack().version, options.builtin.version);
  assert.equal(library.isImported(), false);
  assert.ok(library.getWarning().includes('题目 ID 记录无法保存'));
  assert.equal(fs.existsSync(filename), false);
  assert.equal(
    fs.readdirSync(directory).some((name) => name.endsWith('.tmp')),
    false,
  );
  failure.mock.restore();
  const restarted = createQuestionLibrary(options);
  assert.equal(restarted.getWarning(), null);
  assert.ok(fs.existsSync(filename));
});

test('application updates respect an explicit imported bank and an explicit builtin selection', async (t) => {
  const { options, library, fresh } = await fixture(t);
  const candidate = fresh();
  library.install(candidate);
  const nextApp = { ...options, builtin: { ...options.builtin, version: '2100.1.1' } };
  const updated = createQuestionLibrary(nextApp);
  assert.equal(updated.getPack().version, candidate.version);
  assert.equal(updated.isImported(), true);
  updated.restoreBuiltin();
  const laterApp = createQuestionLibrary({
    ...options,
    builtin: { ...options.builtin, version: '2100.1.2' },
  });
  assert.equal(laterApp.getPack().version, '2100.1.2');
  assert.equal(laterApp.isImported(), false);
});
