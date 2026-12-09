'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES, DEFAULT_JOB_OPTIONS, JOB_OPTIONS } = require('../src/queues');

test('worker connections retry blocking calls forever', () => {
  const conn = createConnection('redis://localhost:6379', { role: 'worker' });
  assert.equal(conn.options.maxRetriesPerRequest, null);
  assert.equal(conn.options.enableOfflineQueue, true);
  conn.disconnect();
});

test('producer connections fail fast', () => {
  const conn = createConnection('redis://localhost:6379', { role: 'producer' });
  assert.equal(conn.options.maxRetriesPerRequest, 3);
  assert.equal(conn.options.enableOfflineQueue, false);
  conn.disconnect();
});

test('unknown role is rejected', () => {
  assert.throws(() => createConnection('redis://localhost:6379', { role: 'admin' }), /Unknown connection role/);
});

test('only known queues can be created', () => {
  assert.throws(() => createQueue('typo-queue', { connection: {}, prefix: 'x' }), /Unknown queue/);
  assert.equal(QUEUE_NAMES.email, 'send-email');
  assert.ok(DEFAULT_JOB_OPTIONS.removeOnComplete.count > 0);
  assert.equal(JOB_OPTIONS[QUEUE_NAMES.email].attempts, 5);
  assert.equal(JOB_OPTIONS[QUEUE_NAMES.emailDeadLetter].removeOnComplete, false);
});
