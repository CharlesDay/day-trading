import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../ui/build/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
export async function serveUi(req, res, path) {
  if (!['GET', 'HEAD'].includes(req.method) || !(path === '/' || path.startsWith('/_app/') || path === '/favicon.svg')) return false;
  const filename = resolve(root, path === '/' ? 'index.html' : `.${path}`);
  if (!filename.startsWith(root.endsWith(sep) ? root : root + sep)) return false;
  try {
    const data = await readFile(filename);
    res.writeHead(200, { 'Content-Type': types[extname(filename)] ?? 'application/octet-stream',
      'Cache-Control': path.includes('/immutable/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    res.end(req.method === 'HEAD' ? undefined : data); return true;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error;
    if (path === '/') { res.writeHead(503, { 'Content-Type': 'text/plain' }); res.end('Dashboard not built. Run npm start or npm run build.'); return true; }
    return false;
  }
}
