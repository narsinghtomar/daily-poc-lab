'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  NO_ANSWER,
  answerQuestion,
  buildPrompt,
  citedNumbers,
  createExtractiveGenerator,
  createHttpGenerator,
  sentences,
} = require('../src/answer');
const { createHashEmbedder } = require('../src/embeddings');
const { buildIndex } = require('../src/vectorStore');
const { createEngine } = require('../src/engine');
const { loadConfig } = require('../src/config');

const chunk = (id, text, extra = {}) => ({
  id,
  docId: id.split('#')[0],
  docTitle: 'Doc',
  headingPath: ['Doc', 'Section'],
  startLine: 3,
  endLine: 6,
  text,
  hash: id,
  ...extra,
});

async function tinyIndex() {
  const embedder = createHashEmbedder({ dims: 256 });
  const chunks = [
    chunk('a.md#rollbacks', 'Rollbacks do not revert database migrations. Plan migrations as expand then contract.'),
    chunk('b.md#paging', 'Pages must be acknowledged within 5 minutes.'),
  ];
  const { store } = await buildIndex(chunks, embedder);
  return { store, embedder };
}

const fixedGenerator = (text) => ({ name: 'fixed', generate: async () => text });

test('citedNumbers reads single and grouped citations', () => {
  assert.deepEqual(citedNumbers('a [2] b [1, 3] c [2]'), [1, 2, 3]);
  assert.deepEqual(citedNumbers('no citations here'), []);
});

test('sentences drops list markers, code fences and tables', () => {
  const text = 'First one. Second `cmd` here.\n\n- bullet item\n- another\n\n```\ncode\n```\n\n| a | b |';
  assert.deepEqual(sentences(text), ['First one.', 'Second cmd here.', 'bullet item', 'another']);
});

test('buildPrompt numbers sources and tells the model how to refuse', () => {
  const { system, user } = buildPrompt('q?', [{ n: 1, chunk: chunk('a.md#x', 'Body text.') }]);
  assert.match(system, new RegExp(NO_ANSWER));
  assert.match(user, /\[1\] a\.md:3-6 \(Doc > Section\)\nBody text\./);
  assert.match(user, /Question: q\?$/);
});

test('answers with citations that map back to the retrieved chunk', async () => {
  const { store, embedder } = await tinyIndex();
  const r = await answerQuestion({
    question: 'do rollbacks revert database migrations',
    store,
    embedder,
    generator: createExtractiveGenerator(),
  });
  assert.equal(r.answered, true);
  assert.match(r.answer, /do not revert database migrations \[1\]\./);
  assert.equal(r.citations[0].id, 'a.md#rollbacks');
  assert.equal(r.citations[0].source, 'a.md:3-6');
});

test('refuses with no_match when nothing clears the min score', async () => {
  const { store, embedder } = await tinyIndex();
  let called = false;
  const generator = { name: 'spy', generate: async () => ((called = true), 'x [1]') };
  const r = await answerQuestion({ question: 'pizza dough recipe', store, embedder, generator, minScore: 0.1 });
  assert.deepEqual([r.answered, r.reason, r.citations], [false, 'no_match', []]);
  assert.equal(called, false, 'generator must not run without sources');
});

test('refuses when the generator says the sources do not cover it', async () => {
  const { store, embedder } = await tinyIndex();
  const r = await answerQuestion({ question: 'rollbacks', store, embedder, generator: fixedGenerator(NO_ANSWER) });
  assert.deepEqual([r.answered, r.reason], [false, 'not_in_sources']);
});

test('refuses answers that are uncited or cite a source that was not retrieved', async () => {
  const { store, embedder } = await tinyIndex();
  for (const text of ['Rollbacks are instant.', 'Rollbacks are instant [7].']) {
    const r = await answerQuestion({ question: 'rollbacks', store, embedder, generator: fixedGenerator(text), topK: 2 });
    assert.deepEqual([r.answered, r.reason], [false, 'uncited'], text);
  }
});

test('rejects an empty question', async () => {
  const { store, embedder } = await tinyIndex();
  await assert.rejects(answerQuestion({ question: '  ', store, embedder, generator: fixedGenerator('') }), /empty/);
});

test('http generator sends a grounded chat request and returns the content', async () => {
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: ' Answer [1]. ' } }] }) };
  };
  const gen = createHttpGenerator({ url: 'http://llm.test/chat', model: 'm', apiKey: 'k', fetchImpl });
  const out = await gen.generate('q?', [{ n: 1, chunk: chunk('a.md#x', 'Body.') }]);
  assert.equal(out, 'Answer [1].');
  assert.equal(sent.init.headers.authorization, 'Bearer k');
  assert.equal(sent.body.temperature, 0);
  assert.deepEqual(sent.body.messages.map((m) => m.role), ['system', 'user']);

  const failing = createHttpGenerator({ url: 'u', model: 'm', fetchImpl: async () => ({ ok: false, status: 503 }) });
  await assert.rejects(failing.generate('q', []), /503/);
  assert.throws(() => createHttpGenerator({ model: 'm' }), /RAG_GEN_URL/);
});

test('engine over the sample handbook answers, cites and refuses', async () => {
  const { ask, info } = await createEngine(loadConfig({}));
  assert.equal(info.generator, 'extractive');

  const migrations = await ask('what happens to database migrations on rollback');
  assert.equal(migrations.answered, true);
  assert.equal(migrations.citations[0].id, 'operations/rollbacks.md#database-migrations');

  const releases = await ask('how many releases does harbor keep');
  assert.match(releases.answer, /last 10 releases/);
  assert.equal(releases.citations[0].source, 'operations/rollbacks.md:7-13');

  const offTopic = await ask('what is the capital of France');
  assert.deepEqual([offTopic.answered, offTopic.reason], [false, 'no_match']);
});
