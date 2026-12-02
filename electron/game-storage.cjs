'use strict';

const fs = require('node:fs');
const path = require('node:path');
const MAX_STATE_BYTES = 32 * 1024;
const MAX_HISTORY_BYTES = 8 * 1024 * 1024;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function createGameStorage(directory) {
  const stateFile = path.join(directory, 'state.json');
  const historyFile = path.join(directory, 'history.json');
  let lastHistory = null;

  function readJson(filename, limit) {
    if (fs.statSync(filename).size > limit) throw new Error('Saved file exceeds its size limit');
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  }
  function read() {
    const saved = readJson(stateFile, MAX_STATE_BYTES + 1024);
    if (saved?.version !== 1 || !record(saved.game)) throw new Error('Invalid saved state');
    if (saved.historyVersion === 1) {
      try {
        const history = readJson(historyFile, MAX_HISTORY_BYTES);
        if (
          history?.version !== 1 ||
          !Array.isArray(history.seenIds) ||
          !Array.isArray(history.roundSeenIds)
        )
          throw new Error('Invalid history');
        saved.game.seenIds = history.seenIds;
        saved.game.roundSeenIds = history.roundSeenIds;
        lastHistory = JSON.stringify(history);
      } catch (error) {
        // A damaged history must not discard the current clue, draft or settings.
        console.warn('[word-guess] History could not be restored:', error.message);
        saved.game.seenIds = [];
        saved.game.roundSeenIds = [];
      }
    }
    return saved;
  }
  function atomicWrite(filename, text) {
    const temporary = `${filename}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporary, text, { mode: 0o600 });
      fs.renameSync(temporary, filename);
    } catch (error) {
      try {
        fs.unlinkSync(temporary);
      } catch {
        /* No partial file remains. */
      }
      throw error;
    }
  }
  function write({ game, anchor }) {
    const { seenIds = [], roundSeenIds = [], ...current } = game || {};
    const history = JSON.stringify({ version: 1, seenIds, roundSeenIds });
    const state = JSON.stringify({ version: 1, historyVersion: 1, game: current, anchor });
    if (
      Buffer.byteLength(state) > MAX_STATE_BYTES ||
      Buffer.byteLength(history) > MAX_HISTORY_BYTES
    )
      throw new Error('Saved state exceeds its size limit');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    // History changes on draws, not on every keystroke. Write it before the first
    // version-2 snapshot so old inline histories migrate without being lost.
    if (history !== lastHistory) {
      atomicWrite(historyFile, history);
      lastHistory = history;
    }
    atomicWrite(stateFile, state);
  }
  return { read, write };
}

module.exports = { createGameStorage, MAX_STATE_BYTES, MAX_HISTORY_BYTES };
