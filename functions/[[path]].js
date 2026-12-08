// Deny guard that runs before the SPA fallback in public/_redirects (`/* /index.html 200`).
// Without it every internal path answers 200 with the SPA shell instead of 404.
const BLOCKED_DIRS = ['admin', 'scripts', 'tests', 'functions', 'src', '.git'];
const BLOCKED_SUFFIXES = ['.md', '.sql'];

export function normalizePath(rawPath) {
  let p = rawPath;
  // Decode repeatedly so %2541 (double-encoded) cannot hide a blocked name.
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(p); i += 1) {
    p = decodeURIComponent(p);
  }
  const segments = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') segments.pop();
    else segments.push(seg);
  }
  return `/${segments.join('/')}`.toLowerCase();
}

export function isBlockedPath(rawPath) {
  let p;
  try {
    p = normalizePath(rawPath);
  } catch {
    return true;
  }
  if (BLOCKED_SUFFIXES.some((s) => p.endsWith(s))) return true;
  if (p.split('/').some((seg) => seg === '.env' || seg.startsWith('.env.'))) return true;
  // Any path segment, not just the root prefix: /nested/scripts/a.js is denied too.
  return p.split('/').some((seg) => BLOCKED_DIRS.includes(seg));
}

export function onRequest(context) {
  if (isBlockedPath(new URL(context.request.url).pathname)) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return context.env.ASSETS.fetch(context.request);
}
