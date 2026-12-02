import idioms from './banks/idioms.js';
import songs from './banks/songs.js';
import places from './banks/places.js';
import people from './banks/people.js';
import screen from './banks/screen.js';
import food from './banks/food.js';
import nature from './banks/nature.js';
import brands from './banks/brands.js';
import daily from './banks/daily.js';

export { CATEGORIES, DIFFICULTIES } from './catalog.js';

/** Original offline clues; difficulty ratings are editorial and relative. */
export const QUESTIONS = Object.freeze(
  [
    ...idioms,
    ...songs,
    ...places,
    ...people,
    ...screen,
    ...food,
    ...nature,
    ...brands,
    ...daily,
  ].map((question) =>
    Object.freeze({
      ...question,
      emoji: Object.freeze(question.emoji),
      ...(question.arrangement
        ? {
            arrangement: Object.freeze(
              question.arrangement.map((position) => Object.freeze({ ...position })),
            ),
          }
        : {}),
      ...(question.aliases ? { aliases: Object.freeze(question.aliases) } : {}),
    }),
  ),
);

export const BUILTIN_BANK = Object.freeze({
  format: 'word-guess-bank',
  schemaVersion: 1,
  id: 'word-guess-official',
  title: 'word-guess 题库',
  version: '2026.12.3',
  questions: QUESTIONS,
});
