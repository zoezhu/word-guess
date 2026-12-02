'use strict';

/**
 * Native menus own preferences. Renderer snapshots may contain older copies,
 * so saving a draft must never replace the latest native selection.
 */
function createPreferenceState({
  sanitizePreferences,
  categories,
  difficulties,
  initialState = null,
}) {
  const categoryIds = categories.map((category) => category.id);
  const difficultyIds = difficulties.map((difficulty) => difficulty.id);
  const validRecord = (value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  let gameState = validRecord(initialState) ? structuredClone(initialState) : {};
  let preferences = sanitizePreferences(gameState.preferences);

  function getPreferences() {
    return sanitizePreferences(preferences);
  }

  function getState() {
    return { ...structuredClone(gameState), preferences: getPreferences() };
  }

  function getPinnedQuestion() {
    return gameState.pinnedQuestion ? structuredClone(gameState.pinnedQuestion) : undefined;
  }

  function mergeGameState(value) {
    if (!validRecord(value)) throw new TypeError('Game state must be an object');
    gameState = { ...structuredClone(value), preferences: getPreferences() };
  }

  function selectLayout(layout) {
    if (!['line', 'stacked'].includes(layout)) throw new TypeError('Invalid layout');
    preferences = sanitizePreferences({ ...preferences, layout });
    return getPreferences();
  }

  function toggleCategory(id, checked) {
    if (!categoryIds.includes(id) || typeof checked !== 'boolean')
      throw new TypeError('Invalid category selection');
    const selected = new Set(preferences.selectedCategories);
    if (checked) selected.add(id);
    else selected.delete(id);
    if (selected.size === 0) return false;
    preferences = sanitizePreferences({ ...preferences, selectedCategories: [...selected] });
    return true;
  }

  function selectAllCategories() {
    preferences = sanitizePreferences({ ...preferences, selectedCategories: categoryIds });
    return getPreferences();
  }

  function toggleDifficulty(id, checked) {
    if (!difficultyIds.includes(id) || typeof checked !== 'boolean')
      throw new TypeError('Invalid difficulty selection');
    const selected = new Set(preferences.selectedDifficulties);
    if (checked) selected.add(id);
    else selected.delete(id);
    if (selected.size === 0) return false;
    preferences = sanitizePreferences({ ...preferences, selectedDifficulties: [...selected] });
    return true;
  }

  function selectAllDifficulties() {
    preferences = sanitizePreferences({ ...preferences, selectedDifficulties: difficultyIds });
    return getPreferences();
  }

  return {
    getPreferences,
    getState,
    getPinnedQuestion,
    mergeGameState,
    selectLayout,
    toggleCategory,
    selectAllCategories,
    toggleDifficulty,
    selectAllDifficulties,
  };
}

module.exports = { createPreferenceState };
