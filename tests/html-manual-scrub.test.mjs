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
const ALLOWED_EMAIL_DOMAINS = [
  'noreply.github.com',
  'users.noreply.github.com',
  'anthropic.com',
  'example.com',
  'example.org',
];
const ALLOWED_SUPABASE_HOSTS = new Set([
  '<your_supabase_project_ref>',
  '&lt;your_supabase_project_ref&gt;',
  'your-project-ref',
  'project-ref',
  '<ref>',
]);

const SUPABASE_HOST_RE = /(?<![A-Za-z0-9-])([A-Za-z0-9<>;&_-]+)\.supabase\.co(?![A-Za-z0-9-])/gi;
const REF_CONTEXT_RE =
  /(project[_-]ref|SUPABASE_URL|supabase\.co|프로젝트\s*REF).*(?<![A-Za-z0-9])[a-z0-9]{20}(?![A-Za-z0-9])/i;
const BARE_REF_RE = /(?<![A-Za-z0-9])[a-z0-9]{20}(?![A-Za-z0-9])/;
const SBP_TOKEN_RE = /sbp_[a-zA-Z0-9]{20,}/;
const SB_SECRET_RE = /sb_secret_[a-zA-Z0-9_-]{15,}/;
const JWT_RE = /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (
      entry.name !== 'package-lock.json' &&
      (/\.(html|md|json|js|jsx|ts|tsx|mjs|cjs|sql|css|txt|ya?ml|toml)$/i.test(entry.name) ||
        entry.name.startsWith('.env'))
    ) {
      out.push(full);
    }
  }
  return out;
}

const files = walk(ROOT).map((file) => ({
  rel: path.relative(ROOT, file),
  text: fs.readFileSync(file, 'utf8'),
}));

function offendersIn(fileList, pattern) {
  return fileList.flatMap(({ rel, text }) =>
    text.split('\n').flatMap((line, i) => (pattern.test(line) ? [`${rel}:${i + 1}`] : [])),
  );
}

function supabaseHostOffendersIn(fileList) {
  return fileList.flatMap(({ rel, text }) =>
    text.split('\n').flatMap((line, i) => {
      const hits = [];
      for (const match of line.matchAll(SUPABASE_HOST_RE)) {
        const host = match[1].toLowerCase();
        if (!ALLOWED_SUPABASE_HOSTS.has(host)) {
          hits.push(`${rel}:${i + 1} (${match[0]})`);
        }
      }
      return hits;
    }),
  );
}

function emailOffendersIn(fileList) {
  return fileList.flatMap(({ rel, text }) =>
    [...text.matchAll(EMAIL_RE)]
      .filter(
        ([, domain]) =>
          !ALLOWED_EMAIL_DOMAINS.some(
            (d) => domain.toLowerCase() === d || domain.toLowerCase().endsWith(`.${d}`),
          ),
      )
      .map(([addr]) => `${rel}: ${addr.replace(/^[^@]*/, '***')}`),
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

test('no non-placeholder *.supabase.co host in any scanned file', () => {
  assert.deepEqual(supabaseHostOffendersIn(files), []);
});

test('no 20-char id on project_ref / project-ref / SUPABASE_URL / supabase.co / 프로젝트REF lines', () => {
  assert.deepEqual(offendersIn(files, REF_CONTEXT_RE), []);
});

test('no 20-char lowercase alphanumeric project ref anywhere in scanned files (incl. brackets/punctuation)', () => {
  assert.deepEqual(offendersIn(files, BARE_REF_RE), []);
});

test('mcp.json (if present) keeps project ref and token as placeholders', () => {
  const mcp = files.find((f) => f.rel === 'mcp.json');
  if (!mcp) return;
  const env = JSON.parse(mcp.text).mcpServers?.supabase?.env ?? {};
  assert.equal(env.SUPABASE_PROJECT_REF, '<YOUR_SUPABASE_PROJECT_REF>');
  assert.match(env.SUPABASE_ACCESS_TOKEN, /^<.*>$/);
});

test('no Supabase secret / PAT / JWT tokens', () => {
  assert.deepEqual(offendersIn(files, SBP_TOKEN_RE), []);
  assert.deepEqual(offendersIn(files, SB_SECRET_RE), []);
  assert.deepEqual(offendersIn(files, JWT_RE), []);
});

test('no non-placeholder email addresses', () => {
  assert.deepEqual(emailOffendersIn(files), []);
});

test('scanner catches synthetic Supabase project refs, *.supabase.co URLs, bracketed refs, tokens and emails', () => {
  const fakeRef = `${'abcde12345'}${'fghij67890'}`;
  const fakeSbp = `${'sbp_'}${'a1b2c3d4e5'}${'f6g7h8i9j0'}`;
  const fakeSecret = `${'sb_secret_'}${'a1b2c3d4e5f6g7h8'}`;
  const fakeJwt = `${'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'}.${'eyJyb2xlIjoiYW5vbiJ9'}.${'sig12345'}`;

  const cases = [
    { rel: 'manual.html', text: `VITE_SUPABASE_URL=https://${fakeRef}.supabase.co` },
    { rel: 'manual.html', text: `- 프로젝트REF: [예: ${fakeRef}]` },
    { rel: 'config.txt', text: `project_ref=${fakeRef}` },
    { rel: 'bracket.md', text: `[${fakeRef}]` },
  ];

  assert.equal(supabaseHostOffendersIn([cases[0]]).length, 1);
  assert.equal(
    supabaseHostOffendersIn([{ rel: 'env.txt', text: `https://${'live-prod-app'}.${'supabase.co'}` }]).length,
    1,
  );
  assert.equal(
    supabaseHostOffendersIn([
      {
        rel: 'ok.html',
        text: 'https://&lt;YOUR_SUPABASE_PROJECT_REF&gt;.supabase.co\nhttps://your-project-ref.supabase.co\nhttps://mcp.supabase.com/mcp',
      },
    ]).length,
    0,
  );

  for (const c of cases) {
    assert.equal(offendersIn([c], BARE_REF_RE).length, 1, `BARE_REF_RE must catch ${c.text}`);
  }
  assert.equal(offendersIn([cases[0]], REF_CONTEXT_RE).length, 1);
  assert.equal(offendersIn([cases[1]], REF_CONTEXT_RE).length, 1);
  assert.equal(offendersIn([cases[2]], REF_CONTEXT_RE).length, 1);
  assert.equal(offendersIn([{ rel: 'tok.txt', text: fakeSbp }], SBP_TOKEN_RE).length, 1);
  assert.equal(offendersIn([{ rel: 'sec.txt', text: fakeSecret }], SB_SECRET_RE).length, 1);
  assert.equal(offendersIn([{ rel: 'jwt.txt', text: fakeJwt }], JWT_RE).length, 1);
  assert.equal(emailOffendersIn([{ rel: 'mail.txt', text: `user@${'personal-domain.io'}` }]).length, 1);
});
