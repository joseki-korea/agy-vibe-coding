import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isBlockedPath, normalizePath, onRequest } from '../functions/_middleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function parseRedirects(content) {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const parts = line.split(/\s+/);
      assert.equal(parts.length, 3, `Invalid _redirects rule: ${line}`);
      const [source, destination, statusRaw] = parts;
      return { source, destination, status: Number(statusRaw) };
    });
}

function readIgnoreEntries(filePath) {
  return new Set(
    fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#')),
  );
}

const REQUIRED_VERCEL_IGNORE_ENTRIES = [
  'AGENTS.md',
  'CLAUDE.md',
  'README.md',
  'mcp.json',
  '*.sql',
  'admin/',
  'data/',
  'scripts/',
  'tests/',
  '*.md',
  '.env*',
];

const FORBIDDEN_VERCEL_IGNORE_ENTRIES = [
  'package.json',
  'package-lock.json',
  'vite.config.js',
  'index.html',
  'src/',
  'public/',
];

const REQUIRED_ASSETS_IGNORE_ENTRIES = [
  ...REQUIRED_VERCEL_IGNORE_ENTRIES,
  'functions/',
  'src/',
  'package.json',
  'package-lock.json',
];

const ALLOWED_DIST_EXACT = new Set([
  'index.html',
  '_redirects',
  '_headers',
  '.assetsignore',
  'favicon.svg',
  'icons.svg',
  'dashboard_preview.jpg',
]);

const ALLOWED_DIST_ASSET_RE = /^assets\/[A-Za-z0-9._-]+\.(?:js|css|svg|png|jpe?g|webp|woff2?|map)$/;

const FORBIDDEN_BASENAMES = new Set([
  'agents.md',
  'claude.md',
  'readme.md',
  'mcp.json',
  'package.json',
  'package-lock.json',
  '.oxlintrc.json',
  'vite.config.js',
  '.vercelignore',
]);

const FORBIDDEN_DIRS = new Set([
  'admin',
  'data',
  'scripts',
  'tests',
  'functions',
  'src',
  '.git',
]);

function isForbiddenDistPath(relativePosixPath) {
  const normalized = relativePosixPath.replace(/^\/+/, '');
  const lower = normalized.toLowerCase();
  const segments = lower.split('/').filter(Boolean);

  for (const seg of segments) {
    if (FORBIDDEN_BASENAMES.has(seg)) {
      return true;
    }
    if (seg === '.env' || seg.startsWith('.env.')) {
      return true;
    }
    if (seg.endsWith('.sql') || seg.endsWith('.md')) {
      return true;
    }
    if (FORBIDDEN_DIRS.has(seg)) {
      return true;
    }
  }
  return false;
}

function isAllowedDistPath(relativePosixPath) {
  const normalized = relativePosixPath.replace(/^\/+/, '');
  if (isForbiddenDistPath(normalized)) {
    return false;
  }
  return ALLOWED_DIST_EXACT.has(normalized) || ALLOWED_DIST_ASSET_RE.test(normalized);
}

function walkFiles(rootDir, currentDir = rootDir) {
  const results = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, fullPath).split(path.sep).join('/');
      results.push(rel);
    }
  }
  return results;
}

function scanDistDirectory(dirPath) {
  const files = walkFiles(dirPath);
  const forbiddenHits = files.filter((relPath) => isForbiddenDistPath(relPath));
  const unexpectedHits = files.filter((relPath) => !isAllowedDistPath(relPath));
  return { files, forbiddenHits, unexpectedHits };
}

test('functions/_middleware.js returns 404 without calling next() for CANON §5 internal paths (plain URLs, no query strings, incl. /data/*)', async () => {
  const deniedPaths = [
    '/AGENTS.md',
    '/agents.md',
    '/%41GENTS.md',
    '/%2541GENTS.md',
    '/%252541GENTS.md',
    '/%252525252541GENTS.md',
    '/AGENTS%2Emd',
    '/agents.md/',
    '/AGENTS.MD',
    '/docs/nested/deep/README.md',
    '/CLAUDE.md',
    '/README.md',
    '/vibe-coding-one-prompt-setup.md',
    '/mcp.json',
    '/nested/mcp.json',
    '/.env',
    '/.env.example',
    '/.env.local',
    '/.ENV',
    '/.Env.Production',
    '/%2eenv',
    '/nested/.env.local',
    '/package.json',
    '/package-lock.json',
    '/.oxlintrc.json',
    '/vite.config.js',
    '/.assetsignore',
    '/.vercelignore',
    '/admin',
    '/admin/',
    '/admin/users',
    '/Admin/Panel',
    '//admin//users',
    '/nested/admin/x',
    '/a/b/Admin/',
    '/data',
    '/data/',
    '/data/users.json',
    '/data/export.csv',
    '/DATA/secret',
    '//data//dump.json',
    '/%64ata/secret.json',
    '/%2564ata/secret.json',
    '/nested/data/export.csv',
    '/%2e%2e/data/secret.json',
    '/%5cdata%5cusers.json',
    '/supabase_schema.sql',
    '/test_inventory_schema.sql',
    '/DB.SQL',
    '/db/seed.sql/',
    '/scripts',
    '/scripts/natural_db.js',
    '/Scripts/x',
    '/nested/scripts/x',
    '/x/%53cripts/a.js',
    '/tests',
    '/tests/canon5-allowlist.test.mjs',
    '/nested/tests/x.js',
    '/src',
    '/src/lib/supabase.js',
    '/x/SRC/main.jsx',
    '/functions',
    '/functions/_middleware.js',
    '/deep/er/functions/_middleware.js',
    '/.git',
    '/.git/config',
    '/n/.git/HEAD',
    '/%2e%67it/config',
    '/./AGENTS.md',
    '/public/../AGENTS.md',
    '/%2e%2e/AGENTS.md',
    '/a//b/../../CLAUDE.md',
    '/\\AGENTS.md',
    '/AGENTS.md%00.png',
    '/%00',
    '/%E0%A4%A',
    '/%E0%A4%A.md',
  ];

  for (const reqPath of deniedPaths) {
    assert.equal(reqPath.includes('?'), false, `Probe path must be a plain URL without query string: ${reqPath}`);
    let nextCalled = false;
    const response = await onRequest({
      request: new Request(`https://example.pages.dev${reqPath}`),
      next: async () => {
        nextCalled = true;
        return new Response('OK', { status: 200 });
      },
    });

    assert.equal(nextCalled, false, `next() must NOT be called for ${reqPath}`);
    assert.equal(response.status, 404, `Expected 404 for ${reqPath}, got ${response.status}`);
    assert.equal(
      response.headers.get('Content-Type'),
      'text/plain; charset=utf-8',
      `Expected text/plain content type for ${reqPath}`,
    );
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), 'Not Found');
  }

  // Direct helper parity checks (aligned with normalizePath / isBlockedPath)
  assert.equal(normalizePath('/%2541GENTS.md'), '/agents.md');
  assert.equal(normalizePath('/a//b/../../data/./secret.json'), '/data/secret.json');
  assert.equal(isBlockedPath('/%E0%A4%A'), true);
  assert.equal(isBlockedPath('/nested/data/users.json'), true);
  assert.equal(isBlockedPath('/inventory'), false);
});

test('functions/_middleware.js calls next() and returns 200 on allowed SPA and static routes', async () => {
  const allowedPaths = [
    '/',
    '/index.html',
    '/inventory',
    '/dashboard',
    '/favicon.svg',
    '/icons.svg',
    '/dashboard_preview.jpg',
    '/assets/index-abc.js',
    '/search/100%25',
  ];

  for (const reqPath of allowedPaths) {
    let nextCallCount = 0;
    const response = await onRequest({
      request: new Request(`https://example.pages.dev${reqPath}`),
      next: async () => {
        nextCallCount += 1;
        return new Response(`allowed:${reqPath}`, { status: 200 });
      },
    });

    assert.equal(nextCallCount, 1, `Expected next() once for ${reqPath}`);
    assert.equal(response.status, 200, `Expected 200 for ${reqPath}, got ${response.status}`);
    assert.equal(await response.text(), `allowed:${reqPath}`);
  }
});

test('public/_redirects contains ONLY /* /index.html 200 SPA fallback with zero 404 lines', () => {
  const redirectsPath = path.join(REPO_ROOT, 'public', '_redirects');
  const content = fs.readFileSync(redirectsPath, 'utf8');
  const rules = parseRedirects(content);

  assert.equal(rules.length, 1, 'public/_redirects must contain exactly one rule');
  assert.deepEqual(rules[0], {
    source: '/*',
    destination: '/index.html',
    status: 200,
  });
  assert.equal(
    rules.filter((rule) => rule.status === 404).length,
    0,
    'public/_redirects must contain zero unsupported 404 rules',
  );
});

test('public/_headers defines baseline security headers under /*', () => {
  const headersPath = path.join(REPO_ROOT, 'public', '_headers');
  const content = fs.readFileSync(headersPath, 'utf8');
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  assert.equal(lines[0], '/*', 'public/_headers must start with /* scope');
  assert.match(content, /^\s+X-Content-Type-Options:\s*nosniff$/m);
  assert.match(content, /^\s+X-Frame-Options:\s*DENY$/m);
  assert.match(content, /^\s+Referrer-Policy:\s*strict-origin-when-cross-origin$/m);
  assert.match(
    content,
    /^\s+Permissions-Policy:\s*camera=\(\),\s*microphone=\(\),\s*geolocation=\(\)$/m,
  );
});

test('public/.assetsignore and .vercelignore exclude admin/, data/, and CANON §5 internal files while keeping Vercel build manifests', () => {
  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, '.assetsignore')),
    false,
    'Root .assetsignore must be moved to public/.assetsignore so Vite copies it into dist/',
  );

  const publicAssetsIgnorePath = path.join(REPO_ROOT, 'public', '.assetsignore');
  assert.ok(fs.existsSync(publicAssetsIgnorePath), 'public/.assetsignore must exist');
  const publicAssetsIgnoreEntries = readIgnoreEntries(publicAssetsIgnorePath);
  for (const required of REQUIRED_ASSETS_IGNORE_ENTRIES) {
    assert.ok(
      publicAssetsIgnoreEntries.has(required),
      `public/.assetsignore must exclude ${required}`,
    );
  }
  assert.equal(
    publicAssetsIgnoreEntries.has('_headers'),
    false,
    'public/.assetsignore must not ignore _headers',
  );
  assert.equal(
    publicAssetsIgnoreEntries.has('_redirects'),
    false,
    'public/.assetsignore must not ignore _redirects',
  );

  const vercelIgnorePath = path.join(REPO_ROOT, '.vercelignore');
  assert.ok(fs.existsSync(vercelIgnorePath), '.vercelignore must exist');
  const vercelIgnoreEntries = readIgnoreEntries(vercelIgnorePath);
  for (const required of REQUIRED_VERCEL_IGNORE_ENTRIES) {
    assert.ok(vercelIgnoreEntries.has(required), `.vercelignore must exclude ${required}`);
  }
  for (const mustKeep of FORBIDDEN_VERCEL_IGNORE_ENTRIES) {
    assert.equal(
      vercelIgnoreEntries.has(mustKeep),
      false,
      `.vercelignore must NOT exclude ${mustKeep} required by Vercel source builds`,
    );
  }
});

test('mcp.json keeps template structure with scrubbed placeholders only', () => {
  const mcpPath = path.join(REPO_ROOT, 'mcp.json');
  const raw = fs.readFileSync(mcpPath, 'utf8');
  const parsed = JSON.parse(raw);

  assert.ok(parsed.mcpServers && typeof parsed.mcpServers === 'object');
  assert.ok(parsed.mcpServers.supabase && typeof parsed.mcpServers.supabase === 'object');
  assert.equal(parsed.mcpServers.supabase.command, 'npx');
  assert.ok(Array.isArray(parsed.mcpServers.supabase.args));

  const env = parsed.mcpServers.supabase.env;
  assert.ok(env && typeof env === 'object');
  assert.equal(env.SUPABASE_ACCESS_TOKEN, '<YOUR_SUPABASE_ACCESS_TOKEN>');
  assert.equal(env.SUPABASE_PROJECT_REF, '<YOUR_SUPABASE_PROJECT_REF>');

  // Ensure no Supabase access tokens (sbp_), JWTs (eyJ), or 20-char lowercase alphanumeric project refs remain.
  assert.doesNotMatch(raw, /sbp_/);
  assert.doesNotMatch(raw, /eyJ[A-Za-z0-9_-]+/);

  const twentyCharMatches = raw.match(/\b[a-z0-9]{20}\b/g) || [];
  assert.deepEqual(
    twentyCharMatches,
    [],
    'mcp.json must not contain any 20-char [a-z0-9] Supabase ref',
  );
});

test('dist/ build output passes CANON §5 allowlist and scanner rejects forbidden mutations including admin/ and data/', () => {
  const distDir = path.join(REPO_ROOT, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });
  }

  for (const requiredFile of ['index.html', '_redirects', '_headers', '.assetsignore']) {
    assert.ok(
      fs.existsSync(path.join(distDir, requiredFile)),
      `dist/${requiredFile} must exist after build`,
    );
  }

  const distAssetsIgnoreEntries = readIgnoreEntries(path.join(distDir, '.assetsignore'));
  for (const required of REQUIRED_ASSETS_IGNORE_ENTRIES) {
    assert.ok(
      distAssetsIgnoreEntries.has(required),
      `dist/.assetsignore must exclude ${required}`,
    );
  }

  const { files, forbiddenHits, unexpectedHits } = scanDistDirectory(distDir);
  assert.ok(files.length > 0, 'dist/ must contain built assets');
  assert.deepEqual(forbiddenHits, [], `dist/ contains forbidden files: ${forbiddenHits.join(', ')}`);
  assert.deepEqual(
    unexpectedHits,
    [],
    `dist/ contains files outside allowlist: ${unexpectedHits.join(', ')}`,
  );

  // Simulated mutation check against a temporary directory containing forbidden files (including admin/, data/, nested scripts/, src/).
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canon5-allowlist-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(tmpDir, '.assetsignore'), 'admin/\ndata/\n');
    fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# internal');
    fs.writeFileSync(path.join(tmpDir, 'schema.sql'), 'CREATE TABLE x();');
    fs.writeFileSync(path.join(tmpDir, '.env.production'), 'KEY=val');
    fs.mkdirSync(path.join(tmpDir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'scripts', 'seed.js'), 'console.log(1);');
    fs.mkdirSync(path.join(tmpDir, 'nested', 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'nested', 'scripts', 'deep.js'), 'console.log(2);');
    fs.mkdirSync(path.join(tmpDir, 'admin'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'admin', 'a.js'), 'console.log("admin");');
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'data', 'secret.json'), '{}');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src', 'main.jsx'), 'export {}');

    const expectedForbidden = [
      '.env.production',
      'AGENTS.md',
      'admin/a.js',
      'data/secret.json',
      'nested/scripts/deep.js',
      'schema.sql',
      'scripts/seed.js',
      'src/main.jsx',
    ];

    const mutated = scanDistDirectory(tmpDir);
    assert.deepEqual(
      mutated.forbiddenHits.sort(),
      expectedForbidden,
      'Scanner must reject all injected forbidden files including admin/ and data/',
    );
    assert.deepEqual(
      mutated.unexpectedHits.sort(),
      expectedForbidden,
      'Allowlist must permit index.html and .assetsignore while rejecting all injected forbidden files',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
