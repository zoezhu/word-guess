import { CATEGORIES, DIFFICULTIES } from './data/catalog.js';
import { normalizeAnswer } from './answer.js';
import { CLUE_SIZE, getClueLayout } from './clue.js';

export const MAX_QUESTIONS = 10000;
export const MAX_PACK_BYTES = 16 * 1024 * 1024;
const categoryIds = new Set(CATEGORIES.map(({ id }) => id));
const difficultyIds = new Set(DIFFICULTIES.map(({ id }) => id));
const mechanisms = new Set(['literal', 'scene', 'spatial', 'count', 'homophone', 'association']);
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
// Unicode's Emoji property also includes text marks and keycap bases.
const textSymbols =
  /[#*©®™\u20E3🔠🔡🔢🔣🔤🆎🅰🅱🅾🅿🆑🆒🆓ℹ🆔Ⓜ🆕🆖🆗🆘🆙🆚🈁🈂🈷🈶🈯🉐🈹🈚🈲🉑🈸🈴🈳㊗㊙🈺🈵🔟💯🔙🔚🔛🔜🔝]/u;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (message) => {
  throw new Error(`题库无效：${message}`);
};
const encoder = new TextEncoder();
function string(value, name, max) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    Array.from(value).length > max ||
    /[\u0000-\u001f]/u.test(value)
  )
    fail(name);
  return value;
}
function identifier(value, name) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value)) fail(name);
  return value;
}
export function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** Accept data only. Rebuild whitelisted objects before they reach the renderer. */
export function validateQuestionPack(raw, { requireCoverage = true } = {}) {
  if (!record(raw) || raw.format !== 'word-guess-bank' || raw.schemaVersion !== 1)
    fail('不支持的文件格式或版本');
  const id = identifier(raw.id, '题库 ID');
  const title = string(raw.title, '题库名称', 80);
  if (typeof raw.version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(raw.version))
    fail('版本号应为三个数字，例如 2026.12.2');
  if (
    !Array.isArray(raw.questions) ||
    !raw.questions.length ||
    raw.questions.length > MAX_QUESTIONS
  )
    fail(`题量须为 1–${MAX_QUESTIONS}`);
  const ids = new Set();
  const answers = new Map();
  const clues = new Set();
  const questions = raw.questions.map((value, index) => {
    const where = `第 ${index + 1} 题`;
    if (!record(value)) fail(where);
    const qid = identifier(value.id, `${where} ID`);
    if (ids.has(qid)) fail(`重复 ID ${qid}`);
    ids.add(qid);
    if (
      !categoryIds.has(value.categoryId) ||
      !difficultyIds.has(value.difficulty) ||
      !mechanisms.has(value.mechanism)
    )
      fail(`${qid} 分类、难度或出题机制`);
    const question = {
      id: qid,
      categoryId: value.categoryId,
      categoryLabel: string(value.categoryLabel, `${qid} 分类短标签`, 2),
      difficulty: value.difficulty,
      answer: string(value.answer, `${qid} 答案`, 64),
      clueText: string(value.clueText, `${qid} 读屏描述`, 200),
      explanation: string(value.explanation, `${qid} 解题思路`, 500),
      mechanism: value.mechanism,
    };
    if (
      !Array.isArray(value.emoji) ||
      !value.emoji.length ||
      value.emoji.length > (value.arrangement ? 8 : 4)
    )
      fail(`${qid} Emoji 数量`);
    question.emoji = Object.freeze(
      value.emoji.map((emoji) => {
        if (
          typeof emoji !== 'string' ||
          emoji.length > 32 ||
          [...segmenter.segment(emoji)].length !== 1 ||
          !/\p{Emoji}/u.test(emoji) ||
          /[\p{Letter}\p{Number}]/u.test(emoji) ||
          textSymbols.test(emoji)
        )
          fail(`${qid} 只能使用无文字的单个 Emoji`);
        return emoji;
      }),
    );
    if (value.aliases !== undefined) {
      if (!Array.isArray(value.aliases) || value.aliases.length > 16) fail(`${qid} 别名`);
      question.aliases = Object.freeze(
        value.aliases.map((alias) => string(alias, `${qid} 别名`, 64)),
      );
    }
    for (const answer of [question.answer, ...(question.aliases || [])]) {
      const normalized = normalizeAnswer(answer);
      if (!normalized) fail(`${qid} 答案为空`);
      const key = `${question.categoryId}:${normalized}`;
      if (answers.has(key) && answers.get(key) !== qid)
        fail(`${qid} 与 ${answers.get(key)} 答案或别名重复`);
      answers.set(key, qid);
    }
    if (value.arrangement !== undefined) {
      if (!Array.isArray(value.arrangement) || value.arrangement.length !== question.emoji.length)
        fail(`${qid} 排布与 Emoji 数量不匹配`);
      question.arrangement = Object.freeze(
        value.arrangement.map((position) => {
          if (!record(position)) fail(`${qid} 排布`);
          const { x, y, size, rotate = 0, flipX = false, layer = 0 } = position;
          if (
            ![x, y, size, rotate].every(Number.isFinite) ||
            size < 10 ||
            size > 26 ||
            Math.abs(rotate) > 360 ||
            typeof flipX !== 'boolean' ||
            !Number.isInteger(layer) ||
            layer < 0 ||
            layer > 5
          )
            fail(`${qid} 排布参数`);
          return Object.freeze({ x, y, size, rotate, flipX, layer });
        }),
      );
    }
    const positions = getClueLayout(question);
    const glyphs = question.emoji
      .map((emoji, i) => {
        const { x, y, size, rotate = 0, flipX = false, layer = 0 } = positions[i];
        const radians = (rotate * Math.PI) / 180;
        const extent = (size * (Math.abs(Math.cos(radians)) + Math.abs(Math.sin(radians)))) / 2;
        if (
          x - extent < -0.01 ||
          x + extent > CLUE_SIZE.width + 0.01 ||
          y - extent < -0.01 ||
          y + extent > CLUE_SIZE.height + 0.01
        )
          fail(`${qid} 排布超出小窗范围`);
        // Full turns have identical geometry; only canonicalize the duplicate key.
        const canonicalRotation = ((rotate % 360) + 360) % 360;
        return [emoji.replace(/\uFE0F/gu, ''), x, y, size, canonicalRotation, flipX, layer];
      })
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const clueKey = `${question.categoryId}:${JSON.stringify(glyphs)}`;
    if (clues.has(clueKey)) fail(`${qid} 与另一题题面完全相同`);
    clues.add(clueKey);
    return Object.freeze(question);
  });
  // A full snapshot must support every menu category/difficulty selection.
  if (requireCoverage)
    for (const category of categoryIds)
      for (const difficulty of difficultyIds) {
        if (!questions.some((q) => q.categoryId === category && q.difficulty === difficulty))
          fail(`${category}/${difficulty} 至少需要一题`);
      }
  const pack = Object.freeze({
    format: raw.format,
    schemaVersion: 1,
    id,
    title,
    version: raw.version,
    questions: Object.freeze(questions),
  });
  // Whitelisting adds explicit geometry defaults; check the normalized payload
  // too, so a successfully imported pack can always be exported and reimported.
  serializeQuestionPack(pack, { pretty: false });
  return pack;
}

export function serializeQuestionPack(pack, { pretty = true } = {}) {
  if (pretty) {
    const formatted = `${JSON.stringify(pack, null, 2)}\n`;
    if (encoder.encode(formatted).byteLength <= MAX_PACK_BYTES) return formatted;
  }
  const compact = JSON.stringify(pack);
  if (encoder.encode(compact).byteLength > MAX_PACK_BYTES) fail('规范化后的完整题库超过 16 MiB');
  return compact;
}

/** A saved in-progress clue can outlive the library version it came from. */
export function validatePinnedQuestion(question) {
  return validateQuestionPack(
    {
      format: 'word-guess-bank',
      schemaVersion: 1,
      id: 'pinned',
      title: '当前题目',
      version: '1.0.0',
      questions: [question],
    },
    { requireCoverage: false },
  ).questions[0];
}

export function summarizeQuestionPack(pack) {
  return {
    id: pack.id,
    title: pack.title,
    version: pack.version,
    total: pack.questions.length,
    categories: CATEGORIES.map((category) => ({
      ...category,
      total: pack.questions.filter((q) => q.categoryId === category.id).length,
      difficulties: Object.fromEntries(
        DIFFICULTIES.map((d) => [
          d.id,
          pack.questions.filter((q) => q.categoryId === category.id && q.difficulty === d.id)
            .length,
        ]),
      ),
    })),
  };
}
