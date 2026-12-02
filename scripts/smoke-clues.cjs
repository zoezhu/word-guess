'use strict';

// Run with Electron. All state is isolated from the player's running instance.
const { app, Menu } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const appRoot = process.env.WORD_GUESS_SMOKE_ROOT || path.join(__dirname, '..');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'word-guess-clues-'));
process.env.WORD_GUESS_USER_DATA = profile;
const report = [];
let finished = false;
const timeout = setTimeout(() => finish(new Error('Clue smoke timed out')), 45000);
function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  if (error) console.error(error);
  else console.log(JSON.stringify({ result: 'PASS', checks: report }));
  app.exit(error ? 1 : 0);
}
async function until(predicate, message) {
  for (let i = 0; i < 150; i++) {
    if (await predicate()) return;
    await delay(20);
  }
  throw new Error(message);
}

(async () => {
  const { QUESTIONS } = await import(
    pathToFileURL(path.join(appRoot, 'src', 'data', 'questions.js')).href
  );
  const seed = QUESTIONS.find((question) => question.answer === '大惊小怪') || QUESTIONS[0];
  fs.writeFileSync(
    path.join(profile, 'state.json'),
    JSON.stringify({
      version: 1,
      game: {
        questionId: seed.id,
        draft: '',
        hintLevel: 0,
        folded: false,
        preferences: {
          layout: 'line',
          selectedCategories: ['idioms'],
          selectedDifficulties: ['easy', 'normal', 'hard'],
        },
      },
    }),
  );
  app.once('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      const evaluate = (source) => win.webContents.executeJavaScript(source);
      try {
        await until(
          () => evaluate("Boolean(document.querySelector('.ep-strip').dataset.questionId)"),
          'Renderer did not initialize',
        );
        assert.equal(win.isAlwaysOnTop(), false);
        assert.equal(win.isVisibleOnAllWorkspaces(), false);
        const sourceUrl = pathToFileURL(path.join(appRoot, 'src')).href;
        await evaluate(`(async () => {
          const [{ QUESTIONS }, { renderClue }] = await Promise.all([
            import(${JSON.stringify(`${sourceUrl}/data/questions.js`)}), import(${JSON.stringify(`${sourceUrl}/clue.js`)})
          ]);
          globalThis.clueSmoke = { questions: QUESTIONS, renderClue };
        })()`);
        const menu = () =>
          Menu.getApplicationMenu()
            .items.find((item) => item.label === '设置')
            .submenu.items.find((item) => item.label === '布局').submenu;
        for (const [layout, label] of [
          ['line', '一行'],
          ['stacked', '两行'],
        ]) {
          menu()
            .items.find((item) => item.label === label)
            .click();
          await until(
            () =>
              evaluate(
                `document.querySelector('main').dataset.layout === ${JSON.stringify(layout)}`,
              ),
            'Layout did not apply',
          );
          await delay(60);
          const result = await evaluate(`(() => {
            const clue = document.querySelector('.ep-clue');
            const form = document.querySelector('.ep-strip');
            const failures = [];
            const context = document.createElement('canvas').getContext('2d');
            let checked = 0;
            for (const status of ['', 'revealed']) {
              form.dataset.status = status;
              for (const question of clueSmoke.questions) {
                clueSmoke.renderClue(clue, question);
                const scene = clue.firstElementChild.getBoundingClientRect();
                const area = clue.getBoundingClientRect();
                const glyphs = [...clue.querySelectorAll('.ep-glyph')];
                const fits = glyphs.every(glyph => {
                  const rect = glyph.getBoundingClientRect();
                  const style = getComputedStyle(glyph);
                  context.font = style.fontSize + ' ' + style.fontFamily;
                  return rect.left >= area.left - .1 && rect.right <= area.right + .1
                    && rect.top >= area.top - .1 && rect.bottom <= area.bottom + .1
                    && parseFloat(style.fontSize) >= 9.9
                    // Unsupported joined emoji fall back to multiple full-width glyphs.
                    && context.measureText(glyph.textContent).width <= context.measureText('😀').width * 1.6;
                });
                if (!fits || Math.abs(scene.height - 26) > .1 || scene.width < 107.9
                    || clue.textContent !== question.emoji.join('') || glyphs.length !== question.emoji.length) {
                  failures.push({ id: question.id, status, width: scene.width, height: scene.height, fits });
                }
                checked++;
              }
            }
            form.dataset.status = '';
            clueSmoke.renderClue(clue, clueSmoke.questions.find(q => q.id === ${JSON.stringify(seed.id)}));
            return { checked, failures: failures.slice(0, 12) };
          })()`);
          assert.deepEqual(result.failures, [], JSON.stringify(result));
          report.push({ layout, geometryChecks: result.checked });
          const screenshotDir = path.join(__dirname, '..', 'artifacts', 'bank-revision');
          fs.mkdirSync(screenshotDir, { recursive: true });
          fs.writeFileSync(
            path.join(screenshotDir, `native-${layout}.png`),
            (await win.webContents.capturePage()).toPNG(),
          );
        }
        await evaluate(
          "document.querySelector('.ep-hint').click(); document.querySelector('#ep-answer').click(); void 0",
        );
        const retry = await evaluate(
          "({ draft: document.querySelector('#ep-answer').value, hidden: document.querySelector('.ep-feedback').hidden })",
        );
        assert.deepEqual(retry, { draft: '', hidden: true });
        await evaluate("document.querySelector('.ep-hint').click(); void 0");
        const answer = await evaluate(
          "({ value: document.querySelector('#ep-answer').value, description: document.querySelector('#ep-answer').getAttribute('aria-description'), readonly: document.querySelector('#ep-answer').readOnly })",
        );
        assert.equal(answer.value, seed.answer);
        assert.equal(answer.readonly, true);
        assert.equal(answer.description, seed.explanation);
        await evaluate(
          "document.querySelector('#ep-answer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); void 0",
        );
        const next = await evaluate('window.wordGuessDesktop.loadState()');
        assert.notEqual(next.questionId, seed.id);
        assert.equal(next.hintLevel, 0);
        report.push(
          'hint click reset, reveal explanation, next question, ordinary window behavior',
        );
        finish();
      } catch (error) {
        finish(error);
      }
    });
  });
  require(path.join(appRoot, 'electron', 'main.cjs'));
})().catch(finish);
