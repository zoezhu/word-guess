import path from 'node:path';

/** Check the decoded, normalized target, not an untrusted URL's first segment. */
export function resolvePreviewPath(requestUrl, root) {
  try {
    const pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
    const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filename = path.resolve(root, requested);
    const relative = path.relative(root, filename);
    if (
      relative === 'index.html' ||
      relative.startsWith(`src${path.sep}`) ||
      relative.startsWith(`assets${path.sep}`)
    ) {
      return filename;
    }
  } catch {
    // Invalid URL escapes are unavailable resources, just like missing files.
  }
  return null;
}
