'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createServer, MAX_BODY_BYTES } = require('../src/server');

async function withServer(ask, fn) {
  const log = { error: () => {} };
  const server = createServer({ ask, info: { chunks: 3 }, log });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const post = (url, body, type = 'application/json') =>
  fetch(url, { method: 'POST', headers: { 'content-type': type }, body });

test('POST /answer returns the answer and passes the trimmed question', async () => {
  let asked;
  const ask = async (q) => ((asked = q), { answered: true, answer: 'A [1].', citations: [{ n: 1 }] });
  await withServer(ask, async (base) => {
    const res = await post(`${base}/answer`, JSON.stringify({ question: '  why?  ' }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { answered: true, answer: 'A [1].', citations: [{ n: 1 }] });
    assert.equal(asked, 'why?');
  });
});

test('a refusal is a 200 with answered false', async () => {
  await withServer(async () => ({ answered: false, reason: 'no_match', citations: [] }), async (base) => {
    const res = await post(`${base}/answer`, JSON.stringify({ question: 'pizza' }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).reason, 'no_match');
  });
});

test('validates method, path, content type, JSON and question', async () => {
  await withServer(async () => ({}), async (base) => {
    const status = async (p) => (await p).status;
    assert.equal(await status(fetch(`${base}/answer`)), 405);
    assert.equal(await status(fetch(`${base}/nope`)), 404);
    assert.equal(await status(post(`${base}/answer`, 'question=x', 'text/plain')), 415);
    assert.equal(await status(post(`${base}/answer`, '{bad')), 400);
    assert.equal(await status(post(`${base}/answer`, JSON.stringify({ question: '' }))), 400);
    assert.equal(await status(post(`${base}/answer`, JSON.stringify({ question: 'x'.repeat(501) }))), 400);
    assert.equal(await status(post(`${base}/answer`, JSON.stringify({ question: 'x'.repeat(MAX_BODY_BYTES) }))), 413);
  });
});

test('GET /health reports index info; unexpected errors become a generic 500', async () => {
  await withServer(async () => { throw new Error('secret detail'); }, async (base) => {
    const health = await fetch(`${base}/health`);
    assert.deepEqual(await health.json(), { ok: true, chunks: 3 });
    const res = await post(`${base}/answer`, JSON.stringify({ question: 'q' }));
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'internal error' });
  });
});
