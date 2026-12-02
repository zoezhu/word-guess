'use strict';

// Test real pointer events and the native tooltip in a separate player profile.
const { app, BrowserWindow, Menu, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appRoot = process.env.WORD_GUESS_SMOKE_ROOT || path.join(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'word-guess-explanations-'));
process.env.WORD_GUESS_USER_DATA = profile;
const screenshots = path.join(
  __dirname,
  '..',
  'artifacts',
  'explanations',
  process.env.WORD_GUESS_EXPLANATION_SEED ? 'long' : '.',
);
const tooltipTitle = 'word-guess · 解题说明';
const checks = [];
const captures = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let finished = false;
const timeout = setTimeout(() => finish(new Error('Explanation smoke timed out')), 45000);

function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  console[error ? 'error' : 'log'](
    JSON.stringify({
      result: error ? 'FAIL' : 'PASS',
      profile,
      checks,
      captures,
      error: error?.stack,
    }),
  );
  app.exit(error ? 1 : 0);
}

async function until(predicate, message, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (await predicate()) return;
    await delay(20);
  } while (Date.now() < deadline);
  throw new Error(message);
}

function visibleTooltip() {
  return BrowserWindow.getAllWindows().find(
    (win) => !win.isDestroyed() && win.getTitle() === tooltipTitle && win.isVisible(),
  );
}

(async () => {
  const { QUESTIONS } = await import(
    pathToFileURL(path.join(appRoot, 'src/data/questions.js')).href
  );
  const seedId = process.env.WORD_GUESS_EXPLANATION_SEED || 'brand-031';
  const seed = QUESTIONS.find((question) => question.id === seedId);
  assert.ok(seed, `The explanation fixture ${seedId} must exist`);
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
          selectedCategories: ['brands'],
          selectedDifficulties: ['easy', 'normal', 'hard'],
        },
      },
    }),
  );

  app.once('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      const evaluate = (source) => win.webContents.executeJavaScript(source);
      const state = () => evaluate('wordGuessDesktop.loadState()');
      const questionId = () => evaluate("document.querySelector('.ep-strip').dataset.questionId");
      const click = async (selector) => {
        if (selector === '.ep-hint') {
          await evaluate(`(async () => {
            document.querySelector('#ep-answer').blur();
            await new Promise(requestAnimationFrame);
          })()`);
          await until(
            () =>
              evaluate(
                `!explanationSmokeIme.composing && performance.now() - explanationSmokeIme.endedAt >= 100`,
              ),
            'Input method did not finish composing',
          );
        }
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); void 0`);
      };
      const leaveInput = async () => {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
        await until(
          () => evaluate("!document.querySelector('#ep-answer').matches(':hover')"),
          'The pointer did not leave the answer input',
        );
        await until(() => !visibleTooltip(), 'The tooltip remained visible after mouse leave');
      };
      const enterInput = async () => {
        const point = await evaluate(`(() => {
          const rect = document.querySelector('#ep-answer').getBoundingClientRect();
          return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
        })()`);
        win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
        await until(
          () => evaluate("document.querySelector('#ep-answer').matches(':hover')"),
          'The pointer did not enter the answer input',
        );
      };
      const menuCommand = (label) => {
        const item = Menu.getApplicationMenu()
          .items.find((entry) => entry.label === 'word-guess')
          .submenu.items.find((entry) => entry.label === label);
        assert.ok(item, label);
        item.click();
      };
      const selectLayout = async (layout) => {
        await leaveInput();
        const settings = Menu.getApplicationMenu().items.find(
          (item) => item.label === '设置',
        ).submenu;
        settings.items
          .find((item) => item.label === '布局')
          .submenu.items.find((item) => item.label === (layout === 'line' ? '一行' : '两行'))
          .click();
        await until(
          () =>
            evaluate(`document.querySelector('main').dataset.layout === ${JSON.stringify(layout)}`),
          'Layout did not change',
        );
        await assertCompact(layout);
      };
      const assertCompact = async (layout) => {
        const expected =
          layout === 'line' ? { width: 376, height: 56 } : { width: 228, height: 98 };
        await until(() => {
          const bounds = win.getBounds();
          return bounds.width === expected.width && bounds.height === expected.height;
        }, 'Showing explanations must not enlarge the game window');
      };
      const hoverExplanation = async (layout) => {
        app.focus({ steal: true });
        win.focus();
        win.webContents.focus();
        await until(() => win.isFocused(), 'The game did not gain keyboard focus');
        await evaluate("document.querySelector('#ep-answer').focus(); void 0");
        await enterInput();
        await until(
          () => Boolean(visibleTooltip()),
          'Hover did not reveal the explanation within 800 ms',
          800,
        );
        const tip = visibleTooltip();
        const text = await tip.webContents.executeJavaScript(`({
          answer: document.querySelector('.explanation-answer')?.textContent,
          explanation: document.querySelector('.explanation-text')?.textContent,
          measuredHeight: Math.ceil(document.querySelector('.explanation-card').getBoundingClientRect().height + 8),
          textHeight: document.querySelector('.explanation-text').clientHeight,
          textScrollHeight: document.querySelector('.explanation-text').scrollHeight,
        })`);
        assert.equal(text.answer, seed.answer);
        assert.equal(text.explanation, seed.explanation);
        assert.equal(tip.getParentWindow(), win);
        assert.equal(tip.isFocused(), false, 'The tooltip must not take focus');
        assert.equal(win.isFocused(), true, 'The game keeps keyboard focus');
        assert.equal(
          await evaluate("document.activeElement === document.querySelector('#ep-answer')"),
          true,
        );
        assert.equal(tip.isAlwaysOnTop(), false);
        assert.equal(tip.isVisibleOnAllWorkspaces(), false);
        const bounds = tip.getBounds();
        assert.equal(
          bounds.height,
          Math.min(160, text.measuredHeight),
          'Native height follows the current wrapped text',
        );
        assert.ok(
          text.textScrollHeight <= text.textHeight + 1,
          'Built-in explanations remain readable in full',
        );
        const workArea = screen.getPrimaryDisplay().workArea;
        assert.ok(bounds.x >= workArea.x && bounds.y >= workArea.y);
        assert.ok(bounds.x + bounds.width <= workArea.x + workArea.width);
        assert.ok(bounds.y + bounds.height <= workArea.y + workArea.height);
        await assertCompact(layout);
        return tip;
      };

      try {
        await evaluate(`(() => {
          globalThis.explanationSmokeIme = { composing: false, endedAt: -Infinity };
          const input = document.querySelector('#ep-answer');
          input.addEventListener('compositionstart', () => { explanationSmokeIme.composing = true; });
          input.addEventListener('compositionend', () => {
            explanationSmokeIme.composing = false;
            explanationSmokeIme.endedAt = performance.now();
          });
        })()`);
        await until(
          async () => win.isVisible() && (await questionId()) === seed.id,
          'Renderer did not initialize',
        );
        win.show();
        app.focus({ steal: true });
        win.focus();
        win.webContents.focus();
        await until(() => win.isFocused(), 'The game did not become active');
        assert.equal(win.isAlwaysOnTop(), false);
        assert.equal(win.isVisibleOnAllWorkspaces(), false);
        await assertCompact('line');
        await enterInput();
        await delay(250);
        assert.equal(visibleTooltip(), undefined);
        await leaveInput();
        await click('.ep-hint');
        assert.equal((await state()).hintLevel, 1);
        await enterInput();
        await delay(250);
        assert.equal(visibleTooltip(), undefined);
        await leaveInput();
        checks.push('guessing and first-letter hints never disclose explanations on hover');

        await click('.ep-hint');
        await until(async () => (await state()).hintLevel === 2, 'Answer was not revealed');
        await delay(250);
        assert.equal(visibleTooltip(), undefined);
        await assertCompact('line');
        checks.push('revealing an answer leaves explanations hidden and the game compact');

        fs.mkdirSync(screenshots, { recursive: true });
        for (const layout of ['line', 'stacked']) {
          await selectLayout(layout);
          const tip = await hoverExplanation(layout);
          const mainScreenshot = path.join(screenshots, `native-${layout}.png`);
          const tooltipScreenshot = path.join(screenshots, `tooltip-${layout}.png`);
          fs.writeFileSync(mainScreenshot, (await win.webContents.capturePage()).toPNG());
          fs.writeFileSync(tooltipScreenshot, (await tip.webContents.capturePage()).toPNG());
          captures.push({
            layout,
            mainScreenshot,
            tooltipScreenshot,
            mainBounds: win.getBounds(),
            tooltipBounds: tip.getBounds(),
          });
          await leaveInput();
          await enterInput();
          await delay(50);
          await leaveInput();
          await delay(250);
          assert.equal(
            visibleTooltip(),
            undefined,
            'A short hover must not leave a delayed tooltip',
          );
        }
        checks.push(
          'both layouts show full explanations on real hover without resizing or stealing focus',
        );
        checks.push('mouse leave hides the tooltip, including leaving before the 150 ms delay');

        await hoverExplanation('stacked');
        menuCommand('收起小窗');
        await until(
          () => !visibleTooltip() && win.getBounds().height === 36,
          'Folding did not dismiss the tooltip',
        );
        menuCommand('展开猜词');
        await assertCompact('stacked');
        await leaveInput();
        assert.equal((await state()).hintLevel, 2);
        assert.equal(await questionId(), seed.id);
        checks.push('folding dismisses the tooltip while retaining the revealed answer');

        await hoverExplanation('stacked');
        await until(
          () =>
            JSON.parse(fs.readFileSync(path.join(profile, 'state.json'), 'utf8')).game.hintLevel ===
            2,
          'Revealed state was not saved',
        );
        const loaded = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
        win.webContents.reload();
        await until(() => !visibleTooltip(), 'Reload did not dismiss the tooltip');
        await loaded;
        await until(
          async () => (await questionId()) === seed.id && (await state()).hintLevel === 2,
          'Revealed state did not restore',
        );
        await leaveInput();
        await hoverExplanation('stacked');
        checks.push(
          'renderer restart restores the revealed question and hovering shows its explanation again',
        );

        await click('.ep-next');
        await until(
          async () => !visibleTooltip() && (await questionId()) !== seed.id,
          'Next did not dismiss the old explanation',
        );
        assert.equal((await state()).hintLevel, 0);
        await leaveInput();
        await enterInput();
        await delay(250);
        assert.equal(visibleTooltip(), undefined);
        await assertCompact('stacked');
        await selectLayout('line');
        await assertCompact('line');
        checks.push('advancing clears the old tooltip and does not disclose the next answer');
        finish();
      } catch (error) {
        finish(error);
      }
    });
  });
  require(path.join(appRoot, 'electron/main.cjs'));
})().catch(finish);
