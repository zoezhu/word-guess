'use strict';

function settingsItems(categories, difficulties, preferences, actions) {
  const selected = new Set(preferences.selectedCategories);
  const selectedDifficulties = new Set(preferences.selectedDifficulties);
  return [
    {
      label: '布局',
      submenu: [
        {
          label: '一行',
          type: 'radio',
          checked: preferences.layout === 'line',
          click: () => actions.selectLayout('line'),
        },
        {
          label: '两行',
          type: 'radio',
          checked: preferences.layout === 'stacked',
          click: () => actions.selectLayout('stacked'),
        },
      ],
    },
    {
      label: '难度',
      submenu: [
        { label: '全部混合', click: () => actions.selectAllDifficulties() },
        { type: 'separator' },
        ...difficulties.map((difficulty) => ({
          label: difficulty.label,
          type: 'checkbox',
          checked: selectedDifficulties.has(difficulty.id),
          click: (item) => actions.toggleDifficulty(difficulty.id, item.checked),
        })),
      ],
    },
    {
      label: '题库',
      submenu: [
        { label: '全部随机', click: () => actions.selectAllCategories() },
        { type: 'separator' },
        ...categories.map((category) => ({
          label: category.label,
          type: 'checkbox',
          checked: selected.has(category.id),
          click: (item) => actions.toggleCategory(category.id, item.checked),
        })),
      ],
    },
    ...(actions.library
      ? [
          {
            label: '题库管理',
            submenu: [
              { label: '题库信息…', click: () => actions.library.info() },
              { label: '导入题库包…', click: () => actions.library.import() },
              { label: '导出当前题库…', click: () => actions.library.export() },
              { type: 'separator' },
              {
                label: '恢复内置题库…',
                enabled: actions.library.isImported,
                click: () => actions.library.restore(),
              },
            ],
          },
        ]
      : []),
  ];
}

function createMenuTemplates(categories, difficulties, preferences, actions) {
  const restore = () => ({ label: '展开猜词', click: () => actions.command('restore') });
  const fold = () => ({ label: '收起小窗', click: () => actions.command('fold') });
  const quit = () => ({ label: '退出 word-guess', role: 'quit' });
  return {
    application: [
      { label: 'word-guess', submenu: [restore(), fold(), { type: 'separator' }, quit()] },
      { label: '设置', submenu: settingsItems(categories, difficulties, preferences, actions) },
      { role: 'editMenu' },
    ],
    tray: [
      restore(),
      { label: '设置', submenu: settingsItems(categories, difficulties, preferences, actions) },
      fold(),
      { type: 'separator' },
      quit(),
    ],
  };
}

module.exports = { createMenuTemplates };
