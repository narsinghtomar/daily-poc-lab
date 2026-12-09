'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { UnrecoverableError } = require('bullmq');
const { createEmailProcessor } = require('../src/worker');
const { TransportError } = require('../src/failures');

const valid = { to: ['a@example.com'], subject: 'Hi', text: 'Body' };
const job = (data, { attemptsMade = 0, attempts = 3 } = {}) => ({
  id: '42',
  name: 'send',
  queueName: 'send-email',
  data,
  attemptsMade,
  opts: { attempts },
  timestamp: 1_000,
});

function fakeDlq() {
  const added = [];
  return { added, add: async (name, data, opts) => (added.push({ name, data, opts }), { id: opts.jobId }) };
}

const quiet = { error() {} };
const failing = (err) => ({ send: async () => { throw err; } });

test('sends through the transport and returns the message id', async () => {
  const sent = [];
  const transport = { send: async (msg) => (sent.push(msg), { messageId: '<m1@test>' }) };
  const dlq = fakeDlq();
  const result = await createEmailProcessor({ transport, deadLetterQueue: dlq })(job(valid));
  assert.deepEqual(result, { messageId: '<m1@test>', recipients: 1 });
  assert.deepEqual(sent, [valid]);
  assert.equal(dlq.added.length, 0);
});

test('malformed jobs fail without retries and are dead-lettered', async () => {
  const transport = { send: async () => assert.fail('should not send') };
  const dlq = fakeDlq();
  await assert.rejects(
    createEmailProcessor({ transport, deadLetterQueue: dlq })(job({ to: 'bad' })),
    (err) => err instanceof UnrecoverableError && err.message.startsWith('invalid_payload: '),
  );
  assert.equal(dlq.added.length, 1);
  assert.equal(dlq.added[0].data.failure.code, 'invalid_payload');
});

test('transient errors are retried and not dead-lettered before the last attempt', async () => {
  const dlq = fakeDlq();
  const process = createEmailProcessor({ transport: failing(new TransportError('421 busy')), deadLetterQueue: dlq });
  await assert.rejects(
    process(job(valid, { attemptsMade: 0 })),
    (err) => !(err instanceof UnrecoverableError) && err.message === 'transient: 421 busy',
  );
  assert.equal(dlq.added.length, 0);
});

test('the last failed attempt is dead-lettered with its failure reason', async () => {
  const dlq = fakeDlq();
  const process = createEmailProcessor({ transport: failing(new TransportError('421 busy')), deadLetterQueue: dlq });
  await assert.rejects(process(job(valid, { attemptsMade: 2, attempts: 3 })), /transient/);
  assert.equal(dlq.added.length, 1);
  const { name, data, opts } = dlq.added[0];
  assert.equal(name, 'transient');
  assert.equal(opts.jobId, 'dlq-send-email-42');
  assert.equal(data.jobId, '42');
  assert.equal(data.attemptsMade, 3);
  assert.equal(data.maxAttempts, 3);
  assert.deepEqual(data.data, valid);
  assert.deepEqual(data.failure, { code: 'transient', message: '421 busy', retryable: true });
});

test('a permanent provider rejection skips retries and is dead-lettered at once', async () => {
  const dlq = fakeDlq();
  const err = new TransportError('550 mailbox unavailable', { permanent: true });
  await assert.rejects(createEmailProcessor({ transport: failing(err), deadLetterQueue: dlq })(job(valid)), UnrecoverableError);
  assert.equal(dlq.added[0].data.failure.code, 'rejected');
});

test('a DLQ write failure is logged and the original error still surfaces', async () => {
  const logged = [];
  const deadLetterQueue = { add: async () => { throw new Error('redis down'); } };
  const process = createEmailProcessor({
    transport: failing(new TransportError('550 gone', { permanent: true })),
    deadLetterQueue,
    logger: { error: (m) => logged.push(m) },
  });
  await assert.rejects(process(job(valid)), /rejected: 550 gone/);
  assert.match(logged[0], /could not dead-letter job 42: redis down/);
});

test('works without a DLQ configured', async () => {
  const process = createEmailProcessor({ transport: failing(new Error('boom')), logger: quiet });
  await assert.rejects(process(job(valid, { attemptsMade: 2 })), /unexpected: boom/);
});
