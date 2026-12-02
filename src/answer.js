/** Titles and real aliases ignore punctuation, whitespace and character width. */
export function normalizeAnswer(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .replace(/[\p{White_Space}\p{Punctuation}]/gu, '')
    .toLowerCase();
}
