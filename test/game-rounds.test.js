import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/game.js';
import { QUESTIONS } from '../src/data/questions.js';

const questions = [
  ...QUESTIONS.filter((q) => q.categoryId === 'idioms').slice(0, 2),
  ...QUESTIONS.filter((q) => q.categoryId === 'songs').slice(0, 4),
];
const preferences = { selectedCategories: ['idioms', 'songs'] };

test('unequal category sizes finish every question before repeating, across multiple rounds', () => {
  const game = createGame(questions);
  let state = game.sanitizeSession({
    questionId: questions[0].id,
    preferences,
    seenIds: [questions[0].id],
    roundSeenIds: [questions[0].id],
  });
  const draws = [state.questionId];
  for (let i = 1; i < questions.length * 4; i++) {
    const previous = state.questionId;
    state = game.advanceSession(state, () => 0);
    assert.notEqual(state.questionId, previous);
    draws.push(state.questionId);
    // Restore halfway through rounds to exercise persisted round membership.
    if (i % 3 === 0) state = game.sanitizeSession(JSON.parse(JSON.stringify(state)));
  }
  for (let start = 0; start < draws.length; start += questions.length) {
    assert.equal(new Set(draws.slice(start, start + questions.length)).size, questions.length);
  }
});

test('newly installed questions are preferred even in the middle of a repeat round', () => {
  const old = createGame(questions.slice(0, -1));
  const saved = old.sanitizeSession({
    preferences,
    questionId: questions[0].id,
    seenIds: questions.slice(0, -1).map((q) => q.id),
    roundSeenIds: [questions[0].id],
  });
  const updated = createGame(questions);
  assert.equal(updated.advanceSession(saved, () => 0).questionId, questions.at(-1).id);
});

test('switching filters retains other categories round progress and retired IDs', () => {
  const game = createGame(questions);
  const ids = questions.map((q) => q.id);
  const saved = game.sanitizeSession({
    preferences: { selectedCategories: ['idioms'] },
    questionId: questions[0].id,
    seenIds: [...ids, 'retired-valid-id'],
    roundSeenIds: ids,
  });
  const next = game.advanceSession(saved, () => 0);
  assert.ok(next.seenIds.includes('retired-valid-id'));
  for (const song of questions.filter((q) => q.categoryId === 'songs'))
    assert.ok(next.roundSeenIds.includes(song.id));
  assert.equal(next.roundSeenIds.filter((id) => id.startsWith('idiom')).length, 1);
});

test('a removed current clue stays playable across restart, then releases its pinned snapshot', () => {
  const previous = questions[0];
  const updated = createGame(questions.slice(1));
  const saved = updated.sanitizeSession({
    preferences,
    questionId: previous.id,
    pinnedQuestion: previous,
    draft: '我的草稿',
    hintLevel: 1,
    seenIds: [previous.id],
  });
  assert.equal(saved.questionId, previous.id);
  assert.equal(saved.draft, '我的草稿');
  assert.equal(saved.hintLevel, 1);
  assert.equal(saved.pinnedQuestion.answer, previous.answer);
  const next = updated.advanceSession(saved, () => 0);
  assert.notEqual(next.questionId, previous.id);
  assert.equal(next.pinnedQuestion, undefined);
  assert.equal(next.draft, '');
  assert.ok(next.seenIds.includes(previous.id));
});

test('invalid pinned clue data cannot reach the renderer', () => {
  const game = createGame(questions);
  const state = game.sanitizeSession({
    questionId: 'retired-id',
    draft: 'wrong draft',
    pinnedQuestion: { ...questions[0], id: 'retired-id', emoji: ['<script>'] },
  });
  assert.equal(state.pinnedQuestion, undefined);
  assert.equal(state.draft, '');
});
