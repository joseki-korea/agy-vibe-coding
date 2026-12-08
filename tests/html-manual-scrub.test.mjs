import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.SCRUB_ROOT
  ? path.resolve(process.env.SCRUB_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);
const MANUALS = ['안티그래비티-매뉴얼.html', '안티그래비티_바이브코딩_매뉴얼.html'];
const PLACEHOLDER = 'YOUR_SUPABASE_PROJECT_REF';
const ALLOWED_EMAIL_DOMAINS = ['noreply.github.com', 'users.noreply.github.com', 'anthropic.com', 'example.com', 'example.org'];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name !== 'package-lock.json' && (/\.(html|md|json|js|jsx|ts|tsx|mjs|cjs|sql|css)$/i.test(entry.name) || entry.name.startsWith('.env'))) out.push(full);
  }
  return out;
}

const files = walk(ROOT).map((file) => ({
  rel: path.relative(ROOT, file),
  text: fs.readFileSync(file, 'utf8'),
}));

function offenders(pattern) {
  return files.flatMap(({ rel, text }) =>
    text.split('\n').flatMap((line, i) => (pattern.test(line) ? [`${rel}:${i + 1}`] : [])),
  );
}

test('manuals exist, are non-empty and carry the placeholder', () => {
  for (const name of MANUALS) {
    const file = files.find((f) => f.rel === name);
    assert.ok(file, `${name} missing`);
    assert.ok(file.text.length > 0, `${name} empty`);
    assert.ok(file.text.includes(PLACEHOLDER), `${name} lacks ${PLACEHOLDER}`);
  }
});

test('no 20-char host in <ref>.supabase.co', () => {
  assert.deepEqual(offenders(/[a-z0-9]{20}\.supabase\.co/i), []);
});

test('no 20-char id on project_ref / project-ref / SUPABASE_URL / supabase.co lines', () => {
  assert.deepEqual(
    offenders(/(project[_-]ref|SUPABASE_URL|supabase\.co|프로젝트\s*REF).*(?<![a-z0-9])[a-z0-9]{20}(?![a-z0-9])/i),
    [],
  );
});

test('no bare 20-char lowercase alphanumeric id (project ref) in any scanned file', () => {
  assert.deepEqual(offenders(/(^|[^A-Za-z0-9_./+=-])[a-z0-9]{20}($|[^A-Za-z0-9_./+=-])/), []);
});

test('mcp.json (if present) keeps project ref and token as placeholders', () => {
  const mcp = files.find((f) => f.rel === 'mcp.json');
  if (!mcp) return;
  const env = JSON.parse(mcp.text).mcpServers?.supabase?.env ?? {};
  assert.equal(env.SUPABASE_PROJECT_REF, '<YOUR_SUPABASE_PROJECT_REF>');
  assert.match(env.SUPABASE_ACCESS_TOKEN, /^<.*>$/);
});

test('no Supabase secret / PAT / JWT tokens', () => {
  assert.deepEqual(offenders(/sbp_[a-zA-Z0-9]{20,}/), []);
  assert.deepEqual(offenders(/sb_secret_[a-zA-Z0-9_-]{15,}/), []);
  assert.deepEqual(offenders(/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/), []);
});

test('no non-placeholder email addresses', () => {
  const found = files.flatMap(({ rel, text }) =>
    [...text.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g)]
      .filter(([, domain]) => !ALLOWED_EMAIL_DOMAINS.some((d) => domain.toLowerCase() === d || domain.toLowerCase().endsWith(`.${d}`)))
      .map(([addr]) => `${rel}: ${addr.replace(/^[^@]*/, '***')}`),
  );
  assert.deepEqual(found, []);
});
