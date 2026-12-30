// Bundles dist/ into a single self-contained Worker (no static-assets upload needed).
// Usage: npm run build && node scripts/bundle-worker.mjs && npx wrangler deploy -c wrangler.bundle.jsonc
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const DIST = 'dist';
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
};
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = {};
let redirects = [];
for (const p of walk(DIST)) {
  const rel = '/' + relative(DIST, p).split('\\').join('/');
  if (rel === '/_headers') continue;
  if (rel === '/_redirects') {
    redirects = readFileSync(p, 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).filter((a) => a.length >= 2 && !a[0].startsWith('#'))
      .map(([from, to, code]) => [from, to, Number(code || 301)]);
    continue;
  }
  files[rel] = [types[extname(p)] || 'application/octet-stream', readFileSync(p).toString('base64')];
}
const src = `const FILES = ${JSON.stringify(files)};
const REDIRECTS = new Map(${JSON.stringify(redirects.filter(([f]) => !f.endsWith('*')).map(([f, t, c]) => [f, [t, c]]))});
const SPLATS = ${JSON.stringify(redirects.filter(([f]) => f.endsWith('*')).map(([f, t, c]) => [f.slice(0, -1), t, c]))};
const SEC = { 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };
const cache = new Map();
function body(path) { let b = cache.get(path); if (!b) { b = Uint8Array.from(atob(FILES[path][1]), (c) => c.charCodeAt(0)); cache.set(path, b); } return b; }
function respond(path, status = 200) {
  const [type] = FILES[path];
  const cc = path.startsWith('/_astro/') ? 'public, max-age=31536000, immutable' : (type.startsWith('text/html') ? 'public, max-age=0, must-revalidate' : 'public, max-age=86400');
  return new Response(body(path), { status, headers: { 'Content-Type': type, 'Cache-Control': cc, ...SEC } });
}
export default {
  async fetch(req) {
    const url = new URL(req.url);
    let p = decodeURIComponent(url.pathname);
    const r = REDIRECTS.get(p);
    if (r) return Response.redirect(new URL(r[0], url).href, r[1]);
    if (!FILES[p] && !FILES[p + 'index.html'] && !FILES[p + '/index.html']) {
      for (const [prefix, to, code] of SPLATS) {
        if (p.startsWith(prefix) && p.length > prefix.length) {
          const splat = p.slice(prefix.length);
          return Response.redirect(new URL(to.replace(':splat', splat), url).href, code);
        }
      }
    }
    if (FILES[p]) return respond(p);
    if (!p.endsWith('/') && FILES[p + '/index.html']) return Response.redirect(new URL(p + '/' + url.search, url).href, 308);
    if (FILES[p + 'index.html']) return respond(p + 'index.html');
    if (FILES[p + '.html']) return respond(p + '.html');
    return respond('/404.html', 404);
  },
};
`;
mkdirSync('.bundle', { recursive: true });
writeFileSync('.bundle/worker.js', src);
console.log('bundled', Object.keys(files).length, 'files,', (src.length / 1024).toFixed(0), 'KB');
