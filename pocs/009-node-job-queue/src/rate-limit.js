'use strict';

const { QUEUE_NAMES } = require('./queues');

/**
 * Per-queue rate limits, passed to BullMQ's Worker `limiter` option.
 *
 * BullMQ enforces the limiter in Redis, per queue: `max` jobs per `duration`
 * ms across every worker on that queue, not per process. Scaling workers out
 * therefore adds concurrency but never raises the throughput the provider sees.
 * The DLQ has no consumer, so it has no limit.
 */
const DEFAULT_RATE_LIMITS = Object.freeze({
  [QUEUE_NAMES.email]: Object.freeze({ max: 10, duration: 1000 }),
});

const ENV_KEYS = Object.freeze({
  [QUEUE_NAMES.email]: { max: 'EMAIL_RATE_MAX', duration: 'EMAIL_RATE_DURATION_MS' },
});

function positiveInt(raw, key) {
  if (!/^\d+$/.test(String(raw).trim()) || Number(raw) < 1 || !Number.isSafeInteger(Number(raw))) {
    throw new Error(`${key} must be a positive integer, got ${raw}`);
  }
  return Number(raw);
}

/**
 * Resolve the limiter for a queue: defaults overridden by env vars.
 * Pure, so tests can pass their own env.
 */
function loadRateLimit(queueName, env = process.env) {
  const defaults = DEFAULT_RATE_LIMITS[queueName];
  if (!defaults) throw new Error(`No rate limit defined for queue: ${queueName}`);
  const keys = ENV_KEYS[queueName];
  const read = (field) => (env[keys[field]] ? positiveInt(env[keys[field]], keys[field]) : defaults[field]);
  return { max: read('max'), duration: read('duration') };
}

module.exports = { DEFAULT_RATE_LIMITS, loadRateLimit };
