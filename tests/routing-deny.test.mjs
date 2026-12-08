import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const guard = await import(pathToFileURL(path.join(ROOT, 'functions', '[[path]].js')).href);

const SPA = new Response('SPA SHELL', { status: 200 });
const env = { ASSETS: { fetch: async () => SPA.clone() } };

async function status(pathname) {
  const request = new Request(`https://example.com${pathname}`);
  const res = await guard.onRequest({ request, env });
  return res.status;
}

test('final routing config: SPA fallback is the only redirect rule and the guard function sits in front of it', () => {
  const rules = fs
    .readFileSync(path.join(ROOT, 'public', '_redirects'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(rules, ['/* /index.html 200']);
  assert.equal(typeof guard.onRequest, 'function');
  assert.ok(fs.existsSync(path.join(ROOT, 'functions', '[[path]].js')));
});

const DENIED = [
  '/AGENTS.md', '/agents.md', '/CLAUDE.md', '/README.md', '/antigravity-manual-reevaluation.md',
  '/supabase_schema.sql', '/test_inventory_schema.sql', '/.env', '/.env.example', '/.env.local',
  '/scripts/natural_db.js', '/scripts', '/tests/html-manual-scrub.test.mjs', '/admin', '/admin/raw/users.json',
  '/src/lib/supabase.js', '/functions/_middleware.js', '/.git/config',
];

for (const p of DENIED) {
  test(`404 ${p}`, async () => assert.equal(await status(p), 404));
}

test('404 for case, trailing slash, double slash, encoded, nested and traversal variants', async () => {
  const variants = [
    '/%41GENTS.md', '/%61gents.md', '/AGENTS%2Emd', '/agents.md/', '/AGENTS.MD', '/Agents.Md',
    '//AGENTS.md', '///agents.md', '/./AGENTS.md', '/public/../AGENTS.md', '/%2e%2e/AGENTS.md',
    '/%2541GENTS.md', '/docs/nested/deep/README.md', '/a//b/../../CLAUDE.md', '/\\AGENTS.md',
    '/SCRIPTS/natural_db.js', '/Scripts/', '//scripts//natural_db.js', '/%73cripts/natural_db.js',
    '/Tests/foo', '/ADMIN/', '/.ENV', '/.Env.Production', '/%2eenv', '/nested/.env.local',
    '/nested/scripts/a.js', '/nested/tests/x.js', '/nested/admin/x', '/a/b/Admin/', '/x/%53cripts/a.js',
    '/x/SRC/main.jsx', '/deep/er/functions/_middleware.js', '/n/.git/HEAD', '/n//tests//x.js',
    '/schema.SQL', '/db/seed.sql/', '/%2e%67it/config', '/.GIT/HEAD',
  ];
  for (const p of variants) assert.equal(await status(p), 404, p);
});

test('malformed percent-encoding is denied, not passed through', async () => {
  assert.equal(guard.isBlockedPath('/%E0%A4%A.md'), true);
  assert.equal(guard.isBlockedPath('/%E0%A4%A'), true);
  assert.equal(await status('/%E0%A4%A'), 404);
});

test('public and SPA routes still reach the asset layer (200)', async () => {
  for (const p of ['/', '/index.html', '/favicon.svg', '/icons.svg', '/dashboard_preview.jpg', '/inventory', '/assets/index-abc.js']) {
    assert.equal(await status(p), 200, p);
  }
});
