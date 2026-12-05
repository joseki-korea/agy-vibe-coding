const BLOCKED_EXACT_PATHS = new Set([
  '/agents.md',
  '/claude.md',
  '/readme.md',
  '/mcp.json',
  '/package.json',
  '/package-lock.json',
  '/.oxlintrc.json',
  '/vite.config.js',
  '/.assetsignore',
  '/.vercelignore',
]);

const BLOCKED_DIRS = ['/admin', '/scripts', '/tests', '/functions', '/.git'];

function notFoundResponse() {
  return new Response('Not Found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

function isBlockedPath(normalizedLowerPath) {
  if (BLOCKED_EXACT_PATHS.has(normalizedLowerPath)) {
    return true;
  }

  if (normalizedLowerPath === '/.env' || normalizedLowerPath.startsWith('/.env.')) {
    return true;
  }

  if (normalizedLowerPath.endsWith('.sql') || normalizedLowerPath.endsWith('.md')) {
    return true;
  }

  for (const dir of BLOCKED_DIRS) {
    if (normalizedLowerPath === dir || normalizedLowerPath.startsWith(`${dir}/`)) {
      return true;
    }
  }

  return false;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);

  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return notFoundResponse();
  }

  let p = decoded.replace(/\/+/g, '/');
  if (p.length > 1) {
    p = p.replace(/\/+$/, '');
  }
  p = p.toLowerCase();

  if (isBlockedPath(p)) {
    return notFoundResponse();
  }

  return context.next();
}
