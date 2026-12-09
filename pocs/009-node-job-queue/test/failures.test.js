'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { UnrecoverableError } = require('bullmq');
const { ValidationError } = require('../src/email');
const { TransportError, classifyFailure, toJobError, parseFailedReason } = require('../src/failures');

test('classifies failures into stable codes', () => {
  assert.deepEqual(classifyFailure(new ValidationError(['to is required'])), {
    code: 'invalid_payload',
    retryable: false,
    message: 'Invalid email job: to is required',
  });
  assert.equal(classifyFailure(new TransportError('550 no such user', { permanent: true })).code, 'rejected');
  assert.equal(classifyFailure(new TransportError('421 try later')).code, 'transient');
  assert.equal(classifyFailure(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })).code, 'transient');
  const unknown = classifyFailure(new TypeError('x is undefined'));
  assert.equal(unknown.code, 'unexpected');
  assert.equal(unknown.retryable, true);
});

test('job errors carry the code in the message and keep Retry-After', () => {
  const cause = new TransportError('421 slow down', { retryAfterMs: 5000 });
  const retryable = toJobError(classifyFailure(cause), cause);
  assert.ok(!(retryable instanceof UnrecoverableError));
  assert.equal(retryable.message, 'transient: 421 slow down');
  assert.equal(retryable.retryAfterMs, 5000);

  const permanent = toJobError(classifyFailure(new TransportError('550 gone', { permanent: true })));
  assert.ok(permanent instanceof UnrecoverableError);
  assert.equal(permanent.code, 'rejected');
});

test('parses a stored failedReason back into code and message', () => {
  assert.deepEqual(parseFailedReason('rejected: 550 gone: user unknown'), { code: 'rejected', message: '550 gone: user unknown' });
  assert.deepEqual(parseFailedReason('job stalled more than allowable limit'), {
    code: 'unexpected',
    message: 'job stalled more than allowable limit',
  });
  assert.equal(parseFailedReason(undefined), null);
});
