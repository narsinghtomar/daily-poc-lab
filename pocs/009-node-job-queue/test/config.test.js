'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig, DEFAULT_REDIS_URL, DEFAULT_PREFIX } = require('../src/config');

test('uses defaults when env is empty', () => {
  assert.deepEqual(loadConfig({}), { redisUrl: DEFAULT_REDIS_URL, prefix: DEFAULT_PREFIX });
});

test('reads REDIS_URL and QUEUE_PREFIX', () => {
  const cfg = loadConfig({ REDIS_URL: 'rediss://cache.internal:6380/2', QUEUE_PREFIX: 'jobs-test' });
  assert.equal(cfg.redisUrl, 'rediss://cache.internal:6380/2');
  assert.equal(cfg.prefix, 'jobs-test');
});

test('rejects a malformed or non-redis URL', () => {
  assert.throws(() => loadConfig({ REDIS_URL: 'not a url' }), /not a valid URL/);
  assert.throws(() => loadConfig({ REDIS_URL: 'http://localhost:6379' }), /redis:\/\/ or rediss:\/\//);
});

test('rejects a prefix that would break key naming', () => {
  assert.throws(() => loadConfig({ QUEUE_PREFIX: 'a:b' }), /QUEUE_PREFIX/);
});
