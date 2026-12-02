import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolvePreviewPath } from '../scripts/preview-path.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('preview paths resolve permitted files after decoding and normalization', () => {
  for (const [url, expected] of [
    ['/', 'index.html'],
    ['/index.html?view=compact', 'index.html'],
    ['/src/app.js', 'src/app.js'],
    ['/src/%61pp.js', 'src/app.js'],
    ['/src/data/../app.js', 'src/app.js'],
    ['/assets/icon.png', 'assets/icon.png'],
    ['/src/app.js?ignored=../../package.json', 'src/app.js'],
  ]) {
    assert.equal(resolvePreviewPath(url, root), path.resolve(root, expected), url);
  }
});

test('preview paths reject encoded traversal into private or external directories', () => {
  for (const url of [
    '/package.json',
    '/electron/main.cjs',
    '/src/%2e%2e%2fpackage.json',
    '/src/..%2fpackage.json',
    '/%73rc/%2e%2e%2fpackage.json',
    '/assets/%2e%2e%2felectron/main.cjs',
    '/src/%2e%2e%2fartifacts/test-profile/state.json',
    '/src/%2e%2e%2f%2e%2e%2fword-guess-sibling/src/private.js',
    '/src-backup/app.js',
    '/assets-old/icon.png',
    '/index.html/child',
    '/src/%E0%A4%A',
  ]) {
    assert.equal(resolvePreviewPath(url, root), null, url);
  }
});

function request(port, requestPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ hostname: '127.0.0.1', port, path: requestPath }, (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.once('error', reject);
        response.once('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      })
      .once('error', reject);
  });
}

test(
  'preview HTTP server serves public assets and returns 404 for the encoded bypass',
  { timeout: 10000 },
  async (t) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/preview.mjs')], {
      cwd: root,
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    const port = await new Promise((resolve, reject) => {
      let stdout = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
        const match = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (match) resolve(Number(match[1]));
      });
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`Preview exited with ${code}: ${stderr}`)));
    });

    for (const [url, filename, mime] of [
      ['/', 'index.html', 'text/html'],
      ['/src/%61pp.js', 'src/app.js', 'text/javascript'],
      ['/assets/icon.png', 'assets/icon.png', 'image/png'],
    ]) {
      const response = await request(port, url);
      assert.equal(response.status, 200, url);
      assert.equal(response.headers['content-type'], `${mime}; charset=utf-8`);
      assert.deepEqual(response.body, await readFile(path.join(root, filename)), url);
    }
    for (const url of [
      '/src/%2e%2e%2fpackage.json',
      '/assets/%2e%2e%2felectron/main.cjs',
      '/src/%E0%A4%A',
      '/src/missing-file.js',
    ]) {
      assert.equal((await request(port, url)).status, 404, url);
    }
  },
);
