'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createHashEmbedder, createHttpEmbedder, createEmbedder, tokenize } = require('../src/embeddings');
const { cosineSimilarity } = require('../src/vectorStore');
const { loadConfig } = require('../src/config');

const norm = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

test('tokenize lowercases, drops stopwords and strips simple suffixes', () => {
  assert.deepEqual(tokenize('How do Rollbacks work with the Migrations?'), ['rollback', 'work', 'migration']);
});

test('hash embedder is deterministic, normalised and has the configured size', async () => {
  const e = createHashEmbedder({ dims: 64 });
  const [a] = await e.embed(['Roll back the release']);
  const [b] = await e.embed(['Roll back the release']);
  assert.equal(a.length, 64);
  assert.deepEqual(a, b);
  assert.ok(Math.abs(norm(a) - 1) < 1e-6);
  assert.equal(e.model, 'hash-64');
});

test('hash embedder ranks related text above unrelated text', async () => {
  const e = createHashEmbedder();
  const [q, near, far] = await e.embed([
    'database migration rollback',
    'Rollbacks do not revert database migrations.',
    'Pages must be acknowledged within 5 minutes.',
  ]);
  assert.ok(cosineSimilarity(q, near) > cosineSimilarity(q, far));
});

test('empty or stopword-only text embeds to a zero vector instead of NaN', async () => {
  const [v] = await createHashEmbedder({ dims: 32 }).embed(['the and of']);
  assert.ok(v.every((x) => x === 0));
});

test('fit applies IDF so rare terms outweigh terms in every doc, and changes the model name', async () => {
  const e = createHashEmbedder();
  const corpus = ['harbor deploy canary', 'harbor rollback release', 'harbor on-call paging'];
  const [beforeQ] = await e.embed(['harbor rollback']);
  e.fit(corpus);
  assert.match(e.model, /^hash-1024-idf\./);
  const [q, rollback, paging] = await e.embed(['harbor rollback', corpus[1], corpus[2]]);
  assert.notDeepEqual(q, beforeQ);
  assert.ok(cosineSimilarity(q, rollback) > 3 * Math.max(cosineSimilarity(q, paging), 0.01));
});

test('hash embedder rejects tiny dimensions', () => {
  assert.throws(() => createHashEmbedder({ dims: 4 }), /dims/);
});

test('http embedder batches requests, reorders by index, normalises and sends the key', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.authorization, input: body.input, model: body.model });
    const data = body.input.map((t, index) => ({ index, embedding: [t.length, 0, 0] })).reverse();
    return { ok: true, json: async () => ({ data }) };
  };
  const e = createHttpEmbedder({ url: 'https://embed.test/v1', model: 'm1', apiKey: 'k', batchSize: 2, fetchImpl });
  const out = await e.embed(['a', 'bb', 'ccc']);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((c) => c.input), [['a', 'bb'], ['ccc']]);
  assert.equal(calls[0].auth, 'Bearer k');
  assert.equal(calls[0].model, 'm1');
  assert.deepEqual(out.map((v) => [...v]), [[1, 0, 0], [1, 0, 0], [1, 0, 0]]);
  assert.equal(e.dims, 3);
});

test('http embedder surfaces HTTP errors and count mismatches', async () => {
  const failing = createHttpEmbedder({
    url: 'u',
    model: 'm',
    fetchImpl: async () => ({ ok: false, status: 429, text: async () => 'slow down' }),
  });
  await assert.rejects(failing.embed(['x']), /429 slow down/);

  const short = createHttpEmbedder({ url: 'u', model: 'm', fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }) });
  await assert.rejects(short.embed(['x']), /0 vectors for 1 inputs/);
});

test('createEmbedder picks a provider from config and validates it', () => {
  assert.equal(createEmbedder(loadConfig({})).model, 'hash-1024');
  assert.throws(() => createEmbedder(loadConfig({ RAG_EMBED_PROVIDER: 'http' })), /RAG_EMBED_URL/);
  assert.throws(() => createEmbedder(loadConfig({ RAG_EMBED_PROVIDER: 'nope' })), /unknown embed provider/);
});

test('config validates top-k and min score', () => {
  const c = loadConfig({ RAG_TOP_K: '3', RAG_MIN_SCORE: '0.25' });
  assert.equal(c.topK, 3);
  assert.equal(c.minScore, 0.25);
  assert.throws(() => loadConfig({ RAG_MIN_SCORE: '2' }), /RAG_MIN_SCORE/);
  assert.throws(() => loadConfig({ RAG_TOP_K: '0' }), /RAG_TOP_K/);
});
