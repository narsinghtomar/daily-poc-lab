'use strict';

/**
 * Rate limit and graceful close against a real Redis.
 * Skipped when Redis is not reachable (start it with `yarn redis:up`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Worker } = require('bullmq');
const { loadConfig } = require('../src/config');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES } = require('../src/queues');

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

async function setup(t) {
  const prefix = `test-${randomUUID().slice(0, 8)}`;
  const producerConn = createConnection(redisUrl, { role: 'producer' });
  const workerConn = createConnection(redisUrl, { role: 'worker' });
  const queue = createQueue(QUEUE_NAMES.email, { connection: producerConn, prefix });
  t.after(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
    producerConn.disconnect();
    workerConn.disconnect();
  });
  return { prefix, queue, workerConn };
}

test('the limiter caps throughput across all workers on the queue', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);
  const { prefix, queue, workerConn } = await setup(t);
  const otherConn = createConnection(redisUrl, { role: 'worker' });
  t.after(() => otherConn.disconnect());

  const started = [];
  const opts = { prefix, concurrency: 5, limiter: { max: 2, duration: 400 } };
  const process = async () => started.push(Date.now());
  // Two workers with plenty of concurrency: the limit is still 2 per 400 ms in total.
  const workers = [
    new Worker(QUEUE_NAMES.email, process, { ...opts, connection: workerConn }),
    new Worker(QUEUE_NAMES.email, process, { ...opts, connection: otherConn }),
  ];
  t.after(() => Promise.all(workers.map((w) => w.close())));

  await queue.addBulk(Array.from({ length: 6 }, (_, i) => ({ name: 'send', data: { i } })));
  while (started.length < 6) await new Promise((r) => setTimeout(r, 25));

  started.sort((a, b) => a - b);
  // 6 jobs at 2 per window need at least two full windows after the first.
  assert.ok(started[5] - started[0] >= 2 * 400 - 50, `took only ${started[5] - started[0]} ms`);
  for (let i = 2; i < started.length; i++) {
    assert.ok(started[i] - started[i - 2] >= 400 - 50, `jobs ${i - 2} and ${i} ran in the same window`);
  }
});

test('worker.close() waits for the active job to finish', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);
  const { prefix, queue, workerConn } = await setup(t);

  let markStarted;
  const jobStarted = new Promise((r) => (markStarted = r));
  const worker = new Worker(
    QUEUE_NAMES.email,
    async () => {
      markStarted();
      await new Promise((r) => setTimeout(r, 200));
      return 'done';
    },
    { connection: workerConn, prefix },
  );

  const job = await queue.add('send', { slow: true });
  await jobStarted;
  await worker.close();

  assert.equal(await queue.getJobState(job.id), 'completed');
  assert.equal((await queue.getJob(job.id)).returnvalue, 'done');
});
