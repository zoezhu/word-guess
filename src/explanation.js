const card = document.querySelector('.explanation-card');
const answer = document.querySelector('.explanation-answer');
const explanation = document.querySelector('.explanation-text');
let current;
let lastMeasurement;

function measure() {
  // A native resize and IPC message can reach the page in either order. Wait
  // for the requested width before measuring wrapped text or showing the tip.
  if (!current || window.innerWidth !== current.width) return;
  const height = Math.min(160, Math.ceil(card.getBoundingClientRect().height + 8));
  const measurement = `${current.token}:${height}`;
  if (measurement === lastMeasurement) return;
  lastMeasurement = measurement;
  window.wordGuessExplanation.measured(current.token, height);
}

new ResizeObserver(measure).observe(card);
window.addEventListener('resize', measure);

window.wordGuessExplanation.onContent((content) => {
  current = content;
  answer.textContent = content.answer;
  explanation.textContent = content.explanation;
  measure();
});
