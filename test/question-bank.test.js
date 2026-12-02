import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, DIFFICULTIES, QUESTIONS } from '../src/data/questions.js';
import { normalizeAnswer, sanitizeSession } from '../src/game.js';
import { CLUE_SIZE, getClueLayout } from '../src/clue.js';

test('the built-in bank grows without losing category and difficulty coverage', () => {
  assert.ok(QUESTIONS.length >= 520);
  for (const category of CATEGORIES) {
    const questions = QUESTIONS.filter((question) => question.categoryId === category.id);
    assert.ok(questions.length >= (category.id === 'idioms' ? 120 : 50), category.label);
    for (const difficulty of DIFFICULTIES) {
      const count = questions.filter((question) => question.difficulty === difficulty.id).length;
      assert.ok(count >= 1, `${category.label}/${difficulty.label}: ${count}`);
    }
  }
});

test('answers and aliases do not duplicate another question within a category', () => {
  const owners = new Map();
  for (const question of QUESTIONS) {
    for (const answer of [question.answer, ...(question.aliases || [])]) {
      assert.equal(typeof answer, 'string', question.id);
      const normalized = normalizeAnswer(answer);
      assert.ok(normalized.length, question.id);
      const key = `${question.categoryId}:${normalized}`;
      const owner = owners.get(key);
      assert.ok(!owner || owner === question.id, `${question.id} and ${owner} share ${answer}`);
      owners.set(key, question.id);
    }
  }
});

test('clues use individual pictorial emoji and are distinct including their geometry', () => {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
  const clues = new Map();
  const textSymbols =
    /[🔠🔡🔢🔣🔤🆎🅰🅱🅾🅿🆑🆒🆓ℹ🆔Ⓜ🆕🆖🆗🆘🆙🆚🈁🈂🈷🈶🈯🉐🈹🈚🈲🉑🈸🈴🈳㊗㊙🈺🈵🔟💯🔙🔚🔛🔜🔝]/u;
  for (const question of QUESTIONS) {
    for (const emoji of question.emoji) {
      assert.equal([...segmenter.segment(emoji)].length, 1, `${question.id}: ${emoji}`);
      assert.ok(/\p{Emoji}/u.test(emoji), `${question.id}: ${emoji} is not an emoji`);
      assert.ok(
        !/[\p{Letter}\p{Number}]/u.test(emoji) && !textSymbols.test(emoji),
        `${question.id}: ${emoji} contains a text or number clue`,
      );
    }
    const layout = getClueLayout(question);
    const glyphs = question.emoji
      .map((emoji, index) => {
        const { x, y, size, rotate = 0, flipX = false, layer = 0 } = layout[index];
        return [emoji.replace(/\uFE0F/gu, ''), x, y, size, rotate, flipX, layer];
      })
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const key = `${question.categoryId}:${JSON.stringify(glyphs)}`;
    assert.ok(!clues.has(key), `${question.id} and ${clues.get(key)} have identical clues`);
    clues.set(key, question.id);
  }
});

test('history can be stored separately from a bounded current-game snapshot', () => {
  const session = sanitizeSession({
    questionId: QUESTIONS.at(-1).id,
    seenIds: QUESTIONS.map((question) => question.id),
    draft: '🧩'.repeat(64),
  });
  assert.equal(session.seenIds.length, QUESTIONS.length);
  assert.equal(session.questionId, QUESTIONS.at(-1).id);
  const { seenIds, roundSeenIds, ...current } = session;
  assert.ok(Buffer.byteLength(JSON.stringify(current), 'utf8') < 32 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify({ seenIds, roundSeenIds }), 'utf8') < 8 * 1024 * 1024);
  assert.deepEqual(sanitizeSession(JSON.parse(JSON.stringify(session))), session);
});

test('every clue has an explicit reasoning path and readable bounded geometry', () => {
  const mechanisms = new Set(['literal', 'scene', 'spatial', 'count', 'homophone', 'association']);
  for (const question of QUESTIONS) {
    assert.ok(mechanisms.has(question.mechanism), `${question.id}: mechanism`);
    assert.equal(typeof question.explanation, 'string', question.id);
    assert.ok(question.explanation.length >= 8, `${question.id}: explanation`);
    if (question.arrangement) {
      assert.equal(question.arrangement.length, question.emoji.length, question.id);
      assert.ok(Object.isFrozen(question.arrangement), question.id);
      assert.ok(question.arrangement.every(Object.isFrozen), question.id);
    }
    const positions = getClueLayout(question);
    for (const position of positions) {
      assert.ok([position.x, position.y, position.size].every(Number.isFinite), question.id);
      assert.ok(position.size >= 10 && position.size <= 26, `${question.id}: readable glyph size`);
      const radians = ((position.rotate || 0) * Math.PI) / 180;
      const extent =
        (position.size * (Math.abs(Math.cos(radians)) + Math.abs(Math.sin(radians)))) / 2;
      assert.ok(
        position.x - extent >= -0.01 && position.x + extent <= CLUE_SIZE.width + 0.01,
        `${question.id}: horizontal bounds`,
      );
      assert.ok(
        position.y - extent >= -0.01 && position.y + extent <= CLUE_SIZE.height + 0.01,
        `${question.id}: vertical bounds`,
      );
      if (position.flipX !== undefined) assert.equal(typeof position.flipX, 'boolean', question.id);
      if (position.layer !== undefined)
        assert.ok(
          Number.isInteger(position.layer) && position.layer >= 0 && position.layer <= 5,
          question.id,
        );
    }
  }
});
