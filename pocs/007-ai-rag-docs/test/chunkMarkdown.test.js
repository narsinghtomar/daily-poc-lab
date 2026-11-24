'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { chunkMarkdown, chunkDocs, embeddingText, slugify } = require('../src/chunkMarkdown');
const { loadDocs } = require('../src/loadDocs');
const { loadConfig } = require('../src/config');

const doc = (content, id = 'ops/guide.md', title = 'Guide') => ({ id, title, content });

test('one chunk per heading section with heading path and line range', () => {
  const md = [
    '# Guide', //            1
    '', //                   2
    'Intro text.', //        3
    '', //                   4
    '## Deploy', //          5
    'Run deploy.', //        6
    '', //                   7
    '### Canary', //         8
    'Five percent first.', // 9
    '', //                   10
    '## Rollback', //        11
    'Run rollback.', //      12
  ].join('\n');
  const chunks = chunkMarkdown(doc(md));
  assert.deepEqual(
    chunks.map((c) => [c.id, c.headingPath.join(' > '), c.startLine, c.endLine]),
    [
      ['ops/guide.md#guide', 'Guide', 1, 3],
      ['ops/guide.md#deploy', 'Guide > Deploy', 5, 6],
      ['ops/guide.md#canary', 'Guide > Deploy > Canary', 8, 9],
      ['ops/guide.md#rollback', 'Guide > Rollback', 11, 12],
    ],
  );
  assert.equal(chunks[2].level, 3);
  assert.equal(chunks[3].text, 'Run rollback.');
});

test('headings inside fenced code do not start a new section', () => {
  const md = '## Setup\n\n```bash\n# install deps\nyarn\n```\n\nDone.';
  const chunks = chunkMarkdown(doc(md));
  assert.equal(chunks.length, 1);
  assert.match(chunks[0].text, /# install deps/);
});

test('text before the first heading becomes an intro chunk; heading-only sections are dropped', () => {
  const chunks = chunkMarkdown(doc('Preamble.\n\n# Empty\n\n## Real\nBody.'));
  assert.deepEqual(chunks.map((c) => c.anchor), ['intro', 'real']);
  assert.deepEqual(chunks[0].headingPath, []);
});

test('duplicate headings get unique anchors', () => {
  const chunks = chunkMarkdown(doc('## Notes\na\n\n## Notes\nb\n\n## Notes\nc'));
  assert.deepEqual(chunks.map((c) => c.anchor), ['notes', 'notes-1', 'notes-2']);
  assert.equal(new Set(chunks.map((c) => c.id)).size, 3);
});

test('long sections split on paragraph boundaries, then words, within maxChars', () => {
  const para = (ch) => ch.repeat(80);
  const md = `## Big\n\n${para('a')}\n\n${para('b')}\n\n${para('c')}\n\n${'word '.repeat(60)}`;
  const chunks = chunkMarkdown(doc(md), { maxChars: 170 });
  assert.ok(chunks.length >= 3);
  for (const c of chunks) assert.ok(c.chars <= 170, `chunk ${c.id} has ${c.chars} chars`);
  assert.deepEqual(chunks.map((c) => c.part), chunks.map((_, i) => i + 1));
  assert.equal(chunks[0].id, 'ops/guide.md#big~1');
  assert.equal(chunks[0].text, `${para('a')}\n\n${para('b')}`);
  assert.ok(chunks.every((c) => c.parts === chunks.length));
});

test('code fences are never split across paragraphs', () => {
  const md = '## Code\n\n```\nline one\n\nline two\n```';
  const [chunk] = chunkMarkdown(doc(md));
  assert.equal(chunk.text, '```\nline one\n\nline two\n```');
});

test('chunk hashes are deterministic and track content', () => {
  const a = chunkMarkdown(doc('## A\nsame'));
  const b = chunkMarkdown(doc('## A\nsame'));
  const c = chunkMarkdown(doc('## A\nchanged'));
  assert.equal(a[0].hash, b[0].hash);
  assert.notEqual(a[0].hash, c[0].hash);
});

test('embeddingText prefixes the breadcrumb without mutating the chunk', () => {
  const [chunk] = chunkMarkdown(doc('## Deploy\nRun it.'));
  assert.equal(embeddingText(chunk), 'Guide > Deploy\n\nRun it.');
  assert.deepEqual(chunk.headingPath, ['Deploy']);
});

test('slugify follows GitHub-style anchors', () => {
  assert.equal(slugify('How to roll back?'), 'how-to-roll-back');
  assert.equal(slugify('`harbor deploy` flags'), 'harbor-deploy-flags');
});

test('rejects unreasonable chunk sizes', () => {
  assert.throws(() => chunkMarkdown(doc('x'), { maxChars: 10 }), /maxChars/);
});

test('sample corpus chunks cleanly with unique ids and every chunk under the limit', async () => {
  const config = loadConfig({});
  const { docs } = await loadDocs(config.docsDir, config);
  const chunks = chunkDocs(docs, { maxChars: config.chunkMaxChars });
  assert.ok(chunks.length > docs.length, 'expected more chunks than docs');
  assert.equal(new Set(chunks.map((c) => c.id)).size, chunks.length);
  for (const c of chunks) {
    assert.ok(c.chars <= config.chunkMaxChars);
    assert.ok(c.startLine <= c.endLine);
    assert.ok(c.text.trim());
  }
});
