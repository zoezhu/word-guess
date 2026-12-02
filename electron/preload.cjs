'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const validCommands = new Set(['restore', 'fold']);
const difficultyIds = new Set(['easy', 'normal', 'hard']);

contextBridge.exposeInMainWorld(
  'wordGuessDesktop',
  Object.freeze({
    platform: process.platform,
    loadState: () => ipcRenderer.invoke('word-guess:load-state'),
    loadGame: () => ipcRenderer.invoke('word-guess:load-game'),
    loadQuestionBank: () => ipcRenderer.invoke('word-guess:load-question-bank'),
    saveState: (state) => ipcRenderer.invoke('word-guess:save-state', state),
    setWindowState: (state) => ipcRenderer.invoke('word-guess:set-window-state', state),
    showExplanation: (anchor) => ipcRenderer.invoke('word-guess:show-explanation', anchor),
    hideExplanation: () => ipcRenderer.invoke('word-guess:hide-explanation'),
    quit: () => ipcRenderer.invoke('word-guess:quit'),
    onCommand(callback) {
      if (typeof callback !== 'function') throw new TypeError('A callback is required');
      const listener = (_event, command) => {
        if (validCommands.has(command)) callback(command);
      };
      ipcRenderer.on('word-guess:command', listener);
      return () => {
        ipcRenderer.removeListener('word-guess:command', listener);
      };
    },
    onQuestionBankChanged(callback) {
      if (typeof callback !== 'function') throw new TypeError('A callback is required');
      const listener = (_event, pack, revision) => {
        if (
          pack?.format === 'word-guess-bank' &&
          pack.schemaVersion === 1 &&
          Array.isArray(pack.questions) &&
          Number.isSafeInteger(revision) &&
          revision >= 0
        )
          callback(pack, revision);
      };
      ipcRenderer.on('word-guess:question-bank-changed', listener);
      return () => {
        ipcRenderer.removeListener('word-guess:question-bank-changed', listener);
      };
    },
    onPreferencesChanged(callback) {
      if (typeof callback !== 'function') throw new TypeError('A callback is required');
      const listener = (_event, preferences) => {
        if (
          preferences &&
          ['line', 'stacked'].includes(preferences.layout) &&
          Array.isArray(preferences.selectedCategories) &&
          preferences.selectedCategories.length > 0 &&
          preferences.selectedCategories.every((id) => typeof id === 'string') &&
          Array.isArray(preferences.selectedDifficulties) &&
          preferences.selectedDifficulties.length > 0 &&
          preferences.selectedDifficulties.every((id) => difficultyIds.has(id))
        ) {
          callback({
            layout: preferences.layout,
            selectedCategories: [...preferences.selectedCategories],
            selectedDifficulties: [...preferences.selectedDifficulties],
          });
        }
      };
      ipcRenderer.on('word-guess:preferences-changed', listener);
      return () => {
        ipcRenderer.removeListener('word-guess:preferences-changed', listener);
      };
    },
  }),
);
