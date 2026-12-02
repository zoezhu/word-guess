import { DIFFICULTIES, BUILTIN_BANK } from './data/questions.js';
import { createGame, isCorrectAnswer, sanitizePreferences, MAX_HISTORY_IDS } from './game.js';
import { validateQuestionPack } from './question-bank.js';
import { readSession, writeSession } from './storage.js';
import { renderClue } from './clue.js';
import { createExplanationTooltip } from './explanation-tooltip.js';

const root = document.getElementById('emoji-pocket-preview');
const form = root.querySelector('.ep-strip');
const position = root.querySelector('.ep-position');
const input = root.querySelector('#ep-answer');
const clue = root.querySelector('.ep-clue');
const feedback = root.querySelector('.ep-feedback');
const restoreButton = root.querySelector('.ep-restore');
const live = root.querySelector('#ep-live');
const saveError = root.querySelector('.ep-save-error');
const hintButton = root.querySelector('.ep-hint');
const submitButton = root.querySelector('.ep-submit');
const desktop = window.wordGuessDesktop;
document.body.dataset.runtime = desktop ? 'desktop' : 'browser';

let session;
let game = createGame(BUILTIN_BANK.questions);
let bankToken = `${BUILTIN_BANK.id}@${BUILTIN_BANK.version}`;
let bankRevision = -1;
let pendingBank;
let activeQuestion;
let pendingPreferences;
let pendingCommand;
let initialized = false;
let windowQueue = Promise.resolve();
let requestedWindowState;
let saveRevision = 0;
let explanationTooltip;
desktop?.onQuestionBankChanged?.((pack, revision) => {
  try {
    if (
      !Number.isSafeInteger(revision) ||
      revision <= bankRevision ||
      (pendingBank && revision <= pendingBank.revision)
    )
      return;
    pendingBank = { pack: validateQuestionPack(pack), revision };
    if (!session || !activeQuestion) return;
    session.pinnedQuestion = activeQuestion;
    game = createGame(pendingBank.pack.questions);
    bankToken = `${pendingBank.pack.id}@${pendingBank.pack.version}`;
    bankRevision = revision;
    live.textContent = `题库已更新，共 ${game.questions.length} 题，从下一题开始使用。`;
    persist();
  } catch (error) {
    console.error('Could not update the question bank:', error);
  }
});
// Listen before loading to catch menu changes made during initialisation.
desktop?.onCommand((command) => {
  if (!initialized) {
    pendingCommand = command;
    return;
  }
  runCommand(command);
});
desktop?.onPreferencesChanged((preferences) => {
  pendingPreferences = sanitizePreferences(preferences);
  if (!session) return;
  session.preferences = pendingPreferences;
  syncWindow();
  live.textContent = '设置已更新，题库和难度选择从下一题生效。';
});
try {
  const bootstrap = desktop?.loadGame
    ? await desktop.loadGame()
    : {
        state: await readSession(),
        pack: await desktop?.loadQuestionBank?.(),
        revision: 0,
      };
  const initialBank = bootstrap.pack ? validateQuestionPack(bootstrap.pack) : BUILTIN_BANK;
  game = createGame(initialBank.questions);
  bankToken = `${initialBank.id}@${initialBank.version}`;
  bankRevision = bootstrap.revision;
  session = game.sanitizeSession(bootstrap.state);
  // A newer import can arrive while the atomic bootstrap reply is in flight.
  // Restore the old question first, then pin it before installing newer indexes.
  if (pendingBank && pendingBank.revision > bankRevision) {
    session.pinnedQuestion = session.pinnedQuestion || game.getQuestionById(session.questionId);
    game = createGame(pendingBank.pack.questions);
    bankToken = `${pendingBank.pack.id}@${pendingBank.pack.version}`;
    bankRevision = pendingBank.revision;
  }
} catch (error) {
  console.error('Could not restore the previous session:', error);
  session = game.sanitizeSession(null);
  saveError.hidden = false;
}
if (pendingPreferences) session.preferences = pendingPreferences;
let feedbackKind = '';
let resetOnAnswerClick = false;
let composing = false;
let compositionEndedAt = -Infinity;
let feedbackTimer;
const difficultyLabels = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty.label]),
);
activeQuestion = session.pinnedQuestion || game.getQuestionById(session.questionId);
const currentQuestion = () => activeQuestion;

function rememberQuestion() {
  session.seenIds = [...new Set([...session.seenIds, session.questionId])].slice(-MAX_HISTORY_IDS);
  session.roundSeenIds = [...new Set([...session.roundSeenIds, session.questionId])].slice(
    -MAX_HISTORY_IDS,
  );
}
rememberQuestion();

function persist() {
  // Revealed answers are display-only; retain the player's last guess separately.
  if (session.hintLevel !== 2) session.draft = input.value;
  const snapshot = JSON.parse(JSON.stringify(session));
  snapshot.bankToken = bankToken;
  // Keep the visible clue playable even if a later app/library release retires
  // it. Advancing replaces this one snapshot with the new current clue.
  snapshot.pinnedQuestion = activeQuestion;
  const revision = ++saveRevision;
  // Main-process writes are already coalesced. Send the newest draft immediately
  // so rapid typing cannot queue stale snapshots behind disk writes.
  writeSession(snapshot)
    .then(() => {
      if (revision === saveRevision) saveError.hidden = true;
    })
    .catch((error) => {
      console.error('Could not save word-guess:', error);
      if (revision === saveRevision) saveError.hidden = false;
    });
}

function syncWindow() {
  explanationTooltip?.hide();
  const stacked = session.preferences.layout === 'stacked';
  root.dataset.layout = session.preferences.layout;
  root.dataset.folded = String(session.folded);
  const stripWidth = stacked ? 212 : 360;
  const stripHeight = stacked ? 82 : 40;
  form.style.width = `${stripWidth}px`;
  form.style.height = `${stripHeight}px`;
  position.style.width = `${session.folded ? 34 : stripWidth}px`;
  if (desktop) {
    const state = { layout: session.preferences.layout, folded: session.folded };
    if (
      requestedWindowState?.layout === state.layout &&
      requestedWindowState.folded === state.folded
    )
      return;
    requestedWindowState = state;
    windowQueue = windowQueue
      .then(() => desktop.setWindowState(state))
      .catch((error) => {
        // A failed request must be retryable on the next sync.
        if (requestedWindowState === state) requestedWindowState = undefined;
        console.error('Window update failed:', error);
      });
  }
}

function showFeedback(text = '', kind = '') {
  feedbackKind = kind;
  form.dataset.status = kind;
  feedback.textContent = text;
  feedback.hidden = !text;
  live.textContent = text;
}

function syncHintControls() {
  hintButton.textContent = session.hintLevel === 0 ? '?' : '答';
  hintButton.disabled = session.hintLevel === 2;
  hintButton.title =
    session.hintLevel === 0
      ? '提示首字 · 再点查看答案'
      : session.hintLevel === 1
        ? '查看完整答案'
        : '答案已揭晓 · Enter 换题';
  hintButton.setAttribute(
    'aria-label',
    session.hintLevel === 0 ? '提示首字' : session.hintLevel === 1 ? '查看完整答案' : '答案已揭晓',
  );
  submitButton.hidden = session.hintLevel === 2;
}

function showFirstHint() {
  resetOnAnswerClick = true;
  const letters = Array.from(currentQuestion().answer);
  showFeedback(
    `${letters[0]} ${'· '.repeat(Math.min(4, letters.length - 1)).trim()}${letters.length > 5 ? '…' : ''}`,
    'hint',
  );
  live.textContent = `提示，第一个字是${letters[0]}。再次点击提示按钮可查看完整答案。`;
}

function showRevealedAnswer() {
  clearTimeout(feedbackTimer);
  resetOnAnswerClick = false;
  const answer = currentQuestion().answer;
  input.value = answer;
  input.readOnly = true;
  input.removeAttribute('aria-invalid');
  input.setAttribute('aria-label', `答案：${answer}。按 Enter 换题。`);
  input.removeAttribute('title');
  input.setAttribute('aria-description', currentQuestion().explanation);
  showFeedback('', 'revealed');
  live.textContent = `答案是${answer}。${currentQuestion().explanation} 按 Enter 或点击换一题继续。`;
}

function renderQuestion() {
  explanationTooltip?.hide();
  clearTimeout(feedbackTimer);
  resetOnAnswerClick = false;
  const question = currentQuestion();
  renderClue(clue, question);
  clue.title = `${question.categoryLabel} · ${difficultyLabels.get(question.difficulty)}`;
  form.dataset.category = question.categoryId;
  form.dataset.questionId = question.id;
  form.dataset.difficulty = question.difficulty;
  input.placeholder = `${question.categoryLabel} · ${Array.from(question.answer).length} 字`;
  input.setAttribute(
    'aria-label',
    `猜${question.categoryLabel}，${difficultyLabels.get(question.difficulty)}，${Array.from(question.answer).length}个字`,
  );
  input.value = session.draft;
  input.readOnly = false;
  input.removeAttribute('title');
  input.removeAttribute('aria-description');
  input.removeAttribute('aria-invalid');
  showFeedback();
  if (session.hintLevel === 1) showFirstHint();
  else if (session.hintLevel === 2) showRevealedAnswer();
  syncHintControls();
}

function nextQuestion() {
  session = game.advanceSession(session);
  const question = game.getQuestionById(session.questionId);
  activeQuestion = question;
  renderQuestion();
  live.textContent = `新题，猜${question.categoryLabel}，${difficultyLabels.get(question.difficulty)}，${Array.from(question.answer).length}个字。`;
  persist();
}

function isImeActive(event) {
  return (
    composing ||
    event?.isComposing ||
    event?.keyCode === 229 ||
    performance.now() - compositionEndedAt < 100
  );
}

function submitAnswer() {
  if (isImeActive()) return;
  if (session.hintLevel === 2 || feedbackKind === 'correct') {
    nextQuestion();
    return;
  }
  if (!input.value.trim()) {
    input.focus();
    return;
  }
  clearTimeout(feedbackTimer);
  if (isCorrectAnswer(currentQuestion(), input.value)) {
    showFeedback('✓ 答对了', 'correct');
    input.readOnly = true;
    input.removeAttribute('aria-invalid');
    persist();
    feedbackTimer = setTimeout(() => {
      if (!session.folded) nextQuestion();
    }, 1150);
  } else {
    resetOnAnswerClick = true;
    showFeedback('再想想', 'wrong');
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    input.select();
    feedbackTimer = setTimeout(() => {
      if (feedbackKind === 'wrong') showFeedback();
    }, 900);
  }
}

function fold() {
  clearTimeout(feedbackTimer);
  session.folded = true;
  form.hidden = true;
  restoreButton.hidden = false;
  input.blur();
  syncWindow();
  live.textContent = '已收起，点击小点可继续。';
  persist();
}

function restore(focus = true) {
  session.folded = false;
  form.hidden = false;
  restoreButton.hidden = true;
  if (feedbackKind === 'correct') nextQuestion();
  syncWindow();
  if (focus) input.focus({ preventScroll: true });
  live.textContent =
    session.hintLevel === 2 ? `答案是${currentQuestion().answer}。按 Enter 换题。` : '已展开猜词。';
  persist();
}

function runCommand(command) {
  if (command === 'fold') fold();
  else if (command === 'restore') restore();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  submitAnswer();
});
submitButton.addEventListener('click', submitAnswer);
input.addEventListener('compositionstart', () => {
  composing = true;
});
input.addEventListener('compositionend', () => {
  composing = false;
  compositionEndedAt = performance.now();
  persist();
});
input.addEventListener('click', () => {
  if (!resetOnAnswerClick || input.readOnly || isImeActive()) return;
  resetOnAnswerClick = false;
  clearTimeout(feedbackTimer);
  input.value = '';
  input.removeAttribute('aria-invalid');
  showFeedback();
  input.focus({ preventScroll: true });
  input.setSelectionRange(0, 0);
  persist();
});
input.addEventListener('input', () => {
  if (session.hintLevel === 2) return;
  resetOnAnswerClick = false;
  if (feedbackKind !== 'correct') {
    clearTimeout(feedbackTimer);
    showFeedback();
    input.removeAttribute('aria-invalid');
  }
  if (!composing) persist();
});
document.addEventListener('keydown', (event) => {
  if (isImeActive(event)) return;
  if (event.key === 'Escape' && !session.folded) {
    event.preventDefault();
    fold();
  }
  if (event.key === 'Enter' && event.target === input) {
    event.preventDefault();
    submitAnswer();
  }
});
root.querySelector('.ep-next').addEventListener('click', () => {
  nextQuestion();
  input.focus({ preventScroll: true });
});
hintButton.addEventListener('click', () => {
  if (feedbackKind === 'correct' || session.hintLevel === 2 || isImeActive()) return;
  clearTimeout(feedbackTimer);
  session.draft = input.value;
  session.hintLevel += 1;
  if (session.hintLevel === 1) showFirstHint();
  else showRevealedAnswer();
  syncHintControls();
  input.focus();
  if (session.hintLevel === 2) input.setSelectionRange(0, 0);
  persist();
});
root.querySelector('.ep-fold').addEventListener('click', fold);
restoreButton.addEventListener('click', () => restore());
window.addEventListener('resize', () => {
  // The native size is controlled by state, not by browser resize events.
  if (!desktop) syncWindow();
});
explanationTooltip = createExplanationTooltip({
  input,
  desktop,
  getContent: () => (session.hintLevel === 2 && !session.folded ? currentQuestion() : null),
});
renderQuestion();
form.hidden = session.folded;
restoreButton.hidden = !session.folded;
initialized = true;
if (pendingCommand) {
  runCommand(pendingCommand);
  pendingCommand = undefined;
} else {
  syncWindow();
  persist();
}
