'use strict';

/**
 * Retry then dead-letter, end to end against a real Redis: producer API ->
 * send-email queue -> worker with the real retry policy -> DLQ.
 * Skipped when Redis is not reachable (start it with `yarn redis:up`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { QueueEvents } = require('bullmq');
const { loadConfig } = require('../src/config');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES } = require('../src/queues');
const { createEmailProducer } = require('../src/producer');
const { createEmailWorker } = require('../src/worker');
const { createApi } = require('../src/api');
const { TransportError } = require('../src/failures');
const { RETRY_DEFAULTS } = require('../src/retry');

const { redisUrl } = loadConfig();

// Small base delay keeps the run fast while still exercising real backoff.
const BACKOFF = { baseMs: 40, maxMs: 1000 };
const TOLERANCE_MS = 15;
const quiet = { error() {}, log() {} };
const message = { to: 'user@example.com', subject: 'Welcome', text: 'Hi' };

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

/**
 * Wires the real pieces together under a unique prefix. `outcomes` is the
 * script the transport follows, one entry per attempt: an Error to throw or
 * anything else to succeed. Calls past the end repeat the last entry.
 */
async function setup(t, outcomes) {
  const prefix = `test-${randomUUID().slice(0, 8)}`;
  const conns = [
    createConnection(redisUrl, { role: 'producer' }),
    createConnection(redisUrl, { role: 'producer' }),
    createConnection(redisUrl, { role: 'worker' }),
    createConnection(redisUrl, { role: 'worker' }),
  ];
  const [producerConn, dlqConn, workerConn, eventsConn] = conns;
  const queue = createQueue(QUEUE_NAMES.email, { connection: producerConn, prefix });
  const dlq = createQueue(QUEUE_NAMES.emailDeadLetter, { connection: dlqConn, prefix });
  const events = new QueueEvents(QUEUE_NAMES.email, { connection: eventsConn, prefix });

  const calls = [];
  const transport = {
    async send() {
      const outcome = outcomes[Math.min(calls.length, outcomes.length - 1)];
      calls.push(Date.now());
      if (outcome instanceof Error) throw outcome;
      return { messageId: `<ok-${calls.length}@test>` };
    },
  };
  const worker = createEmailWorker({
    connection: workerConn,
    prefix,
    transport,
    deadLetterQueue: dlq,
    backoff: BACKOFF,
    logger: quiet,
  });
  const server = createApi({ producer: createEmailProducer(queue), logger: quiet });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await worker.close();
    await events.close();
    for (const q of [queue, dlq]) {
      await q.obliterate({ force: true });
      await q.close();
    }
    await Promise.all(conns.map((c) => c.quit().catch(() => {})));
  });

  await events.waitUntilReady();

  async function enqueue(key) {
    const res = await fetch(`${base}/emails`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(message),
    });
    assert.equal(res.status, 202);
    const { id } = await res.json();
    return queue.getJob(id);
  }

  const status = (id) => fetch(`${base}/emails/${id}`).then((r) => r.json());
  return { queue, dlq, events, calls, enqueue, status };
}

test('a job that keeps failing is retried with backoff, then dead-lettered once', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);
  const { dlq, events, calls, enqueue, status } = await setup(t, [new TransportError('421 try later')]);

  const job = await enqueue('retry-dlq-0001');
  await assert.rejects(job.waitUntilFinished(events, 10_000), /^Error: transient: 421 try later$/);

  // Every attempt the policy allows was used, no more.
  const attempts = RETRY_DEFAULTS.attempts;
  assert.equal(calls.length, attempts);

  // Gap after failed attempt n is at least the equal-jitter floor: cap/2, cap = base * 2^(n-1).
  for (let n = 1; n < attempts; n++) {
    const gap = calls[n] - calls[n - 1];
    const floor = (BACKOFF.baseMs * 2 ** (n - 1)) / 2;
    assert.ok(gap >= floor - TOLERANCE_MS, `gap after attempt ${n} was ${gap} ms, floor ${floor} ms`);
  }

  // The source job stays in the failed set with a coded reason.
  const report = await status(job.id);
  assert.equal(report.state, 'failed');
  assert.equal(report.attempts, attempts);
  assert.deepEqual(report.failure, { code: 'transient', message: '421 try later' });

  // Exactly one dead letter, carrying the payload and why it died.
  const dead = await dlq.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
  assert.equal(dead.length, 1);
  assert.equal(dead[0].id, `dlq-${QUEUE_NAMES.email}-${job.id}`);
  assert.equal(dead[0].name, 'transient');
  assert.deepEqual(dead[0].data.data, job.data);
  assert.deepEqual(dead[0].data.failure, { code: 'transient', message: '421 try later', retryable: true });
  assert.equal(dead[0].data.attemptsMade, attempts);
  assert.equal(dead[0].data.maxAttempts, attempts);
  assert.equal(dead[0].data.jobId, job.id);
});

test('a job that recovers before its last attempt completes and is not dead-lettered', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);
  const blip = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  const { dlq, events, calls, enqueue, status } = await setup(t, [blip, blip, 'ok']);

  const job = await enqueue('retry-dlq-0002');
  const result = await job.waitUntilFinished(events, 10_000);

  assert.deepEqual(result, { messageId: '<ok-3@test>', recipients: 1 });
  assert.equal(calls.length, 3);
  const report = await status(job.id);
  assert.equal(report.state, 'completed');
  assert.equal(report.attempts, 3);
  assert.equal(await dlq.count(), 0);
});

test('a permanent rejection skips the remaining attempts and goes straight to the DLQ', async (t) => {
  if (!(await redisReachable())) return t.skip(`Redis not reachable at ${redisUrl}`);
  const { dlq, events, calls, enqueue, status } = await setup(t, [
    new TransportError('550 mailbox unavailable', { permanent: true }),
  ]);

  const job = await enqueue('retry-dlq-0003');
  await assert.rejects(job.waitUntilFinished(events, 10_000), /rejected: 550 mailbox unavailable/);

  assert.equal(calls.length, 1);
  const report = await status(job.id);
  assert.equal(report.state, 'failed');
  assert.equal(report.attempts, 1);
  assert.equal(report.failure.code, 'rejected');

  const dead = await dlq.getJobs(['waiting', 'completed', 'failed']);
  assert.equal(dead.length, 1);
  assert.equal(dead[0].data.failure.retryable, false);
  assert.equal(dead[0].data.attemptsMade, 1);
  assert.equal(dead[0].data.maxAttempts, RETRY_DEFAULTS.attempts);
});
