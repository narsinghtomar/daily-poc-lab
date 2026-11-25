'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { VectorStore, buildIndex, search, cosineSimilarity } = require('../src/vectorStore');
const { createHashEmbedder } = require('../src/embeddings');
const { chunkDocs } = require('../src/chunkMarkdown');
const { loadDocs } = require('../src/loadDocs');
const { loadConfig } = require('../src/config');

const v = (...xs) => Float32Array.from(xs);
const chunk = (id, hash = id) => ({ id, hash, docTitle: 'T', headingPath: ['T'], text: id });

test('cosineSimilarity handles direction, scale and zero vectors', () => {
  assert.equal(cosineSimilarity(v(1, 0), v(1, 0)), 1);
  assert.equal(cosineSimilarity(v(1, 0), v(0, 1)), 0);
  assert.ok(Math.abs(cosineSimilarity(v(1, 1), v(3, 3)) - 1) < 1e-6);
  assert.equal(cosineSimilarity(v(0, 0), v(1, 0)), 0);
  assert.throws(() => cosineSimilarity(v(1), v(1, 2)), /dimension mismatch/);
});

test('VectorStore returns top-k by score, honours minScore and breaks ties by id', () => {
  const s = new VectorStore(2);
  s.add(chunk('b'), v(1, 0));
  s.add(chunk('a'), v(1, 0));
  s.add(chunk('c'), v(0.6, 0.8));
  s.add(chunk('d'), v(0, 1));
  const ids = (r) => r.map((x) => x.chunk.id);
  assert.deepEqual(ids(s.search(v(1, 0), { topK: 3 })), ['a', 'b', 'c']);
  assert.deepEqual(ids(s.search(v(1, 0), { topK: 10, minScore: 0.5 })), ['a', 'b', 'c']);
  assert.deepEqual(ids(s.search(v(1, 0), { topK: 10, minScore: 0.7 })), ['a', 'b']);
  assert.throws(() => s.add(chunk('e'), v(1, 0, 0)), /expected 2 dims/);
});

test('buildIndex re-embeds only chunks whose content hash is new', async () => {
  const base = createHashEmbedder({ dims: 32 });
  let embeddedTexts = 0;
  const embedder = { model: base.model, dims: 32, embed: async (t) => ((embeddedTexts += t.length), base.embed(t)) };

  const first = await buildIndex([chunk('a'), chunk('b')], embedder);
  assert.equal(first.embedded, 2);
  const second = await buildIndex([chunk('a'), chunk('b'), chunk('c')], embedder, { cache: first.cache });
  assert.deepEqual([second.embedded, second.cached, second.store.size], [1, 2, 3]);
  assert.equal(embeddedTexts, 3);
});

test('search over the sample handbook cites the right section and returns nothing off-topic', async () => {
  const config = loadConfig({});
  const { docs } = await loadDocs(config.docsDir, config);
  const embedder = createHashEmbedder();
  const { store } = await buildIndex(chunkDocs(docs, { maxChars: config.chunkMaxChars }), embedder);

  const [top] = await search(store, embedder, 'what happens to database migrations on rollback', { topK: 3 });
  assert.equal(top.chunk.id, 'operations/rollbacks.md#database-migrations');

  const [paging] = await search(store, embedder, 'who gets paged when on-call does not acknowledge', { topK: 1 });
  assert.equal(paging.chunk.id, 'operations/on-call.md#paging-rules');

  assert.deepEqual(await search(store, embedder, 'pizza dough recipe', { minScore: config.minScore }), []);
  await assert.rejects(search(store, embedder, '  '), /empty/);
});
