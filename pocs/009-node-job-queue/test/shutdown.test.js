'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createShutdown, onTerminationSignals } = require('../src/shutdown');

const quiet = { log() {}, error() {} };

function harness(steps, opts = {}) {
  const exits = [];
  const shutdown = createShutdown({ steps, logger: quiet, exit: (code) => exits.push(code), ...opts });
  return { shutdown, exits };
}

test('closes steps in order and exits 0', async () => {
  const order = [];
  const step = (name) => ({ name, close: async () => order.push(name) });
  const { shutdown, exits } = harness([step('worker'), step('queue'), step('redis')]);
  assert.equal(await shutdown('SIGTERM'), 0);
  assert.deepEqual(order, ['worker', 'queue', 'redis']);
  assert.deepEqual(exits, [0]);
});

test('waits for a slow step before closing the next one', async () => {
  const order = [];
  const { shutdown } = harness([
    { name: 'worker', close: () => new Promise((r) => setTimeout(() => (order.push('worker'), r()), 30)) },
    { name: 'redis', close: async () => order.push('redis') },
  ]);
  await shutdown();
  assert.deepEqual(order, ['worker', 'redis']);
});

test('a failing step does not stop later ones, and the exit code is 1', async () => {
  const closed = [];
  const { shutdown, exits } = harness([
    { name: 'worker', close: async () => { throw new Error('boom'); } },
    { name: 'redis', close: async () => closed.push('redis') },
  ]);
  assert.equal(await shutdown(), 1);
  assert.deepEqual(closed, ['redis']);
  assert.deepEqual(exits, [1]);
});

test('exits 1 when draining exceeds the timeout', async () => {
  const { shutdown, exits } = harness([{ name: 'worker', close: () => new Promise(() => {}) }], { timeoutMs: 20 });
  assert.equal(await shutdown(), 1);
  assert.deepEqual(exits, [1]);
});

test('a second signal exits immediately and does not close twice', async () => {
  let closes = 0;
  let release;
  const { shutdown, exits } = harness([{ name: 'worker', close: () => (closes++, new Promise((r) => (release = r))) }]);
  const first = shutdown('SIGTERM');
  shutdown('SIGINT');
  assert.deepEqual(exits, [1]);
  release();
  await first;
  assert.equal(closes, 1);
});

test('wires SIGTERM and SIGINT to the shutdown function', () => {
  const proc = new EventEmitter();
  const seen = [];
  onTerminationSignals((signal) => seen.push(signal), proc);
  proc.emit('SIGTERM');
  proc.emit('SIGINT');
  assert.deepEqual(seen, ['SIGTERM', 'SIGINT']);
});
