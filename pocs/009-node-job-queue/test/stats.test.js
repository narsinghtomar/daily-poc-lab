'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { loadConfig } = require('../src/config');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES } = require('../src/queues');
const { collectQueueStats, evaluateHealth, DEFAULT_THRESHOLDS } = require('../src/stats');

const healthy = { backlog: 0, oldestWaitMs: 0, deadLetters: 0 };

test('a quiet queue is healthy', () => {
  assert.deepEqual(evaluateHealth(healthy), { healthy: true, alerts: [] });
});

test('flags backlog, queue latency and dead letters', () => {
  const stats = { backlog: 1001, oldestWaitMs: DEFAULT_THRESHOLDS.maxOldestWaitMs + 1, deadLetters: 2 };
  const { healthy: ok, alerts } = evaluateHealth(stats);
  assert.equal(ok, false);
  assert.deepEqual(alerts.map((a) => a.code), ['backlog_high', 'queue_latency_high', 'dead_letters']);
});

test('thresholds are inclusive limits and can be overridden', () => {
  assert.equal(evaluateHealth({ ...healthy, backlog: 1000 }).healthy, true);
  assert.equal(evaluateHealth({ ...healthy, backlog: 11 }, { maxBacklog: 10 }).healthy, false);
  assert.equal(evaluateHealth({ ...healthy, deadLetters: 3 }, { maxDeadLetters: 5 }).healthy, true);
});

async function redisReachable(redisUrl) {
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

test('collects counts, backlog, oldest wait and DLQ size from Redis', async (t) => {
  const { redisUrl } = loadConfig();
  if (!(await redisReachable(redisUrl))) return t.skip(`Redis not reachable at ${redisUrl}`);

  const prefix = `test-${randomUUID().slice(0, 8)}`;
  const conn = createConnection(redisUrl, { role: 'producer' });
  const queue = createQueue(QUEUE_NAMES.email, { connection: conn, prefix });
  const dlq = createQueue(QUEUE_NAMES.emailDeadLetter, { connection: conn, prefix });
  try {
    const t0 = Date.now();
    await queue.add('send', { n: 1 }, { timestamp: t0 - 60_000 });
    await queue.add('send', { n: 2 }, { timestamp: t0 - 1_000 });
    await queue.add('send', { n: 3 }, { delay: 60_000 });
    await dlq.add('rejected', { jobId: 'x' });

    const stats = await collectQueueStats({ queue, deadLetterQueue: dlq, now: t0 });
    assert.equal(stats.queue, QUEUE_NAMES.email);
    assert.equal(stats.counts.waiting, 2);
    assert.equal(stats.counts.delayed, 1);
    assert.equal(stats.backlog, 3);
    assert.equal(stats.oldestWaitMs, 60_000);
    assert.equal(stats.deadLetters, 1);
    assert.deepEqual(evaluateHealth(stats).alerts.map((a) => a.code), ['dead_letters']);
  } finally {
    await queue.obliterate({ force: true });
    await dlq.obliterate({ force: true });
    await queue.close();
    await dlq.close();
    await conn.quit();
  }
});
