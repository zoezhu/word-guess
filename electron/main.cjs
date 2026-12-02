'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  screen,
  dialog,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  validateWindowState,
  validAnchor,
  defaultAnchor,
  boundsForState,
  anchorFromBounds,
  clampBounds,
} = require('./window-geometry.cjs');
const { createPreferenceState } = require('./preference-state.cjs');
const { createMenuTemplates } = require('./native-menu.cjs');
const { createSaveScheduler } = require('./save-scheduler.cjs');
const { createGameStorage, MAX_HISTORY_BYTES } = require('./game-storage.cjs');
const { createQuestionLibrary } = require('./question-library.cjs');
const { createExplanationTooltip } = require('./explanation-tooltip.cjs');

app.setName('word-guess');
if (process.env.WORD_GUESS_USER_DATA && path.isAbsolute(process.env.WORD_GUESS_USER_DATA)) {
  app.setPath('userData', process.env.WORD_GUESS_USER_DATA);
}

const INDEX_FILE = path.join(__dirname, '..', 'index.html');
const INDEX_URL = pathToFileURL(INDEX_FILE).href;
const MAX_SESSION_BYTES = MAX_HISTORY_BYTES + 32 * 1024;
const SAVE_DELAY_MS = 180;
const MAX_SAVE_WAIT_MS = 1000;
let mainWindow = null;
let tray = null;
let quitting = false;
let rendererLoaded = false;
let queuedCommand = null;
let initialWindowStateReceived = false;
let rendererState = null;
let preferenceState;
let categories;
let difficulties;
let anchor = null;
let lastAppliedBounds = null;
let windowState = { layout: 'line', folded: false };
let gameStorage;
let questionLibrary;
let summarizeQuestionPack;
let serializeQuestionPack;
let maxPackBytes;
let libraryBusy = false;
let libraryRevision = 0;
let fallbackShowTimer;
let explanationTooltip;

function serializeState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('State must be an object');
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new TypeError('State must be serializable');
  }
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_SESSION_BYTES) {
    throw new RangeError('State exceeds the session size limit');
  }
  const clone = JSON.parse(serialized);
  if (!clone || typeof clone !== 'object' || Array.isArray(clone))
    throw new TypeError('State must be a JSON object');
  return clone;
}

function readSavedState() {
  try {
    const saved = gameStorage.read();
    if (saved.game && typeof saved.game === 'object' && !Array.isArray(saved.game))
      rendererState = serializeState(saved.game);
    if (validAnchor(saved.anchor)) anchor = { right: saved.anchor.right, top: saved.anchor.top };
  } catch (error) {
    if (error.code !== 'ENOENT')
      console.warn('[word-guess] Saved state could not be read; using defaults.');
  }
}

// The files are tiny. Keep the write and atomic rename synchronous so an exit
// flush finishes before Electron closes the main process.
function writeState() {
  if (!gameStorage) return;
  try {
    gameStorage.write({
      game: preferenceState ? preferenceState.getState() : rendererState,
      anchor,
    });
  } catch (error) {
    console.error('[word-guess] Unable to save local state:', error.code || error.message);
    throw new Error('Unable to save game state');
  }
}

const { schedule: queueSave, flush: flushState } = createSaveScheduler({
  write: writeState,
  delayMs: SAVE_DELAY_MS,
  maxWaitMs: MAX_SAVE_WAIT_MS,
});

function sameBounds(left, right) {
  return left && right && ['x', 'y', 'width', 'height'].every((key) => left[key] === right[key]);
}

function currentWorkArea() {
  return screen.getPrimaryDisplay().workArea;
}

function applyWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const workArea = currentWorkArea();
  if (!validAnchor(anchor)) anchor = defaultAnchor(workArea);
  const bounds = boundsForState(windowState, anchor, workArea);
  if (!sameBounds(mainWindow.getBounds(), bounds)) {
    lastAppliedBounds = bounds;
    mainWindow.setBounds(bounds, false);
  }
}

function rememberUserMove() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const movedBounds = mainWindow.getBounds();
  if (sameBounds(movedBounds, lastAppliedBounds)) return;
  const bounds = clampBounds(movedBounds, currentWorkArea());
  anchor = anchorFromBounds(bounds);
  lastAppliedBounds = bounds;
  if (!sameBounds(movedBounds, bounds)) mainWindow.setBounds(bounds, false);
  queueSave().catch(() => {});
}

function trustedSender(event) {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    event.senderFrame.url !== INDEX_URL
  ) {
    throw new Error('Untrusted IPC sender');
  }
}

function handle(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    trustedSender(event);
    return callback(...args);
  });
}

function registerIpc() {
  handle('word-guess:load-state', () => preferenceState.getState());
  handle('word-guess:load-question-bank', () => questionLibrary.getPack());
  handle('word-guess:load-game', () => ({
    state: preferenceState.getState(),
    pack: questionLibrary.getPack(),
    revision: libraryRevision,
  }));
  handle('word-guess:save-state', (value) => {
    const incoming = serializeState(value);
    const pinned = preferenceState.getPinnedQuestion();
    const pack = questionLibrary.getPack();
    // A save already in flight from the old library must not discard the clue
    // pinned by an import. New-library snapshots can intentionally release it.
    if (incoming.bankToken !== `${pack.id}@${pack.version}` && pinned?.id === incoming.questionId) {
      incoming.pinnedQuestion = pinned;
    }
    preferenceState.mergeGameState(
      serializeState({ ...incoming, preferences: preferenceState.getPreferences() }),
    );
    explanationTooltip?.refresh();
    return queueSave();
  });
  handle('word-guess:set-window-state', (value) => {
    explanationTooltip?.hide();
    const requested = validateWindowState(value);
    windowState = { ...requested, layout: preferenceState.getPreferences().layout };
    applyWindowState();
    if (!initialWindowStateReceived) {
      initialWindowStateReceived = true;
      clearTimeout(fallbackShowTimer);
      mainWindow.showInactive();
    }
  });
  handle('word-guess:show-explanation', (value) => explanationTooltip?.show(value));
  ipcMain.handle('word-guess:hide-explanation', (event) => {
    try {
      trustedSender(event);
    } catch {
      // A renderer being unloaded can send a final cleanup after navigation.
      // Ignore it without granting it access to the replacement window.
      return false;
    }
    explanationTooltip?.hide();
    return true;
  });
  handle('word-guess:quit', () => {
    setImmediate(() => app.quit());
  });
}

function sendCommand(command) {
  if (!['restore', 'fold'].includes(command)) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  explanationTooltip?.hide();
  if (command !== 'fold') mainWindow.show();
  if (rendererLoaded) mainWindow.webContents.send('word-guess:command', command);
  else queuedCommand = command;
}

function trayImage() {
  const size = 18;
  const bitmap = Buffer.alloc(size * size * 4);
  function pixel(x, y) {
    const index = (y * size + x) * 4;
    bitmap[index] = bitmap[index + 1] = bitmap[index + 2] = process.platform === 'darwin' ? 0 : 65;
    bitmap[index + 3] = 255;
  }
  for (let x = 2; x <= 15; x++) {
    pixel(x, 3);
    pixel(x, 13);
  }
  for (let y = 4; y <= 12; y++) {
    pixel(2, y);
    pixel(15, y);
  }
  pixel(5, 14);
  pixel(5, 15);
  pixel(6, 14);
  for (const x of [5, 8, 11]) {
    pixel(x, 8);
    pixel(x + 1, 8);
    pixel(x, 9);
    pixel(x + 1, 9);
  }
  const image = nativeImage.createFromBitmap(bitmap, { width: size, height: size, scaleFactor: 1 });
  if (process.platform === 'darwin') image.setTemplateImage(true);
  return image;
}

function notifyPreferencesChanged() {
  if (rendererLoaded && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('word-guess:preferences-changed', preferenceState.getPreferences());
  }
}

function preferencesChanged() {
  explanationTooltip?.hide();
  windowState = { ...windowState, layout: preferenceState.getPreferences().layout };
  applyWindowState();
  rebuildMenus();
  notifyPreferencesChanged();
  queueSave().catch(() => {});
}

function libraryDetails(pack) {
  const info = summarizeQuestionPack(pack);
  return (
    `${info.title}\n版本：${info.version} · 共 ${info.total} 题\n\n` +
    info.categories
      .map(
        (category) =>
          `${category.label}：${category.total} 题（简单 ${category.difficulties.easy} / 一般 ${category.difficulties.normal} / 难 ${category.difficulties.hard}）`,
      )
      .join('\n')
  );
}

async function runLibraryAction(action) {
  if (libraryBusy) return;
  libraryBusy = true;
  try {
    await action();
  } catch (error) {
    console.error('[word-guess] Library action failed:', error.message);
    await dialog.showMessageBox({
      type: 'error',
      title: '题库操作未完成',
      message: '当前题库和游戏进度已保留。',
      detail: error.message,
    });
  } finally {
    libraryBusy = false;
  }
}

async function showLibraryInfo() {
  await dialog.showMessageBox({
    type: 'info',
    title: '题库信息',
    message: questionLibrary.isImported() ? '当前使用导入题库' : '当前使用内置题库',
    detail:
      libraryDetails(questionLibrary.getPack()) +
      '\n\n题库可离线使用。导入完整 JSON 题库包后，从下一题生效。' +
      (questionLibrary.getWarning() ? `\n\n${questionLibrary.getWarning()}` : ''),
  });
}

function libraryChanged() {
  libraryRevision++;
  rebuildMenus();
  if (rendererLoaded && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(
      'word-guess:question-bank-changed',
      questionLibrary.getPack(),
      libraryRevision,
    );
  }
}

async function preserveCurrentClue() {
  const state = preferenceState.getState();
  const question =
    state.pinnedQuestion ||
    questionLibrary.getPack().questions.find((q) => q.id === state.questionId);
  if (!question) return;
  preferenceState.mergeGameState({ ...state, pinnedQuestion: question });
  const saved = queueSave();
  flushState();
  await saved;
}

async function importLibrary() {
  const selection = await dialog.showOpenDialog({
    title: '导入完整题库包',
    properties: ['openFile'],
    filters: [{ name: 'word-guess 题库', extensions: ['json'] }],
  });
  if (selection.canceled || selection.filePaths.length !== 1) return;
  const filename = selection.filePaths[0];
  if ((await fs.promises.stat(filename)).size > maxPackBytes)
    throw new Error('题库文件超过 16 MiB 上限。');
  let raw;
  try {
    raw = JSON.parse((await fs.promises.readFile(filename, 'utf8')).replace(/^\uFEFF/u, ''));
  } catch {
    throw new Error('无法解析 JSON，请选择导出的完整题库包。');
  }
  const candidate = questionLibrary.inspect(raw);
  const choice = await dialog.showMessageBox({
    type: 'question',
    title: '导入题库',
    message: '使用这个完整题库包？',
    detail: `${libraryDetails(candidate)}\n\n它将替换当前题库。已玩记录会保留，正在猜的题和草稿保持到下一题。`,
    buttons: ['导入', '取消'],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  await preserveCurrentClue();
  questionLibrary.install(candidate);
  libraryChanged();
  await dialog.showMessageBox({
    type: 'info',
    title: '题库已更新',
    message: `已导入 ${candidate.questions.length} 题，下一题开始使用。`,
  });
}

async function exportLibrary() {
  const pack = questionLibrary.getPack();
  const selection = await dialog.showSaveDialog({
    title: '导出当前完整题库',
    defaultPath: `${pack.id}-${pack.version}.json`,
    filters: [{ name: 'JSON 题库', extensions: ['json'] }],
  });
  if (selection.canceled || !selection.filePath) return;
  const temporary = `${selection.filePath}.${process.pid}.tmp`;
  try {
    await fs.promises.writeFile(temporary, serializeQuestionPack(pack), { mode: 0o600 });
    await fs.promises.rename(temporary, selection.filePath);
  } catch (error) {
    await fs.promises.unlink(temporary).catch(() => {});
    throw error;
  }
}

async function restoreLibrary() {
  const choice = await dialog.showMessageBox({
    type: 'question',
    title: '恢复内置题库',
    message: '恢复随应用提供的内置题库？',
    detail: '当前题目和草稿保持到下一题，已玩记录会保留。可先导出当前题库作为备份。',
    buttons: ['恢复', '取消'],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  await preserveCurrentClue();
  questionLibrary.restoreBuiltin();
  libraryChanged();
}

function rebuildMenus() {
  const templates = createMenuTemplates(
    categories,
    difficulties,
    preferenceState.getPreferences(),
    {
      command: sendCommand,
      library: {
        isImported: questionLibrary.isImported(),
        info: () => runLibraryAction(showLibraryInfo),
        import: () => runLibraryAction(importLibrary),
        export: () => runLibraryAction(exportLibrary),
        restore: () => runLibraryAction(restoreLibrary),
      },
      selectLayout(layout) {
        preferenceState.selectLayout(layout);
        preferencesChanged();
      },
      toggleCategory(id, checked) {
        if (preferenceState.toggleCategory(id, checked)) preferencesChanged();
        else rebuildMenus();
      },
      selectAllCategories() {
        preferenceState.selectAllCategories();
        preferencesChanged();
      },
      toggleDifficulty(id, checked) {
        if (preferenceState.toggleDifficulty(id, checked)) preferencesChanged();
        else rebuildMenus();
      },
      selectAllDifficulties() {
        preferenceState.selectAllDifficulties();
        preferencesChanged();
      },
    },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(templates.application));
  if (tray && !tray.isDestroyed()) tray.setContextMenu(Menu.buildFromTemplate(templates.tray));
}

function setupMenus() {
  try {
    tray = new Tray(trayImage());
    tray.setToolTip('word-guess');
    // On macOS, mouse-down fires before the native menu consumes mouse-up.
    tray.on(process.platform === 'darwin' ? 'mouse-down' : 'click', () => sendCommand('restore'));
    if (process.platform === 'darwin') app.dock.hide();
  } catch (error) {
    console.warn('[word-guess] System tray unavailable:', error.message);
  }
  rebuildMenus();
}

function createWindow() {
  const area = currentWorkArea();
  if (!validAnchor(anchor)) anchor = defaultAnchor(area);
  const bounds = boundsForState(windowState, anchor, area);
  lastAppliedBounds = bounds;
  mainWindow = new BrowserWindow({
    ...bounds,
    title: 'word-guess',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    alwaysOnTop: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    roundedCorners: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: !app.isPackaged,
    },
  });
  if (process.platform === 'darwin') {
    mainWindow.setVisibleOnAllWorkspaces(false, {
      visibleOnFullScreen: false,
      skipTransformProcessType: true,
    });
  }
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== INDEX_URL) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (url !== INDEX_URL) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  mainWindow.webContents.on('did-start-loading', () => {
    rendererLoaded = false;
  });
  mainWindow.webContents.on('did-finish-load', () => {
    rendererLoaded = true;
    notifyPreferencesChanged();
    if (queuedCommand) {
      mainWindow.webContents.send('word-guess:command', queuedCommand);
      queuedCommand = null;
    }
  });
  mainWindow.on(process.platform === 'linux' ? 'move' : 'moved', rememberUserMove);
  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      sendCommand('fold');
    }
  });
  mainWindow.on('closed', () => {
    explanationTooltip?.dispose();
    explanationTooltip = null;
    mainWindow = null;
  });
  explanationTooltip = createExplanationTooltip({
    parent: mainWindow,
    BrowserWindow,
    ipcMain,
    getWorkArea: currentWorkArea,
    getContent() {
      const state = preferenceState.getState();
      if (state.hintLevel !== 2 || state.folded || windowState.folded) return null;
      const question =
        state.pinnedQuestion?.id === state.questionId
          ? state.pinnedQuestion
          : questionLibrary.getPack().questions.find((entry) => entry.id === state.questionId);
      return question
        ? { id: question.id, answer: question.answer, explanation: question.explanation }
        : null;
    },
  });
  mainWindow.loadFile(INDEX_FILE).catch((error) => {
    console.error('[word-guess] Unable to load application:', error.message);
    app.quit();
  });
  fallbackShowTimer = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.showInactive();
  }, 1800);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => sendCommand('restore'));
  app.on('activate', () => sendCommand('restore'));
  app.on('before-quit', () => {
    quitting = true;
    clearTimeout(fallbackShowTimer);
    explanationTooltip?.dispose();
    flushState();
  });
  app.on('window-all-closed', () => app.quit());
  app
    .whenReady()
    .then(async () => {
      const [
        { sanitizePreferences, normalizeAnswer },
        { CATEGORIES, DIFFICULTIES, BUILTIN_BANK },
        bankTools,
      ] = await Promise.all([
        import('../src/game.js'),
        import('../src/data/questions.js'),
        import('../src/question-bank.js'),
      ]);
      maxPackBytes = bankTools.MAX_PACK_BYTES;
      summarizeQuestionPack = bankTools.summarizeQuestionPack;
      serializeQuestionPack = bankTools.serializeQuestionPack;
      questionLibrary = createQuestionLibrary({
        directory: app.getPath('userData'),
        builtin: BUILTIN_BANK,
        ...bankTools,
        normalizeAnswer,
        maxBytes: maxPackBytes,
      });
      gameStorage = createGameStorage(app.getPath('userData'));
      readSavedState();
      categories = CATEGORIES;
      difficulties = DIFFICULTIES;
      preferenceState = createPreferenceState({
        sanitizePreferences,
        categories,
        difficulties,
        initialState: rendererState,
      });
      windowState = {
        layout: preferenceState.getPreferences().layout,
        folded: rendererState?.folded === true,
      };
      registerIpc();
      createWindow();
      setupMenus();
      for (const name of ['display-added', 'display-removed', 'display-metrics-changed'])
        screen.on(name, applyWindowState);
    })
    .catch((error) => {
      console.error('[word-guess] Startup failed:', error.message);
      app.quit();
    });
}
