import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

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

function redirectPatternToRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function resolveRedirect(rules, requestPath) {
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    if (redirectPatternToRegex(rule.source).test(requestPath)) {
      return { ...rule, index: i };
    }
  }
  return null;
}

const FORBIDDEN_BASENAMES = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'README.md',
  'mcp.json',
  'package.json',
  'package-lock.json',
]);

const FORBIDDEN_DIR_PREFIXES = ['scripts/', 'tests/'];

function isForbiddenDistPath(relativePosixPath) {
  const normalized = relativePosixPath.replace(/^\/+/, '');
  const base = path.posix.basename(normalized);

  if (FORBIDDEN_BASENAMES.has(base)) {
    return true;
  }
  if (base === '.env' || base.startsWith('.env.')) {
    return true;
  }
  if (base.endsWith('.sql') || base.endsWith('.md')) {
    return true;
  }
  for (const prefix of FORBIDDEN_DIR_PREFIXES) {
    if (normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)) {
      return true;
    }
  }
  return false;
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
  return { files, forbiddenHits };
}

test('public/_redirects denies CANON §5 internal paths with 404 before SPA fallback', () => {
  const redirectsPath = path.join(REPO_ROOT, 'public', '_redirects');
  const content = fs.readFileSync(redirectsPath, 'utf8');
  const rules = parseRedirects(content);

  assert.ok(rules.length > 1, 'Expected explicit deny rules plus SPA fallback');

  const spaIndex = rules.findIndex(
    (r) => r.source === '/*' && r.destination === '/index.html' && r.status === 200,
  );
  assert.equal(spaIndex, rules.length - 1, 'SPA fallback /* /index.html 200 must be the final rule');

  const deniedPaths = [
    '/AGENTS.md',
    '/CLAUDE.md',
    '/README.md',
    '/mcp.json',
    '/.env',
    '/.env.local',
    '/package.json',
    '/package-lock.json',
    '/admin',
    '/admin/users',
    '/supabase_schema.sql',
    '/test_inventory_schema.sql',
    '/scripts/natural_db.js',
    '/tests/canon5-allowlist.test.mjs',
  ];

  for (const reqPath of deniedPaths) {
    const match = resolveRedirect(rules, reqPath);
    assert.ok(match, `Expected a matching rule for ${reqPath}`);
    assert.equal(match.status, 404, `Expected 404 for ${reqPath}, got ${match.status}`);
    assert.equal(match.destination, '/404.html', `Expected /404.html destination for ${reqPath}`);
    assert.ok(match.index < spaIndex, `Rule for ${reqPath} must precede SPA fallback`);
  }

  for (const appPath of ['/', '/inventory']) {
    const match = resolveRedirect(rules, appPath);
    assert.ok(match, `Expected SPA fallback match for ${appPath}`);
    assert.equal(match.destination, '/index.html', `Expected /index.html for ${appPath}`);
    assert.equal(match.status, 200, `Expected 200 for ${appPath}`);
  }
});

test('public/_headers defines baseline security headers under /*', () => {
  const headersPath = path.join(REPO_ROOT, 'public', '_headers');
  const content = fs.readFileSync(headersPath, 'utf8');
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  assert.equal(lines[0], '/*', 'public/_headers must start with /* scope');
  assert.match(content, /^\s+X-Content-Type-Options:\s*nosniff$/m);
  assert.match(content, /^\s+X-Frame-Options:\s*DENY$/m);
  assert.match(content, /^\s+Referrer-Policy:\s*strict-origin-when-cross-origin$/m);
  assert.match(
    content,
    /^\s+Permissions-Policy:\s*camera=\(\),\s*microphone=\(\),\s*geolocation=\(\)$/m,
  );
});

test('.assetsignore and .vercelignore exclude CANON §5 internal files', () => {
  const requiredEntries = [
    'AGENTS.md',
    'CLAUDE.md',
    'README.md',
    'mcp.json',
    '*.sql',
    'scripts/',
    'tests/',
    '*.md',
    '.env*',
    'package.json',
    'package-lock.json',
  ];

  for (const filename of ['.assetsignore', '.vercelignore']) {
    const filePath = path.join(REPO_ROOT, filename);
    assert.ok(fs.existsSync(filePath), `${filename} must exist`);
    const entries = new Set(
      fs
        .readFileSync(filePath, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#')),
    );
    for (const required of requiredEntries) {
      assert.ok(entries.has(required), `${filename} must exclude ${required}`);
    }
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

  // Ensure no Supabase access tokens (sbp_), JWTs (eyJ), or 20-char lowercase project refs remain.
  assert.doesNotMatch(raw, /sbp_/);
  assert.doesNotMatch(raw, /eyJ[A-Za-z0-9_-]+/);

  const allowedWords = new Set();
  const twentyCharMatches = raw.match(/\b[a-z]{20}\b/g) || [];
  const suspiciousRefs = twentyCharMatches.filter((word) => !allowedWords.has(word));
  assert.deepEqual(suspiciousRefs, [], 'mcp.json must not contain any 20-char lowercase Supabase ref');
});

test('dist/ build output passes CANON §5 allowlist and scanner rejects forbidden mutations', () => {
  const distDir = path.join(REPO_ROOT, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });
  }

  for (const requiredFile of ['index.html', '_redirects', '_headers']) {
    assert.ok(
      fs.existsSync(path.join(distDir, requiredFile)),
      `dist/${requiredFile} must exist after build`,
    );
  }

  const { files, forbiddenHits } = scanDistDirectory(distDir);
  assert.ok(files.length > 0, 'dist/ must contain built assets');
  assert.deepEqual(forbiddenHits, [], `dist/ contains forbidden files: ${forbiddenHits.join(', ')}`);

  // Simulated mutation check against a temporary directory containing forbidden files.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canon5-allowlist-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# internal');
    fs.writeFileSync(path.join(tmpDir, 'schema.sql'), 'CREATE TABLE x();');
    fs.writeFileSync(path.join(tmpDir, '.env.production'), 'KEY=val');
    fs.mkdirSync(path.join(tmpDir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'scripts', 'seed.js'), 'console.log(1);');

    const mutated = scanDistDirectory(tmpDir);
    assert.deepEqual(
      mutated.forbiddenHits.sort(),
      ['.env.production', 'AGENTS.md', 'schema.sql', 'scripts/seed.js'],
      'Scanner must reject all injected forbidden files',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
