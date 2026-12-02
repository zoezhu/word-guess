import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_BANK } from '../src/data/questions.js';
import {
  validateQuestionPack,
  summarizeQuestionPack,
  serializeQuestionPack,
} from '../src/question-bank.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const pack = validateQuestionPack(BUILTIN_BANK);
const output = path.join(root, 'release', 'question-banks', `${pack.id}-${pack.version}.json`);
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, serializeQuestionPack(pack));
console.log(JSON.stringify({ output, ...summarizeQuestionPack(pack) }, null, 2));
