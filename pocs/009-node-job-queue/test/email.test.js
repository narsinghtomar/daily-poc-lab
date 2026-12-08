'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEmailJob, isValidIdempotencyKey, ValidationError, MAX_RECIPIENTS } = require('../src/email');

const valid = { to: 'User@Example.com', subject: ' Welcome ', text: 'Hello there' };

test('normalises a valid payload and drops unknown fields', () => {
  assert.deepEqual(parseEmailJob({ ...valid, admin: true }), {
    to: ['user@example.com'],
    subject: 'Welcome',
    text: 'Hello there',
  });
});

test('accepts a list of recipients and removes duplicates', () => {
  const job = parseEmailJob({ ...valid, to: ['a@example.com', 'A@example.com', 'b@example.com'] });
  assert.deepEqual(job.to, ['a@example.com', 'b@example.com']);
});

test('collects every validation error', () => {
  assert.throws(
    () => parseEmailJob({ to: 'nope', subject: '', text: '' }),
    (err) => err instanceof ValidationError && err.details.length === 3,
  );
});

test('rejects non-objects, header injection and too many recipients', () => {
  assert.throws(() => parseEmailJob(null), ValidationError);
  assert.throws(() => parseEmailJob([valid]), ValidationError);
  assert.throws(() => parseEmailJob({ ...valid, subject: 'Hi\r\nBcc: x@example.com' }), /line breaks/);
  const many = Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => `u${i}@example.com`);
  assert.throws(() => parseEmailJob({ ...valid, to: many }), /recipients/);
});

test('idempotency keys are bounded and safe for job ids', () => {
  assert.ok(isValidIdempotencyKey('order-1234_abcd'));
  assert.ok(!isValidIdempotencyKey('short'));
  assert.ok(!isValidIdempotencyKey('has:colon:inside'));
  assert.ok(!isValidIdempotencyKey(undefined));
});
