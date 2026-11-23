'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadDocs, extractTitle } = require('../src/loadDocs');
const { loadConfig } = require('../src/config');

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-docs-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return dir;
}

test('loads nested markdown files with stable POSIX ids in sorted order', async () => {
  const dir = fixture({
    'b.md': '# B\n\nbody',
    'nested/a.markdown': '# A\n\nbody',
    'notes.txt': 'ignored',
    '.hidden/c.md': '# hidden',
  });
  const { docs } = await loadDocs(dir);
  assert.deepEqual(docs.map((d) => d.id), ['b.md', 'nested/a.markdown']);
});

test('normalises CRLF and hashes content deterministically', async () => {
  const dir = fixture({ 'a.md': '# Title\r\n\r\nline\r\n', 'b.md': '# Title\n\nline\n' });
  const { docs } = await loadDocs(dir);
  assert.equal(docs[0].content, '# Title\n\nline\n');
  assert.equal(docs[0].hash, docs[1].hash);
});

test('skips empty and oversized files and reports why', async () => {
  const dir = fixture({ 'empty.md': '  \n', 'big.md': `# Big\n${'x'.repeat(200)}`, 'ok.md': '# Ok' });
  const { docs, skipped } = await loadDocs(dir, { maxFileBytes: 100 });
  assert.deepEqual(docs.map((d) => d.id), ['ok.md']);
  assert.deepEqual(skipped.map((s) => s.id).sort(), ['big.md', 'empty.md']);
});

test('extractTitle ignores headings inside fenced code and falls back to file name', () => {
  assert.equal(extractTitle('```bash\n# not a title\n```\n# Real ##\n', 'x.md'), 'Real');
  assert.equal(extractTitle('## Only h2\n', 'docs/rollbacks.md'), 'rollbacks');
});

test('sample corpus loads with a title for every doc', async () => {
  const config = loadConfig({});
  const { docs, skipped } = await loadDocs(config.docsDir, config);
  assert.ok(docs.length >= 8, `expected at least 8 sample docs, got ${docs.length}`);
  assert.equal(skipped.length, 0);
  for (const d of docs) assert.ok(d.title && d.title !== path.basename(d.id, '.md'), `missing h1 in ${d.id}`);
});

test('config rejects invalid size limits', () => {
  assert.throws(() => loadConfig({ RAG_MAX_FILE_BYTES: '-1' }), /positive integer/);
  assert.equal(loadConfig({ RAG_MAX_FILE_BYTES: '1024' }).maxFileBytes, 1024);
});
