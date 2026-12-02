/** Every composition fits even when the revealed answer widens the input. */
export const CLUE_SIZE = Object.freeze({ width: 108, height: 26 });

export function getClueLayout(question) {
  if (question.arrangement) return question.arrangement;
  const size = 21;
  const step = 26;
  const start = (CLUE_SIZE.width - (question.emoji.length - 1) * step) / 2;
  return question.emoji.map((_, index) => ({ x: start + index * step, y: 13, size }));
}

/** Geometry is separate from glyphs: no words, numbers, or CSS-generated clues. */
export function renderClue(element, question) {
  const scene = document.createElement('div');
  scene.className = 'ep-composition';
  scene.setAttribute('aria-hidden', 'true');
  const layout = getClueLayout(question);
  question.emoji.forEach((emoji, index) => {
    const position = layout[index];
    const glyph = document.createElement('span');
    glyph.className = 'ep-glyph';
    glyph.textContent = emoji;
    glyph.style.setProperty('--clue-x', position.x);
    glyph.style.setProperty('--clue-y', position.y);
    glyph.style.setProperty('--clue-size', position.size);
    glyph.style.setProperty('--clue-rotation', `${position.rotate || 0}deg`);
    glyph.style.setProperty('--clue-flip', position.flipX ? '-1' : '1');
    glyph.style.zIndex = String(position.layer || 0);
    scene.append(glyph);
  });
  element.replaceChildren(scene);
  element.setAttribute('aria-label', question.clueText);
}
