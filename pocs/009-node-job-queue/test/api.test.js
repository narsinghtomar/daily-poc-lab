'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi, MAX_BODY_BYTES } = require('../src/api');
const { createEmailProducer } = require('../src/producer');

/** In-memory stand-in for a BullMQ Queue: just enough of add/getJob. */
function fakeQueue() {
  const jobs = new Map();
  let seq = 0;
  return {
    jobs,
    async add(name, data, opts = {}) {
      const id = opts.jobId ?? String(++seq);
      if (!jobs.has(id)) jobs.set(id, { id, name, data, attemptsMade: 0, getState: async () => 'waiting' });
      return jobs.get(id);
    },
    async getJob(id) {
      return jobs.get(id);
    },
  };
}

async function withServer(producer, fn) {
  const server = createApi({ producer, logger: { error() {} } });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const post = (base, body, headers = {}) =>
  fetch(`${base}/emails`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const email = { to: 'user@example.com', subject: 'Welcome', text: 'Hi' };

test('POST /emails enqueues and returns 202 with a location', async () => {
  const queue = fakeQueue();
  await withServer(createEmailProducer(queue), async (base) => {
    const res = await post(base, email);
    assert.equal(res.status, 202);
    const { id } = await res.json();
    assert.equal(res.headers.get('location'), `/emails/${id}`);
    assert.deepEqual(queue.jobs.get(id).data, { ...email, to: [email.to] });

    const status = await fetch(`${base}/emails/${id}`).then((r) => r.json());
    assert.equal(status.state, 'waiting');
  });
});

test('same Idempotency-Key returns the same job', async () => {
  const queue = fakeQueue();
  await withServer(createEmailProducer(queue), async (base) => {
    const headers = { 'idempotency-key': 'signup-0001' };
    const a = await post(base, email, headers).then((r) => r.json());
    const b = await post(base, email, headers).then((r) => r.json());
    assert.equal(a.id, 'email-signup-0001');
    assert.equal(b.id, a.id);
    assert.equal(queue.jobs.size, 1);
  });
});

test('rejects bad input with clear status codes', async () => {
  await withServer(createEmailProducer(fakeQueue()), async (base) => {
    const invalid = await post(base, { to: 'x' });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error, 'validation_failed');

    assert.equal((await post(base, '{not json')).status, 400);
    assert.equal((await post(base, email, { 'idempotency-key': 'a:b' })).status, 400);
    assert.equal((await post(base, email, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await post(base, { ...email, text: 'x'.repeat(MAX_BODY_BYTES) })).status, 413);
    assert.equal((await fetch(`${base}/emails`)).status, 405);
    assert.equal((await fetch(`${base}/emails/missing`)).status, 404);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  });
});

test('returns 503 when the queue is unavailable', async () => {
  const producer = { enqueue: async () => { throw new Error('Connection is closed.'); }, status: async () => null };
  await withServer(producer, async (base) => {
    const res = await post(base, email);
    assert.equal(res.status, 503);
  });
});
