import { CATEGORIES, DIFFICULTIES, QUESTIONS } from './data/questions.js';
import { normalizeAnswer } from './answer.js';
import { validatePinnedQuestion } from './question-bank.js';
export { normalizeAnswer } from './answer.js';

const categoryIds = CATEGORIES.map(({ id }) => id);
const difficultyIds = DIFFICULTIES.map(({ id }) => id);
const difficultyBits = new Map(difficultyIds.map((id, index) => [id, 1 << index]));
const allDifficulties = (1 << difficultyIds.length) - 1;
const normalizedAnswers = new WeakMap();
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const MAX_HISTORY_IDS = 50000;

export const DEFAULT_PREFERENCES = Object.freeze({
  layout: 'line',
  selectedCategories: Object.freeze([...categoryIds]),
  selectedDifficulties: Object.freeze([...difficultyIds]),
});

export function isCorrectAnswer(question, value) {
  const normalized = normalizeAnswer(value);
  if (!normalized || !isRecord(question)) return false;
  const accepted = normalizedAnswers.get(question);
  if (accepted) return accepted.has(normalized);
  if (normalizeAnswer(question.answer) === normalized) return true;
  return (
    Array.isArray(question.aliases) &&
    question.aliases.some((answer) => normalizeAnswer(answer) === normalized)
  );
}

export function sanitizePreferences(raw) {
  const preferences = isRecord(raw) ? raw : {};
  const selected = Array.isArray(preferences.selectedCategories)
    ? categoryIds.filter((id) => preferences.selectedCategories.includes(id))
    : [];
  const difficulties = Array.isArray(preferences.selectedDifficulties)
    ? difficultyIds.filter((id) => preferences.selectedDifficulties.includes(id))
    : [];
  return {
    layout: preferences.layout === 'stacked' ? 'stacked' : 'line',
    selectedCategories: selected.length ? selected : [...categoryIds],
    selectedDifficulties: difficulties.length ? difficulties : [...difficultyIds],
  };
}

function randomIndex(length, rng) {
  const value = rng();
  const bounded = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return Math.min(length - 1, Math.floor(bounded * length));
}

/** Each validated library owns its indexes; replacement cannot leave stale caches. */
export function createGame(questions) {
  if (!Array.isArray(questions) || !questions.length)
    throw new TypeError('A nonempty question bank is required');
  const byId = new Map(questions.map((q) => [q.id, q]));
  const byCategory = new Map(
    categoryIds.map((id) => [id, questions.filter((q) => q.categoryId === id)]),
  );
  const candidatePools = new Map(
    categoryIds.map((id) => [id, new Map([[allDifficulties, byCategory.get(id)]])]),
  );
  for (const question of questions) {
    if (Object.isFrozen(question) && (!question.aliases || Object.isFrozen(question.aliases))) {
      normalizedAnswers.set(
        question,
        new Set([question.answer, ...(question.aliases || [])].map(normalizeAnswer)),
      );
    }
  }
  const getQuestionById = (id) => byId.get(id);
  const history = (value) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.filter(
              (id) => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id),
            ),
          ),
        ].slice(-MAX_HISTORY_IDS)
      : [];

  function eligibleGroups(options) {
    const { selectedCategories, selectedDifficulties } = sanitizePreferences(options);
    const mask = selectedDifficulties.reduce((value, id) => value | difficultyBits.get(id), 0);
    return selectedCategories
      .map((id) => {
        const pools = candidatePools.get(id);
        if (!pools.has(mask))
          pools.set(
            mask,
            byCategory.get(id).filter((q) => mask & difficultyBits.get(q.difficulty)),
          );
        return pools.get(mask);
      })
      .filter((group) => group.length);
  }

  /** Never-seen questions across all selected categories precede repeats. */
  function pickQuestion(options = {}, rng = Math.random) {
    const supplied = isRecord(options) ? options : {};
    const random = typeof rng === 'function' ? rng : Math.random;
    const eligible = eligibleGroups(supplied);
    const withoutPrevious = eligible
      .map((group) => group.filter((q) => q.id !== supplied.previousQuestionId))
      .filter((group) => group.length);
    const safe = withoutPrevious.length ? withoutPrevious : eligible;
    const seen = new Set(Array.isArray(supplied.seenIds) ? supplied.seenIds : []);
    const roundIds = Array.isArray(supplied.roundSeenIds)
      ? supplied.roundSeenIds
      : Array.isArray(supplied.seenIds)
        ? supplied.seenIds
        : [];
    const rounds = new Set(roundIds);
    const unseen = safe
      .map((group) => group.filter((q) => !seen.has(q.id)))
      .filter((group) => group.length);
    const remaining = unseen.length
      ? unseen
      : safe.map((group) => group.filter((q) => !rounds.has(q.id))).filter((group) => group.length);
    const groups = remaining.length ? remaining : safe;
    const group = groups[randomIndex(groups.length, random)];
    return group[randomIndex(group.length, random)];
  }

  function sanitizeSession(raw) {
    const session = isRecord(raw) ? raw : {};
    const preferences = sanitizePreferences(session.preferences);
    const seenIds = history(session.seenIds);
    // Version 1 already recorded the first pass; use it to seed a round.
    const roundSeenIds = history(
      Array.isArray(session.roundSeenIds) ? session.roundSeenIds : seenIds,
    );
    let pinnedQuestion;
    if (session.pinnedQuestion) {
      try {
        const pinned = validatePinnedQuestion(session.pinnedQuestion);
        const current = getQuestionById(session.questionId);
        if (
          pinned.id === session.questionId &&
          (!current ||
            (pinned.categoryId === current.categoryId &&
              normalizeAnswer(pinned.answer) === normalizeAnswer(current.answer)))
        )
          pinnedQuestion = pinned;
      } catch {
        /* Invalid saved clue data falls back to the active library. */
      }
    }
    const savedQuestion = pinnedQuestion || getQuestionById(session.questionId);
    const question = savedQuestion || pickQuestion({ ...preferences, seenIds, roundSeenIds });
    return {
      version: 2,
      preferences,
      questionId: question.id,
      draft:
        savedQuestion && typeof session.draft === 'string'
          ? Array.from(session.draft).slice(0, 64).join('')
          : '',
      hintLevel:
        savedQuestion &&
        Number.isInteger(session.hintLevel) &&
        session.hintLevel >= 0 &&
        session.hintLevel <= 2
          ? session.hintLevel
          : 0,
      seenIds,
      roundSeenIds,
      folded: session.folded === true,
      ...(pinnedQuestion ? { pinnedQuestion } : {}),
    };
  }

  function advanceSession(raw, rng = Math.random) {
    const session = sanitizeSession(raw);
    const previousQuestionId = isRecord(raw) ? raw.questionId : session.questionId;
    const eligible = eligibleGroups(session.preferences).flat();
    const seen = new Set(session.seenIds);
    const round = new Set(session.roundSeenIds);
    seen.add(previousQuestionId);
    round.add(previousQuestionId);
    if (eligible.every((q) => seen.has(q.id)) && eligible.every((q) => round.has(q.id))) {
      for (const question of eligible) round.delete(question.id);
    }
    const question = pickQuestion(
      { ...session.preferences, previousQuestionId, seenIds: [...seen], roundSeenIds: [...round] },
      rng,
    );
    seen.add(question.id);
    round.add(question.id);
    const { pinnedQuestion: _pinned, ...next } = session;
    return {
      ...next,
      questionId: question.id,
      draft: '',
      hintLevel: 0,
      seenIds: history([...seen]),
      roundSeenIds: history([...round]),
    };
  }

  return Object.freeze({
    questions,
    getQuestionById,
    pickQuestion,
    sanitizeSession,
    advanceSession,
  });
}

const builtin = createGame(QUESTIONS);
export const { getQuestionById, pickQuestion, sanitizeSession, advanceSession } = builtin;
