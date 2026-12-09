'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeBackoff, createBackoffStrategy, retryJobOptions, isFinalAttempt, BACKOFF_TYPE } = require('../src/retry');

test('backoff doubles per attempt within the jitter window', () => {
  const low = { baseMs: 1000, random: () => 0 };
  const high = { baseMs: 1000, random: () => 0.999999 };
  assert.deepEqual([1, 2, 3, 4].map((n) => computeBackoff(n, low)), [500, 1000, 2000, 4000]);
  assert.deepEqual([1, 2, 3, 4].map((n) => computeBackoff(n, high)), [999, 1999, 3999, 7999]);
});

test('backoff is capped and never overflows', () => {
  const opts = { baseMs: 1000, maxMs: 10_000, random: () => 1 };
  assert.equal(computeBackoff(10, opts), 10_000);
  assert.equal(computeBackoff(10_000, opts), 10_000);
  assert.ok(Number.isFinite(computeBackoff(10_000, { random: () => 1 })));
});

test('strategy honours a longer Retry-After, capped at maxMs', () => {
  const strategy = createBackoffStrategy({ baseMs: 1000, maxMs: 60_000, random: () => 0 });
  assert.equal(strategy(1, BACKOFF_TYPE, new Error('x')), 500);
  assert.equal(strategy(1, BACKOFF_TYPE, Object.assign(new Error('x'), { retryAfterMs: 30_000 })), 30_000);
  assert.equal(strategy(1, BACKOFF_TYPE, Object.assign(new Error('x'), { retryAfterMs: 9e9 })), 60_000);
});

test('job options and final attempt detection', () => {
  assert.deepEqual(retryJobOptions(3), { attempts: 3, backoff: { type: BACKOFF_TYPE } });
  assert.equal(isFinalAttempt({ attemptsMade: 0, opts: { attempts: 3 } }), false);
  assert.equal(isFinalAttempt({ attemptsMade: 2, opts: { attempts: 3 } }), true);
  assert.equal(isFinalAttempt({ attemptsMade: 0, opts: {} }), true);
});
