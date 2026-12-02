'use strict';

// Exercise the real menus, main process, preload and renderer with native file
// dialogs stubbed. Only an isolated temporary profile is ever modified.
const { app, Menu, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const appRoot = process.env.WORD_GUESS_SMOKE_ROOT || path.join(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'word-guess-library-smoke-'));
process.env.WORD_GUESS_USER_DATA = profile;
const messages = [];
const checks = [];
let selectedFile;
let cancelImport = false;
const exportPath = path.join(profile, 'export.json');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedFile] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportPath });
dialog.showMessageBox = async (options) => {
  messages.push(options);
  return { response: cancelImport && options.title === '导入题库' ? 1 : 0 };
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let finished = false;
const timeout = setTimeout(() => finish(new Error('Library smoke timed out')), 45000);
function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  console[error ? 'error' : 'log'](
    JSON.stringify({ result: error ? 'FAIL' : 'PASS', profile, checks, error: error?.stack }),
  );
  app.exit(error ? 1 : 0);
}
async function until(predicate, message) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await delay(15);
  }
  throw new Error(message);
}

(async () => {
  const { BUILTIN_BANK } = await import(
    pathToFileURL(path.join(appRoot, 'src/data/questions.js')).href
  );
  const seed = BUILTIN_BANK.questions[0];
  const extra = {
    id: 'smoke-imported-new',
    categoryId: 'idioms',
    categoryLabel: '成语',
    difficulty: 'easy',
    emoji: ['🪷', '🛸', '🎐', '🧲'],
    answer: '测试新题',
    clueText: '用于验证新题优先的测试图案',
    explanation: '仅供集成测试，不发布到正式题库。',
    mechanism: 'literal',
  };
  const candidate = {
    ...structuredClone(BUILTIN_BANK),
    version: '2099.1.1',
    questions: [...BUILTIN_BANK.questions.filter((q) => q.id !== seed.id), extra],
  };
  const validPath = path.join(profile, 'candidate.json');
  const invalidPath = path.join(profile, 'invalid.json');
  fs.writeFileSync(validPath, JSON.stringify(candidate));
  fs.writeFileSync(invalidPath, '{ broken JSON');
  fs.writeFileSync(
    path.join(profile, 'state.json'),
    JSON.stringify({
      version: 1,
      game: {
        questionId: seed.id,
        draft: '保留我的草稿',
        hintLevel: 1,
        folded: false,
        seenIds: BUILTIN_BANK.questions.map((q) => q.id),
      },
    }),
  );

  app.once('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      const evaluate = (source) => win.webContents.executeJavaScript(source);
      const state = () => evaluate('wordGuessDesktop.loadState()');
      const bank = () =>
        evaluate(
          'wordGuessDesktop.loadQuestionBank().then(pack => ({version:pack.version, total:pack.questions.length}))',
        );
      const questionId = () => evaluate("document.querySelector('.ep-strip').dataset.questionId");
      const clickMenu = (label) => {
        const settings = Menu.getApplicationMenu().items.find(
          (item) => item.label === '设置',
        ).submenu;
        const library = settings.items.find((item) => item.label === '题库管理').submenu;
        const item = library.items.find((item) => item.label === label);
        assert.ok(item?.enabled, label);
        item.click();
      };
      async function reload() {
        const loaded = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
        win.webContents.reload();
        await loaded;
        await until(
          async () => Boolean(await questionId()),
          'Renderer did not recover after reload',
        );
      }
      try {
        await until(
          async () => win.isVisible() && (await questionId()) === seed.id,
          'Renderer did not initialize',
        );
        assert.equal((await state()).draft, '保留我的草稿');
        clickMenu('题库信息…');
        await until(
          () => messages.some((message) => message.title === '题库信息'),
          'Information menu did not open',
        );
        assert.ok(messages.at(-1).detail.includes(`${BUILTIN_BANK.questions.length} 题`));
        checks.push('native library information displays version, totals and difficulty breakdown');

        selectedFile = invalidPath;
        clickMenu('导入题库包…');
        await until(
          () => messages.some((message) => message.title === '题库操作未完成'),
          'Invalid file was not rejected',
        );
        assert.equal((await bank()).version, BUILTIN_BANK.version);
        assert.equal(await questionId(), seed.id);
        checks.push('invalid import keeps active library and progress');

        selectedFile = validPath;
        cancelImport = true;
        clickMenu('导入题库包…');
        await until(
          () => messages.some((message) => message.title === '导入题库'),
          'Import preview did not appear',
        );
        await delay(30);
        assert.equal((await bank()).version, BUILTIN_BANK.version);
        checks.push('canceling the concrete import preview leaves the old bank active');

        cancelImport = false;
        clickMenu('导入题库包…');
        await until(
          async () => (await bank()).version === candidate.version,
          'Validated import did not activate',
        );
        await until(
          async () => Boolean((await state()).pinnedQuestion),
          'The current clue was not pinned',
        );
        assert.equal(await questionId(), seed.id);
        assert.equal((await state()).draft, '保留我的草稿');
        await reload();
        assert.equal(await questionId(), seed.id);
        assert.equal((await state()).draft, '保留我的草稿');
        assert.equal((await state()).hintLevel, 1);
        checks.push('removed current clue, draft and hint survive import and renderer restart');

        await evaluate("document.querySelector('.ep-next').click(); void 0");
        await until(
          async () => (await questionId()) === extra.id,
          'The only never-seen imported question was not chosen',
        );
        assert.equal((await state()).pinnedQuestion.id, extra.id);
        assert.ok((await state()).seenIds.includes(seed.id));
        await until(
          () => fs.existsSync(path.join(profile, 'history.json')),
          'Separate history was not saved',
        );
        assert.equal(
          JSON.parse(fs.readFileSync(path.join(profile, 'state.json'), 'utf8')).historyVersion,
          1,
        );
        checks.push('new imported question takes priority and history migrates to its own file');

        clickMenu('导出当前题库…');
        await until(() => fs.existsSync(exportPath), 'Export did not create a file');
        const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
        assert.equal(exported.version, candidate.version);
        assert.equal(exported.questions.length, candidate.questions.length);
        assert.equal(exported.identities, undefined);
        checks.push('native export produces a standalone data-only full pack');

        await delay(20);
        const errorCount = messages.filter((message) => message.title === '题库操作未完成').length;
        clickMenu('导入题库包…');
        await until(
          () =>
            messages.filter((message) => message.title === '题库操作未完成').length > errorCount,
          'Equal version was not rejected',
        );
        assert.equal((await bank()).version, candidate.version);

        clickMenu('恢复内置题库…');
        await until(
          async () => (await bank()).version === BUILTIN_BANK.version,
          'Builtin fallback did not activate',
        );
        await reload();
        assert.equal(await questionId(), extra.id);
        await evaluate("document.querySelector('.ep-next').click(); void 0");
        await until(
          async () => (await questionId()) !== extra.id,
          'Next question still came from the removed imported bank',
        );
        assert.ok((await state()).seenIds.includes(extra.id));
        checks.push(
          'version rollback is rejected; explicit builtin restore retains progress and pinned clue',
        );
        finish();
      } catch (error) {
        finish(error);
      }
    });
  });
  require(path.join(appRoot, 'electron/main.cjs'));
})().catch(finish);
