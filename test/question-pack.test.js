import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_BANK } from '../src/data/questions.js';
import { getClueLayout } from '../src/clue.js';
import {
  validateQuestionPack,
  compareVersions,
  summarizeQuestionPack,
  serializeQuestionPack,
  MAX_PACK_BYTES,
} from '../src/question-bank.js';

test('a data-only pack round-trips the whole bank and strips unknown properties', () => {
  const raw = structuredClone(BUILTIN_BANK);
  raw.script = 'must not execute';
  raw.questions[0].html = '<script>bad</script>';
  const pack = validateQuestionPack(raw);
  assert.equal(pack.script, undefined);
  assert.equal(pack.questions[0].html, undefined);
  assert.equal(pack.questions.length, BUILTIN_BANK.questions.length);
  assert.ok(Object.isFrozen(pack.questions[0].emoji));
  raw.questions[0].answer = 'changed';
  assert.equal(pack.questions[0].answer, BUILTIN_BANK.questions[0].answer);
  assert.equal(
    summarizeQuestionPack(pack).categories.reduce((sum, c) => sum + c.total, 0),
    pack.questions.length,
  );
});

test('malformed, ambiguous and out-of-bounds packs are rejected', () => {
  const cases = [
    (raw) => {
      raw.schemaVersion = 99;
    },
    (raw) => {
      raw.version = 'latest';
    },
    (raw) => {
      raw.id = '../../outside';
    },
    (raw) => {
      raw.questions = [];
    },
    (raw) => {
      raw.questions.push(raw.questions[0]);
    },
    (raw) => {
      raw.questions[1].aliases = [raw.questions[0].answer];
    },
    (raw) => {
      raw.questions[1] = { ...raw.questions[0], id: 'copy', answer: '另一个答案' };
    },
    (raw) => {
      raw.questions[0].difficulty = 'impossible';
    },
    (raw) => {
      raw.questions[0].emoji = ['大', '🐔'];
    },
    (raw) => {
      raw.questions[0].emoji = ['💯'];
    },
    (raw) => {
      raw.questions[0].emoji = ['🐔🐔'];
    },
    (raw) => {
      raw.questions[0].emoji = ['🐔'];
      raw.questions[0].arrangement = [{ x: 54, y: 13, size: 26, rotate: 45 }];
    },
    (raw) => {
      raw.questions[0].emoji = ['🐔'];
      raw.questions[0].arrangement = [{ x: '50%', y: 13, size: 10 }];
    },
    (raw) => {
      raw.questions = raw.questions.filter((q) => q.categoryId !== 'brands');
    },
  ];
  for (const mutate of cases) {
    const raw = structuredClone(BUILTIN_BANK);
    mutate(raw);
    assert.throws(() => validateQuestionPack(raw), /题库无效/);
  }
});

test('bank versions compare numeric components instead of lexicographic text', () => {
  assert.equal(compareVersions('2026.12.10', '2026.12.2'), 1);
  assert.equal(compareVersions('2027.1.1', '2026.12.31'), 1);
  assert.equal(compareVersions('2026.12.2', '2026.12.2'), 0);
  assert.equal(compareVersions('1.9.9', '2.0.0'), -1);
});

test('full packs reject text-like emoji and keycaps while allowing graphical symbols', () => {
  const forbidden = ['#', '*', '#️⃣', '*️⃣', '0️⃣', '1⃣', '©', '®', '™', '©️', '®️', '™️'];
  for (const symbol of forbidden) {
    const raw = structuredClone(BUILTIN_BANK);
    raw.questions[0].emoji = [symbol];
    delete raw.questions[0].arrangement;
    assert.throws(
      () => validateQuestionPack(raw),
      /只能使用无文字的单个 Emoji/,
      JSON.stringify(symbol),
    );
  }

  const raw = structuredClone(BUILTIN_BANK);
  raw.questions[0].emoji = ['⬆️', '↔️', '⚫', '🔷'];
  delete raw.questions[0].arrangement;
  const validated = validateQuestionPack(raw);
  assert.deepEqual(validated.questions[0].emoji, raw.questions[0].emoji);
  assert.equal(validated.questions.length, BUILTIN_BANK.questions.length);
});

test('equivalent full rotations cannot hide duplicate clues or rewrite saved geometry', () => {
  for (const rotate of [0, 360, -360]) {
    const raw = structuredClone(BUILTIN_BANK);
    const index = raw.questions.findIndex((question) => !question.arrangement);
    const source = raw.questions[index];
    const arrangement = getClueLayout(source).map((position) => ({ ...position, rotate }));
    raw.questions.push({
      ...source,
      id: 'duplicate-full-turn',
      answer: '同图不同答案',
      aliases: [],
      arrangement,
    });
    assert.throws(() => validateQuestionPack(raw), /题面完全相同/, `rotation ${rotate}`);

    raw.questions.pop();
    source.arrangement = arrangement;
    const validated = validateQuestionPack(raw);
    assert.deepEqual(
      validated.questions[index].arrangement.map((position) => position.rotate),
      arrangement.map((position) => position.rotate),
    );
  }
});

test('export falls back to compact JSON at the import byte limit and rejects oversized data', () => {
  const overhead = Buffer.byteLength(JSON.stringify({ padding: '' }));
  const data = { padding: 'x'.repeat(MAX_PACK_BYTES - overhead) };
  const exported = serializeQuestionPack(data);
  assert.equal(Buffer.byteLength(exported), MAX_PACK_BYTES);
  assert.deepEqual(JSON.parse(exported), data);
  assert.throws(() => serializeQuestionPack({ padding: data.padding + '汉' }), /16 MiB/);
});
