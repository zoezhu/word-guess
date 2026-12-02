'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** A validated full snapshot is committed with one atomic file replacement. */
function createQuestionLibrary({
  directory,
  builtin,
  validateQuestionPack,
  compareVersions,
  normalizeAnswer,
  maxBytes,
}) {
  const filename = path.join(directory, 'question-library.json');
  const base = validateQuestionPack(builtin);
  let active = base;
  let installed = false;
  let warning = null;
  let identitiesNeedSaving = false;
  let identities = Object.fromEntries(
    base.questions.map((q) => [q.id, [q.categoryId, normalizeAnswer(q.answer)]]),
  );

  function checkIdentities(pack, known) {
    for (const question of pack.questions) {
      const prior = Object.hasOwn(known, question.id) ? known[question.id] : null;
      if (
        prior &&
        (prior[0] !== question.categoryId || prior[1] !== normalizeAnswer(question.answer))
      ) {
        throw new Error(`题目 ${question.id} 已用于“${prior[1]}”，更换答案或分类必须使用新 ID。`);
      }
    }
  }
  try {
    if (fs.statSync(filename).size > maxBytes * 2) throw new Error('本地题库文件过大');
    const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
    const pack = validateQuestionPack(saved.pack);
    const known = saved.identities;
    if (
      !known ||
      typeof known !== 'object' ||
      Array.isArray(known) ||
      Object.keys(known).length > 50000
    )
      throw new Error('题目 ID 记录无效');
    for (const [id, entry] of Object.entries(known)) {
      if (
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id) ||
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        !entry.every((value) => typeof value === 'string' && value.length <= 256)
      )
        throw new Error('题目 ID 记录无效');
    }
    checkIdentities(base, known);
    checkIdentities(pack, identities);
    checkIdentities(pack, known);
    identities = { ...known, ...identities };
    // Import is an explicit selection, independent of application releases.
    active = saved.source === 'builtin' ? base : pack;
    installed = saved.source !== 'builtin';
    for (const q of active.questions) identities[q.id] = [q.categoryId, normalizeAnswer(q.answer)];
    identitiesNeedSaving = Object.keys(identities).length !== Object.keys(known).length;
  } catch (error) {
    if (error.code === 'ENOENT') identitiesNeedSaving = true;
    else warning = `本地题库无法读取，已使用内置题库。${error.message}`;
  }

  function inspect(raw) {
    const pack = validateQuestionPack(raw);
    checkIdentities(pack, identities);
    if (pack.id === active.id && compareVersions(pack.version, active.version) <= 0) {
      throw new Error(`当前版本为 ${active.version}，请导入版本号更高的题库包。`);
    }
    return pack;
  }
  function commit(pack, useBuiltin = false) {
    const known = { ...identities };
    for (const question of pack.questions)
      known[question.id] = [question.categoryId, normalizeAnswer(question.answer)];
    if (Object.keys(known).length > 50000) throw new Error('题目 ID 记录已达上限');
    const temporary = `${filename}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const text = JSON.stringify({
        pack,
        identities: known,
        source: useBuiltin ? 'builtin' : 'imported',
      });
      if (Buffer.byteLength(text) > maxBytes * 2) throw new Error('本地题库记录过大');
      fs.writeFileSync(temporary, text, { mode: 0o600 });
      fs.renameSync(temporary, filename);
    } catch (error) {
      try {
        fs.unlinkSync(temporary);
      } catch {
        /* No partial file to clean. */
      }
      throw new Error(`题库未更新，已保留原版。${error.message}`);
    }
    active = pack;
    identities = known;
    installed = !useBuiltin;
    warning = null;
    return active;
  }
  // Builtin-only players also need an identity ledger before a later app
  // release retires a clue. Preserve an explicit imported selection while
  // recording newly bundled IDs, and never overwrite an unreadable ledger.
  if (identitiesNeedSaving) {
    try {
      commit(active, !installed);
    } catch (error) {
      warning = `题目 ID 记录无法保存，本次仍可继续使用题库。${error.message}`;
    }
  }
  return {
    getPack: () => active,
    isImported: () => installed,
    getWarning: () => warning,
    inspect,
    install: (raw) => commit(inspect(raw)),
    restoreBuiltin: () => commit(base, true),
  };
}

module.exports = { createQuestionLibrary };
