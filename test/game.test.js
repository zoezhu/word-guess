import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, DIFFICULTIES, QUESTIONS } from '../src/data/questions.js';
import {
  DEFAULT_PREFERENCES,
  getQuestionById,
  normalizeAnswer,
  isCorrectAnswer,
  sanitizePreferences,
  pickQuestion,
  sanitizeSession,
  createGame,
} from '../src/game.js';

test('bank covers nine categories and fits the compact emoji strip', () => {
  assert.equal(CATEGORIES.length, 9);
  assert.deepEqual(DIFFICULTIES, [
    { id: 'easy', label: '简单' },
    { id: 'normal', label: '一般' },
    { id: 'hard', label: '难' },
  ]);
  assert.equal(new Set(QUESTIONS.map(({ id }) => id)).size, QUESTIONS.length);
  for (const category of CATEGORIES) {
    assert.ok(
      QUESTIONS.filter((question) => question.categoryId === category.id).length >= 5,
      category.id,
    );
    for (const difficulty of DIFFICULTIES) {
      assert.ok(
        QUESTIONS.some(
          (question) =>
            question.categoryId === category.id && question.difficulty === difficulty.id,
        ),
        `${category.id}/${difficulty.id}`,
      );
    }
  }
  for (const question of QUESTIONS) {
    assert.ok(CATEGORIES.some(({ id }) => id === question.categoryId));
    assert.ok(
      question.emoji.length >= 1 && question.emoji.length <= (question.arrangement ? 8 : 4),
      question.id,
    );
    assert.ok(question.emoji.every((emoji) => typeof emoji === 'string' && emoji.length));
    assert.ok(question.clueText && question.answer && question.categoryLabel);
    assert.ok(question.categoryLabel.length <= 2, question.id);
    assert.ok(
      DIFFICULTIES.some(({ id }) => id === question.difficulty),
      question.id,
    );
  }
});

test('ID lookup shares immutable bank entries and rejects unknown or non-string IDs', () => {
  for (const question of QUESTIONS) {
    assert.equal(getQuestionById(question.id), question);
    assert.ok(Object.isFrozen(getQuestionById(question.id)));
  }
  for (const id of ['retired-question', '', null, undefined, {}, 1, ['brand-apple']]) {
    assert.equal(getQuestionById(id), undefined);
  }
});

test('defaults are all categories, and each sanitized copy is independent', () => {
  assert.equal(DEFAULT_PREFERENCES.layout, 'line');
  assert.equal(DEFAULT_PREFERENCES.selectedCategories.length, 9);
  assert.deepEqual(DEFAULT_PREFERENCES.selectedDifficulties, ['easy', 'normal', 'hard']);
  const one = sanitizePreferences(null);
  const two = sanitizePreferences();
  one.selectedCategories.pop();
  one.selectedDifficulties.pop();
  assert.equal(two.selectedCategories.length, 9);
  assert.equal(DEFAULT_PREFERENCES.selectedCategories.length, 9);
  assert.equal(two.selectedDifficulties.length, 3);
  assert.equal(DEFAULT_PREFERENCES.selectedDifficulties.length, 3);
});

test('preferences discard invalid data and cannot produce an empty question pool', () => {
  for (const invalid of [null, undefined, false, 'songs', [], 7]) {
    assert.deepEqual(sanitizePreferences(invalid), DEFAULT_PREFERENCES);
  }
  assert.deepEqual(
    sanitizePreferences({
      layout: 'stacked',
      selectedCategories: ['songs', 'songs', null, 'made-up', 'idioms'],
    }),
    {
      layout: 'stacked',
      selectedCategories: ['idioms', 'songs'],
      selectedDifficulties: ['easy', 'normal', 'hard'],
    },
  );
  assert.deepEqual(
    sanitizePreferences({ layout: 'huge', selectedCategories: [] }),
    DEFAULT_PREFERENCES,
  );
  assert.deepEqual(
    sanitizePreferences({ selectedCategories: ['unavailable'] }),
    DEFAULT_PREFERENCES,
  );
});

test('difficulty filters deduplicate known IDs and migrate missing, empty or invalid settings', () => {
  const mixed = sanitizePreferences({
    selectedCategories: ['songs'],
    selectedDifficulties: ['hard', null, 'easy', 'hard', 'medium'],
  });
  assert.deepEqual(mixed.selectedDifficulties, ['easy', 'hard']);
  for (const selectedDifficulties of [undefined, null, [], ['medium'], 'hard', false]) {
    const restored = sanitizePreferences({ selectedCategories: ['songs'], selectedDifficulties });
    assert.deepEqual(restored.selectedDifficulties, ['easy', 'normal', 'hard']);
    assert.deepEqual(restored.selectedCategories, ['songs']);
  }
});

test('answer comparison handles titles, full-width Latin text and real aliases', () => {
  assert.equal(normalizeAnswer(' 《  青花瓷  》！ '), '青花瓷');
  assert.equal(normalizeAnswer(' Ａｐｐｌｅ '), 'apple');
  assert.equal(normalizeAnswer('Spider—Man'), 'spiderman');
  assert.equal(normalizeAnswer(null), '');
  assert.equal(normalizeAnswer({}), '');
  assert.ok(
    isCorrectAnswer(
      QUESTIONS.find(({ id }) => id === 'brand-horse'),
      'ｂｍｗ',
    ),
  );
  assert.ok(
    isCorrectAnswer(
      QUESTIONS.find(({ id }) => id === 'food-tomato'),
      '西红柿炒鸡蛋',
    ),
  );
  assert.ok(
    isCorrectAnswer(
      QUESTIONS.find(({ id }) => id === 'screen-spider'),
      'Spider Man',
    ),
  );
  assert.equal(isCorrectAnswer(QUESTIONS[0], ' '), false);
  assert.equal(isCorrectAnswer({}, ''), false);
  assert.equal(isCorrectAnswer(null, 'abc'), false);
  assert.equal(isCorrectAnswer(QUESTIONS[0], '鸡飞狗跳'), false);
});

test('cached bank answers cannot leak into mutable custom questions with the same ID', () => {
  const builtin = getQuestionById('brand-apple');
  const custom = { id: builtin.id, answer: '旧答案', aliases: ['旧别名'] };
  assert.equal(isCorrectAnswer(custom, builtin.answer), false);
  assert.ok(isCorrectAnswer(custom, '《旧答案》'));
  assert.ok(isCorrectAnswer(custom, '旧别名'));
  custom.answer = '新答案';
  custom.aliases[0] = 'New Alias';
  assert.equal(isCorrectAnswer(custom, '旧答案'), false);
  assert.equal(isCorrectAnswer(custom, '旧别名'), false);
  assert.ok(isCorrectAnswer(custom, ' 新答案 '));
  assert.ok(isCorrectAnswer(custom, 'ＮＥＷ－ＡＬＩＡＳ'));
  assert.ok(isCorrectAnswer(builtin, 'ＡＰＰＬＥ'));
  assert.equal(isCorrectAnswer(builtin, '新答案'), false);
});

test('selection respects categories and never immediately repeats', () => {
  for (const category of CATEGORIES) {
    let previousQuestionId;
    for (let i = 0; i < 20; i += 1) {
      const question = pickQuestion(
        { selectedCategories: [category.id], previousQuestionId },
        () => 0,
      );
      assert.equal(question.categoryId, category.id);
      assert.notEqual(question.id, previousQuestionId);
      previousQuestionId = question.id;
    }
  }
});

test('selection prioritizes unseen questions, then allows an exhausted category to cycle', () => {
  const categoryQuestions = QUESTIONS.filter(({ categoryId }) => categoryId === 'songs');
  const target = categoryQuestions.at(-1);
  const seenIds = categoryQuestions.slice(0, -1).map(({ id }) => id);
  assert.equal(pickQuestion({ selectedCategories: ['songs'], seenIds }, () => 0).id, target.id);
  const afterExhaustion = pickQuestion(
    {
      selectedCategories: ['songs'],
      seenIds: categoryQuestions.map(({ id }) => id),
      previousQuestionId: target.id,
    },
    () => 1,
  );
  assert.equal(afterExhaustion.categoryId, 'songs');
  assert.notEqual(afterExhaustion.id, target.id);
});

test('all seven nonempty difficulty combinations work within every single category', () => {
  const difficultyIds = DIFFICULTIES.map(({ id }) => id);
  for (const { id: categoryId } of CATEGORIES) {
    for (let mask = 1; mask < 8; mask += 1) {
      const selectedDifficulties = difficultyIds.filter((_, index) => mask & (1 << index));
      const eligible = QUESTIONS.filter(
        (question) =>
          question.categoryId === categoryId && selectedDifficulties.includes(question.difficulty),
      );
      assert.ok(eligible.length, `${categoryId}/${selectedDifficulties}`);
      const seenIds = [];
      let previousQuestionId;
      for (let draw = 0; draw < eligible.length + 2; draw += 1) {
        const question = pickQuestion(
          { selectedCategories: [categoryId], selectedDifficulties, previousQuestionId, seenIds },
          () => 0,
        );
        assert.equal(question.categoryId, categoryId);
        assert.ok(selectedDifficulties.includes(question.difficulty));
        if (eligible.length > 1) assert.notEqual(question.id, previousQuestionId);
        if (draw < eligible.length) assert.ok(!seenIds.includes(question.id), question.id);
        seenIds.push(question.id);
        previousQuestionId = question.id;
      }
    }
  }
});

test('changing difficulty selections keeps canonical bank order and two random draws', () => {
  const options = { selectedCategories: ['songs', 'idioms'], selectedDifficulties: [] };
  for (let mask = 1; mask < 8; mask += 1) {
    // Reuse the caller's array to catch caches tied to mutable array identity.
    options.selectedDifficulties.splice(
      0,
      Infinity,
      ...DIFFICULTIES.filter((_, index) => mask & (1 << index))
        .map(({ id }) => id)
        .reverse(),
    );
    const eligible = QUESTIONS.filter(
      (question) =>
        question.categoryId === 'idioms' &&
        options.selectedDifficulties.includes(question.difficulty),
    );
    options.previousQuestionId = eligible[0].id;
    options.seenIds = eligible.filter((_, index) => index % 2 === 0).map(({ id }) => id);
    const unseen = eligible.filter((_, index) => index % 2 === 1);
    for (const rank of [0, Math.floor(unseen.length / 2), unseen.length - 1]) {
      let calls = 0;
      const actual = pickQuestion(options, () =>
        calls++ === 0 ? 0 : (rank + 0.5) / unseen.length,
      );
      assert.equal(actual, unseen[rank], `difficulty mask ${mask}, rank ${rank}`);
      assert.equal(calls, 2);
    }
  }
});

test('unseen questions in another category precede repeats and never override immediate-repeat protection', () => {
  const idioms = QUESTIONS.filter((question) => question.categoryId === 'idioms');
  const previous = idioms[0];
  const options = {
    selectedCategories: ['idioms', 'songs'],
    previousQuestionId: previous.id,
    // Only the previous idiom is unseen; all songs are also unseen.
    seenIds: idioms.slice(1).map(({ id }) => id),
  };
  assert.equal(pickQuestion(options, () => 0).categoryId, 'songs');
});

test('a singleton filter repeats only when no other selected category can supply a question', () => {
  const singleton = QUESTIONS.find((q) => q.categoryId === 'daily' && q.difficulty === 'hard');
  const other = QUESTIONS.find(
    (q) => q.categoryId !== singleton.categoryId && q.difficulty === singleton.difficulty,
  );
  const game = createGame([singleton, other]);
  const options = {
    selectedCategories: [singleton.categoryId],
    selectedDifficulties: [singleton.difficulty],
    previousQuestionId: singleton.id,
  };
  assert.equal(
    game.pickQuestion(options, () => 0),
    singleton,
  );
  const otherCategory = other.categoryId;
  options.selectedCategories.push(otherCategory);
  const alternative = game.pickQuestion(options, () => 0);
  assert.equal(alternative.categoryId, otherCategory);
  assert.equal(alternative.difficulty, singleton.difficulty);
});

test('an exhausted hard-only pool across categories still avoids the previous question', () => {
  const categories = ['idioms', 'songs'];
  const hardQuestions = QUESTIONS.filter(
    (question) => categories.includes(question.categoryId) && question.difficulty === 'hard',
  );
  assert.ok(hardQuestions.length > 2);
  const previous = hardQuestions.find(({ categoryId }) => categoryId === 'idioms');
  const next = pickQuestion(
    {
      selectedCategories: categories,
      selectedDifficulties: ['hard'],
      previousQuestionId: previous.id,
      seenIds: hardQuestions.map(({ id }) => id),
    },
    () => 0,
  );
  assert.ok(categories.includes(next.categoryId));
  assert.equal(next.difficulty, 'hard');
  assert.notEqual(next.id, previous.id);
});

test('an exhausted single-category hard pool retains variety without relaxing filters', () => {
  const question = QUESTIONS.find(
    ({ categoryId, difficulty }) => categoryId === 'idioms' && difficulty === 'hard',
  );
  const eligible = QUESTIONS.filter(
    ({ categoryId, difficulty }) => categoryId === 'idioms' && difficulty === 'hard',
  );
  const next = pickQuestion(
    {
      selectedCategories: ['idioms'],
      selectedDifficulties: ['hard'],
      previousQuestionId: question.id,
      seenIds: eligible.map(({ id }) => id),
    },
    () => 1,
  );
  assert.ok(eligible.some(({ id }) => id === next.id));
  assert.notEqual(next.id, question.id);
});

test('unseen preference cannot leak an unselected difficulty into the result', () => {
  const eligible = QUESTIONS.filter(
    ({ categoryId, difficulty }) => categoryId === 'idioms' && difficulty === 'normal',
  );
  const target = eligible.at(-1);
  const next = pickQuestion(
    {
      selectedCategories: ['idioms'],
      selectedDifficulties: ['normal'],
      previousQuestionId: eligible[0].id,
      seenIds: eligible.slice(0, -1).map(({ id }) => id),
    },
    () => 0,
  );
  assert.equal(next.id, target.id);
});

test('category draw is uniform by category slots, not weighted by question count', () => {
  const selectedCategories = ['idioms', 'songs', 'places'];
  for (let i = 0; i < selectedCategories.length; i += 1) {
    let calls = 0;
    const question = pickQuestion({ selectedCategories }, () =>
      calls++ === 0 ? (i + 0.5) / 3 : 0,
    );
    assert.equal(question.categoryId, selectedCategories[i]);
  }
  assert.ok(pickQuestion(null, () => NaN));
  assert.ok(pickQuestion({ selectedCategories: ['unknown'] }, () => -2));
  assert.ok(pickQuestion({}, () => 1));
});

test('session sanitization preserves a current draft even when its category is no longer selected', () => {
  const current = QUESTIONS.find(({ categoryId }) => categoryId === 'idioms');
  const session = sanitizeSession({
    version: 88,
    preferences: {
      layout: 'stacked',
      selectedCategories: ['songs'],
      selectedDifficulties: ['hard'],
    },
    questionId: current.id,
    draft: '鸡飞',
    hintLevel: 2,
    seenIds: [current.id, 'unknown', current.id, null],
    folded: true,
    injected: 'discard me',
  });
  assert.deepEqual(session, {
    version: 2,
    preferences: {
      layout: 'stacked',
      selectedCategories: ['songs'],
      selectedDifficulties: ['hard'],
    },
    questionId: current.id,
    draft: '鸡飞',
    hintLevel: 2,
    seenIds: [current.id, 'unknown'],
    roundSeenIds: [current.id, 'unknown'],
    folded: true,
  });
});

test('corrupt sessions recover to a selected category and bounded string/history data', () => {
  const allIds = QUESTIONS.map(({ id }) => id);
  const session = sanitizeSession({
    preferences: { selectedCategories: ['brands'], selectedDifficulties: ['hard'] },
    questionId: 'deleted-question',
    draft: '🧩'.repeat(100),
    folded: 'true',
    seenIds: [...allIds, ...allIds, {}, 123],
  });
  assert.equal(QUESTIONS.find(({ id }) => id === session.questionId).categoryId, 'brands');
  assert.equal(QUESTIONS.find(({ id }) => id === session.questionId).difficulty, 'hard');
  assert.equal(session.draft, '');
  assert.equal(
    Array.from(sanitizeSession({ questionId: allIds[0], draft: '🧩'.repeat(100) }).draft).length,
    64,
  );
  assert.equal(session.folded, false);
  assert.equal(session.seenIds.length, QUESTIONS.length);
  for (const raw of [null, undefined, [], 'broken']) {
    const result = sanitizeSession(raw);
    assert.ok(QUESTIONS.some(({ id }) => id === result.questionId));
    assert.equal(result.draft, '');
    assert.equal(result.folded, false);
  }
});

test('an old saved session retains its question and draft while enabling all difficulty levels', () => {
  const question = QUESTIONS.find(({ categoryId }) => categoryId === 'songs');
  const session = sanitizeSession({
    version: 1,
    preferences: { layout: 'stacked', selectedCategories: ['songs'] },
    questionId: question.id,
    draft: '未提交的答案',
    seenIds: [question.id],
    folded: true,
  });
  assert.deepEqual(session.preferences.selectedDifficulties, ['easy', 'normal', 'hard']);
  assert.equal(session.questionId, question.id);
  assert.equal(session.draft, '未提交的答案');
  assert.equal(session.preferences.layout, 'stacked');
  assert.equal(session.folded, true);
  assert.equal(session.hintLevel, 0);
});

test('each valid hint level survives a JSON save and restore without replacing the draft', () => {
  const question = QUESTIONS.find(({ categoryId }) => categoryId === 'songs');
  const draft = '  《我猜的ＡＢＣ》！？  ';
  for (const hintLevel of [0, 1, 2]) {
    const original = {
      version: 1,
      preferences: {
        layout: 'stacked',
        selectedCategories: ['brands'],
        selectedDifficulties: ['hard'],
      },
      questionId: question.id,
      draft,
      hintLevel,
      seenIds: [question.id],
      folded: true,
    };
    const sanitized = sanitizeSession(original);
    const restored = sanitizeSession(JSON.parse(JSON.stringify(sanitized)));
    assert.equal(restored.hintLevel, hintLevel);
    assert.equal(restored.questionId, question.id);
    assert.equal(restored.draft, draft);
    assert.equal(restored.folded, true);
    assert.deepEqual(restored.preferences.selectedCategories, ['brands']);
    assert.deepEqual(restored.preferences.selectedDifficulties, ['hard']);
    assert.deepEqual(restored, sanitized);
    assert.equal(original.draft, draft);
  }
});

test('only integer hint levels zero, one and two are accepted for an existing question', () => {
  const questionId = QUESTIONS[0].id;
  for (const hintLevel of [
    undefined,
    null,
    -1,
    3,
    0.5,
    1.5,
    NaN,
    Infinity,
    '0',
    '1',
    '2',
    true,
    false,
    [],
    {},
    new Number(2),
  ]) {
    const restored = sanitizeSession({ questionId, hintLevel, draft: '草稿' });
    assert.equal(restored.hintLevel, 0, `Rejected value: ${String(hintLevel)}`);
    assert.equal(restored.questionId, questionId);
    assert.equal(restored.draft, '草稿');
  }
  for (const raw of [null, undefined, [], 'broken']) {
    assert.equal(sanitizeSession(raw).hintLevel, 0);
  }
});

test('retired or invalid questions cannot carry their old draft or revealed answer into a new question', () => {
  for (const questionId of ['deleted-question', undefined, null, 42, {}]) {
    for (const hintLevel of [1, 2]) {
      const restored = sanitizeSession({
        questionId,
        hintLevel,
        draft: ' 旧题尚未提交的答案 ',
        preferences: { selectedCategories: ['songs'], selectedDifficulties: ['easy'] },
      });
      const freshQuestion = QUESTIONS.find(({ id }) => id === restored.questionId);
      assert.equal(freshQuestion.categoryId, 'songs');
      assert.equal(freshQuestion.difficulty, 'easy');
      assert.equal(restored.hintLevel, 0);
      assert.equal(restored.draft, '');
    }
  }
});
