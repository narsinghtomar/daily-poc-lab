'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { UnrecoverableError } = require('bullmq');
const { createEmailProcessor } = require('../src/worker');

const job = (data) => ({ id: '1', data });

test('sends through the transport and returns the message id', async () => {
  const sent = [];
  const transport = { send: async (msg) => (sent.push(msg), { messageId: '<m1@test>' }) };
  const result = await createEmailProcessor({ transport })(
    job({ to: ['a@example.com'], subject: 'Hi', text: 'Body' }),
  );
  assert.deepEqual(result, { messageId: '<m1@test>', recipients: 1 });
  assert.deepEqual(sent, [{ to: ['a@example.com'], subject: 'Hi', text: 'Body' }]);
});

test('malformed jobs fail without retries', async () => {
  const transport = { send: async () => assert.fail('should not send') };
  await assert.rejects(createEmailProcessor({ transport })(job({ to: 'bad' })), UnrecoverableError);
});

test('transport errors propagate so BullMQ can retry them', async () => {
  const transport = { send: async () => { throw new Error('SMTP 421'); } };
  await assert.rejects(
    createEmailProcessor({ transport })(job({ to: 'a@example.com', subject: 'Hi', text: 'Body' })),
    (err) => err.message === 'SMTP 421' && !(err instanceof UnrecoverableError),
  );
});
