import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolvePreviewPath } from './preview-path.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT || 5173);
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const server = http.createServer(async (request, response) => {
  try {
    const filename = resolvePreviewPath(request.url, root);
    if (!filename) {
      response.writeHead(404).end();
      return;
    }
    const content = await readFile(filename);
    response.writeHead(200, {
      'Content-Type': `${mime[path.extname(filename)] || 'application/octet-stream'}; charset=utf-8`,
      'Cache-Control': 'no-store',
    });
    response.end(content);
  } catch {
    response.writeHead(404).end('Not found');
  }
});
server.listen(port, '127.0.0.1', () =>
  console.log(`word-guess preview: http://127.0.0.1:${server.address().port}`),
);
