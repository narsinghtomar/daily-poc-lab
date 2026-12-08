'use strict';

/**
 * Round trip through a real Redis: enqueue, process, read the result.
 * Skipped when Redis is not reachable (start it with `yarn redis:up`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Worker, QueueEvents } = require('bullmq');
const { loadConfig } = require('../src/config');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES } = require('../src/queues');
const { createEmailProducer } = require('../src/producer');
const { createEmailWorker } = require('../src/worker');
const { createApi } = require('../src/api');

const { redisUrl } = loadConfig();

async function redisReachable() {
  const probe = createConnection(redisUrl, { role: 'producer' });
  probe.on('error', () => {});
  try {
    await probe.connect();
    return (await probe.ping()) === 'PONG';
  } catch {
    return false;
  } finally {
    probe.disconnect();
  }
}

test('enqueues and processes a job through Redis', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);

  // Unique prefix per run so tests never see each other's keys.
  const prefix = `test-${randomUUID().slice(0, 8)}`;
  const conns = [
    createConnection(redisUrl, { role: 'producer' }),
    createConnection(redisUrl, { role: 'worker' }),
    createConnection(redisUrl, { role: 'worker' }),
  ];
  const [producerConn, workerConn, eventsConn] = conns;
  const name = QUEUE_NAMES.email;
  const queue = createQueue(name, { connection: producerConn, prefix });
  const events = new QueueEvents(name, { connection: eventsConn, prefix });
  const worker = new Worker(name, async (job) => ({ to: job.data.to, ok: true }), {
    connection: workerConn,
    prefix,
  });

  try {
    await events.waitUntilReady();
    const job = await queue.add('welcome', { to: 'user@example.com' });
    const result = await job.waitUntilFinished(events, 5000);
    assert.deepEqual(result, { to: 'user@example.com', ok: true });
    assert.equal(await job.getState(), 'completed');
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await Promise.all(conns.map((c) => c.quit().catch(() => {})));
  }
});

test('POST /emails is processed by the send-email worker', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);

  const prefix = `test-${randomUUID().slice(0, 8)}`;
  const conns = [
    createConnection(redisUrl, { role: 'producer' }),
    createConnection(redisUrl, { role: 'worker' }),
    createConnection(redisUrl, { role: 'worker' }),
  ];
  const [producerConn, workerConn, eventsConn] = conns;
  const queue = createQueue(QUEUE_NAMES.email, { connection: producerConn, prefix });
  const events = new QueueEvents(QUEUE_NAMES.email, { connection: eventsConn, prefix });
  const sent = [];
  const transport = { send: async (msg) => (sent.push(msg), { messageId: '<it@test>' }) };
  const worker = createEmailWorker({ connection: workerConn, prefix, transport, logger: { error() {} } });
  const server = createApi({ producer: createEmailProducer(queue) });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    await events.waitUntilReady();
    const res = await fetch(`${base}/emails`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'it-welcome-1' },
      body: JSON.stringify({ to: 'user@example.com', subject: 'Welcome', text: 'Hi' }),
    });
    assert.equal(res.status, 202);
    const { id } = await res.json();

    const result = await (await queue.getJob(id)).waitUntilFinished(events, 5000);
    assert.deepEqual(result, { messageId: '<it@test>', recipients: 1 });
    assert.equal(sent.length, 1);

    const status = await fetch(`${base}/emails/${id}`).then((r) => r.json());
    assert.equal(status.state, 'completed');
    assert.deepEqual(status.result, result);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await Promise.all(conns.map((c) => c.quit().catch(() => {})));
  }
});
