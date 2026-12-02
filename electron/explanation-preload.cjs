'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'wordGuessExplanation',
  Object.freeze({
    onContent(callback) {
      if (typeof callback !== 'function') throw new TypeError('A callback is required');
      const listener = (_event, content) => {
        if (
          Number.isSafeInteger(content?.token) &&
          Number.isInteger(content.width) &&
          content.width > 0 &&
          content.width <= 360 &&
          typeof content.answer === 'string' &&
          typeof content.explanation === 'string'
        )
          callback(content);
      };
      ipcRenderer.on('word-guess:explanation-content', listener);
      return () => ipcRenderer.removeListener('word-guess:explanation-content', listener);
    },
    measured: (token, height) => ipcRenderer.send('word-guess:explanation-size', token, height),
  }),
);
