'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRateLimit, DEFAULT_RATE_LIMITS } = require('../src/rate-limit');
const { QUEUE_NAMES } = require('../src/queues');

test('uses the default limit when no env override is set', () => {
  assert.deepEqual(loadRateLimit(QUEUE_NAMES.email, {}), DEFAULT_RATE_LIMITS[QUEUE_NAMES.email]);
});

test('env vars override max and duration independently', () => {
  assert.deepEqual(loadRateLimit(QUEUE_NAMES.email, { EMAIL_RATE_MAX: '50' }), { max: 50, duration: 1000 });
  assert.deepEqual(
    loadRateLimit(QUEUE_NAMES.email, { EMAIL_RATE_MAX: '2', EMAIL_RATE_DURATION_MS: '60000' }),
    { max: 2, duration: 60000 },
  );
});

test('rejects values that are not positive integers', () => {
  for (const bad of ['0', '-1', '1.5', 'ten', '1e3']) {
    assert.throws(() => loadRateLimit(QUEUE_NAMES.email, { EMAIL_RATE_MAX: bad }), /EMAIL_RATE_MAX must be a positive integer/);
  }
  assert.throws(() => loadRateLimit(QUEUE_NAMES.email, { EMAIL_RATE_DURATION_MS: '0' }), /EMAIL_RATE_DURATION_MS/);
});

test('queues without a consumer have no limit', () => {
  assert.throws(() => loadRateLimit(QUEUE_NAMES.emailDeadLetter, {}), /No rate limit defined/);
});
