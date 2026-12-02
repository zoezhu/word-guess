import fs from 'node:fs/promises';
import {
  validateQuestionPack,
  summarizeQuestionPack,
  MAX_PACK_BYTES,
} from '../src/question-bank.js';
const filename = process.argv[2];
if (!filename) throw new Error('用法：npm run bank:check -- /路径/题库.json');
if ((await fs.stat(filename)).size > MAX_PACK_BYTES) throw new Error('题库文件超过 16 MiB');
const pack = validateQuestionPack(
  JSON.parse((await fs.readFile(filename, 'utf8')).replace(/^\uFEFF/u, '')),
);
console.log(JSON.stringify(summarizeQuestionPack(pack), null, 2));
