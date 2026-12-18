const BLOCKED_EXACT_FILENAMES = new Set([
  'agents.md',
  'claude.md',
  'readme.md',
  'mcp.json',
  'package.json',
  'package-lock.json',
  '.oxlintrc.json',
  'vite.config.js',
  '.assetsignore',
  '.vercelignore',
]);

const BLOCKED_DIRS = new Set([
  'admin',
  'data',
  'scripts',
  'tests',
  'functions',
  'src',
  '.git',
]);

const BLOCKED_SUFFIXES = ['.md', '.sql'];
const MAX_DECODE_PASSES = 5;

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

export function normalizePath(rawPath) {
  let p = String(rawPath);
  for (let i = 0; i < MAX_DECODE_PASSES && /%[0-9a-f]{2}/i.test(p); i += 1) {
    const next = decodeURIComponent(p);
    if (next === p) {
      break;
    }
    p = next;
  }

  if (/%[0-9a-f]{2}/i.test(p)) {
    throw new URIError('Excessive percent-encoding depth');
  }

  const segments = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') {
      continue;
    }
    if (seg === '..') {
      segments.pop();
    } else {
      segments.push(seg);
    }
  }

  return `/${segments.join('/')}`.toLowerCase();
}

export function isBlockedPath(rawPath) {
  let normalized;
  try {
    normalized = normalizePath(rawPath);
  } catch {
    return true;
  }

  if (normalized.includes('\0')) {
    return true;
  }

  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    if (BLOCKED_EXACT_FILENAMES.has(seg)) {
      return true;
    }
    if (seg === '.env' || seg.startsWith('.env.')) {
      return true;
    }
    if (BLOCKED_DIRS.has(seg)) {
      return true;
    }
    if (BLOCKED_SUFFIXES.some((suffix) => seg.endsWith(suffix))) {
      return true;
    }
  }

  return false;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);

  if (isBlockedPath(url.pathname)) {
    return notFoundResponse();
  }

  return context.next();
}
