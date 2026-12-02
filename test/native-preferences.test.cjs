'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createPreferenceState } = require('../electron/preference-state.cjs');
const { createMenuTemplates } = require('../electron/native-menu.cjs');

async function fixture(initialState = null) {
  const [{ sanitizePreferences }, { CATEGORIES, DIFFICULTIES }] = await Promise.all([
    import('../src/game.js'),
    import('../src/data/questions.js'),
  ]);
  return {
    categories: CATEGORIES,
    difficulties: DIFFICULTIES,
    model: createPreferenceState({
      sanitizePreferences,
      categories: CATEGORIES,
      difficulties: DIFFICULTIES,
      initialState,
    }),
  };
}

function menuActions(model, commands = []) {
  return {
    command: (value) => commands.push(value),
    selectLayout: (layout) => model.selectLayout(layout),
    toggleCategory: (id, checked) => model.toggleCategory(id, checked),
    selectAllCategories: () => model.selectAllCategories(),
    toggleDifficulty: (id, checked) => model.toggleDifficulty(id, checked),
    selectAllDifficulties: () => model.selectAllDifficulties(),
  };
}

function menusFor({ categories, difficulties, model }, actions = menuActions(model)) {
  return createMenuTemplates(categories, difficulties, model.getPreferences(), actions);
}

function settingsFrom(templates, surface = 'application') {
  return templates[surface].find((item) => item.label === '设置').submenu;
}

function submenuFrom(templates, label, surface = 'application') {
  return settingsFrom(templates, surface).find((item) => item.label === label).submenu;
}

test('native menus initialize from saved layout, category and difficulty selections', async () => {
  const data = await fixture({
    preferences: {
      layout: 'stacked',
      selectedCategories: ['songs', 'food'],
      selectedDifficulties: ['normal', 'hard'],
    },
  });
  const menus = menusFor(data);
  for (const surface of ['application', 'tray']) {
    assert.deepEqual(
      submenuFrom(menus, '布局', surface).map((item) => [item.label, item.checked]),
      [
        ['一行', false],
        ['两行', true],
      ],
    );
    const questionTypes = submenuFrom(menus, '题库', surface).filter(
      (item) => item.type === 'checkbox',
    );
    assert.equal(questionTypes.length, 9);
    assert.deepEqual(
      questionTypes.filter((item) => item.checked).map((item) => item.label),
      ['歌曲名', '食物 / 饮品'],
    );
    const levels = submenuFrom(menus, '难度', surface).filter((item) => item.type === 'checkbox');
    assert.deepEqual(
      levels.map((item) => [item.label, item.checked]),
      [
        ['简单', false],
        ['一般', true],
        ['难', true],
      ],
    );
  }
  assert.equal(menus.application.at(-1).role, 'editMenu');
  assert.equal(menus.tray.at(-1).role, 'quit');
});

test('a stale renderer draft cannot overwrite newly chosen native preferences', async () => {
  const saved = {
    questionId: 'idiom-chicken',
    draft: '鸡',
    folded: true,
    preferences: {
      layout: 'line',
      selectedCategories: ['idioms'],
      selectedDifficulties: ['easy', 'normal', 'hard'],
    },
  };
  const { model } = await fixture(saved);
  model.selectLayout('stacked');
  model.toggleCategory('songs', true);
  model.toggleCategory('idioms', false);
  model.toggleDifficulty('easy', false);
  model.toggleDifficulty('normal', false);
  model.mergeGameState({ ...saved, draft: '鸡飞' });
  const result = model.getState();
  assert.deepEqual(result.preferences, {
    layout: 'stacked',
    selectedCategories: ['songs'],
    selectedDifficulties: ['hard'],
  });
  assert.equal(result.questionId, saved.questionId);
  assert.equal(result.draft, '鸡飞');
  assert.equal(result.folded, true);
});

test('native settings can be saved before the first game snapshot exists', async () => {
  const { model } = await fixture();
  model.selectLayout('stacked');
  model.toggleDifficulty('normal', false);
  const saved = JSON.parse(JSON.stringify(model.getState()));
  assert.equal(saved.preferences.layout, 'stacked');
  assert.equal(saved.preferences.selectedCategories.length, 9);
  assert.deepEqual(saved.preferences.selectedDifficulties, ['easy', 'hard']);
  const reloaded = await fixture(saved);
  assert.deepEqual(reloaded.model.getPreferences(), saved.preferences);
});

test('old saves without difficulty preferences default to all three without losing progress', async () => {
  const old = {
    questionId: 'song-rice',
    draft: '稻',
    folded: true,
    preferences: { layout: 'stacked', selectedCategories: ['songs'] },
  };
  const data = await fixture(old);
  const upgraded = data.model.getState();
  assert.deepEqual(upgraded.preferences.selectedDifficulties, ['easy', 'normal', 'hard']);
  assert.equal(upgraded.questionId, old.questionId);
  assert.equal(upgraded.draft, old.draft);
  assert.equal(upgraded.folded, true);
  assert.equal(upgraded.preferences.layout, 'stacked');
  assert.deepEqual(upgraded.preferences.selectedCategories, ['songs']);
  assert.ok(
    submenuFrom(menusFor(data), '难度')
      .filter((item) => item.type === 'checkbox')
      .every((item) => item.checked),
  );
});

test('the final enabled category cannot be deselected and all-random restores nine types', async () => {
  const data = await fixture({ preferences: { layout: 'line', selectedCategories: ['songs'] } });
  assert.equal(data.model.toggleCategory('songs', false), false);
  assert.deepEqual(data.model.getPreferences().selectedCategories, ['songs']);
  submenuFrom(menusFor(data), '题库')[0].click();
  assert.deepEqual(
    data.model.getPreferences().selectedCategories,
    data.categories.map((category) => category.id),
  );
});

test('one or two difficulty levels can be selected and the last level remains enabled', async () => {
  const data = await fixture();
  let menu = menusFor(data);
  submenuFrom(menu, '难度')
    .find((item) => item.label === '简单')
    .click({ checked: false });
  assert.deepEqual(data.model.getPreferences().selectedDifficulties, ['normal', 'hard']);
  menu = menusFor(data);
  assert.equal(
    submenuFrom(menu, '难度', 'tray').find((item) => item.label === '简单').checked,
    false,
  );
  submenuFrom(menu, '难度', 'tray')
    .find((item) => item.label === '一般')
    .click({ checked: false });
  assert.deepEqual(data.model.getPreferences().selectedDifficulties, ['hard']);
  assert.equal(data.model.toggleDifficulty('hard', false), false);
  menu = menusFor(data);
  assert.equal(submenuFrom(menu, '难度').find((item) => item.label === '难').checked, true);
  submenuFrom(menu, '难度')[0].click();
  assert.deepEqual(data.model.getPreferences().selectedDifficulties, ['easy', 'normal', 'hard']);
  assert.ok(
    submenuFrom(menusFor(data), '难度', 'tray')
      .filter((item) => item.type === 'checkbox')
      .every((item) => item.checked),
  );
  assert.throws(() => data.model.toggleDifficulty('impossible', true), TypeError);
  assert.throws(() => data.model.toggleDifficulty('easy', 'true'), TypeError);
});

test('menu changes neither restore the window nor discard a folded game draft', async () => {
  const data = await fixture({ questionId: 'song-rice', draft: '稻', folded: true });
  const commands = [];
  const actions = menuActions(data.model, commands);
  let menus = menusFor(data, actions);
  submenuFrom(menus, '布局')[1].click();
  submenuFrom(menus, '题库')
    .find((item) => item.label === '成语')
    .click({ checked: false });
  submenuFrom(menus, '难度')
    .find((item) => item.label === '难')
    .click({ checked: false });
  assert.deepEqual(commands, []);
  assert.equal(data.model.getState().folded, true);
  assert.equal(data.model.getState().draft, '稻');
  assert.equal(data.model.getState().questionId, 'song-rice');
  menus = menusFor(data, actions);
  assert.equal(submenuFrom(menus, '布局')[1].checked, true);
  assert.equal(submenuFrom(menus, '题库').find((item) => item.label === '成语').checked, false);
  assert.equal(submenuFrom(menus, '难度').find((item) => item.label === '难').checked, false);
  menus.tray[0].click();
  assert.deepEqual(commands, ['restore']);
});

test('returned preference snapshots cannot mutate the authoritative native state', async () => {
  const { model } = await fixture();
  const snapshot = model.getState();
  snapshot.preferences.layout = 'stacked';
  snapshot.preferences.selectedCategories.length = 0;
  snapshot.preferences.selectedDifficulties.length = 0;
  assert.equal(model.getPreferences().layout, 'line');
  assert.equal(model.getPreferences().selectedCategories.length, 9);
  assert.deepEqual(model.getPreferences().selectedDifficulties, ['easy', 'normal', 'hard']);
});

test('both native menus expose library actions without changing filters or unfolding the game', async () => {
  const data = await fixture({ folded: true, draft: '保留' });
  const actions = menuActions(data.model);
  const calls = [];
  actions.library = {
    isImported: true,
    info: () => calls.push('info'),
    import: () => calls.push('import'),
    export: () => calls.push('export'),
    restore: () => calls.push('restore'),
  };
  const templates = menusFor(data, actions);
  for (const surface of ['application', 'tray']) {
    const items = submenuFrom(templates, '题库管理', surface);
    for (const item of items.filter((item) => item.click)) item.click();
  }
  assert.deepEqual(calls, [
    'info',
    'import',
    'export',
    'restore',
    'info',
    'import',
    'export',
    'restore',
  ]);
  assert.equal(data.model.getState().folded, true);
  assert.equal(data.model.getState().draft, '保留');
  actions.library.isImported = false;
  assert.equal(submenuFrom(menusFor(data, actions), '题库管理').at(-1).enabled, false);
});

test('preload validates and forwards complete difficulty preferences without leaking event objects', () => {
  const ipc = new EventEmitter();
  ipc.invoke = async () => {};
  let desktop;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../electron/preload.cjs'), 'utf8'), {
    require(name) {
      assert.equal(name, 'electron');
      return {
        ipcRenderer: ipc,
        contextBridge: {
          exposeInMainWorld(name, api) {
            assert.equal(name, 'wordGuessDesktop');
            desktop = api;
          },
        },
      };
    },
    process: { platform: 'darwin' },
  });
  const received = [];
  const unsubscribe = desktop.onPreferencesChanged((value) =>
    received.push(JSON.parse(JSON.stringify(value))),
  );
  const preferences = {
    layout: 'stacked',
    selectedCategories: ['songs'],
    selectedDifficulties: ['normal', 'hard'],
  };
  ipc.emit('word-guess:preferences-changed', { secret: 'must not cross the bridge' }, preferences);
  assert.deepEqual(received, [preferences]);
  preferences.selectedDifficulties.push('easy');
  assert.deepEqual(received[0].selectedDifficulties, ['normal', 'hard']);
  for (const invalid of [
    { layout: 'line', selectedCategories: ['songs'] },
    { layout: 'line', selectedCategories: ['songs'], selectedDifficulties: [] },
    { layout: 'line', selectedCategories: ['songs'], selectedDifficulties: ['unknown'] },
    { layout: 'line', selectedCategories: ['songs'], selectedDifficulties: 'hard' },
  ])
    ipc.emit('word-guess:preferences-changed', {}, invalid);
  assert.equal(received.length, 1);
  unsubscribe();
  ipc.emit('word-guess:preferences-changed', {}, preferences);
  assert.equal(received.length, 1);
});
