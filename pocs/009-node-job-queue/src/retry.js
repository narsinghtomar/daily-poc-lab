'use strict';

/**
 * Retry policy for send-email jobs.
 *
 * Exponential backoff with "equal jitter": the delay for attempt n is drawn
 * from [cap/2, cap] where cap = min(maxMs, baseMs * 2^(n-1)). The jitter
 * spreads retries out so a provider outage does not end with every job
 * hitting it again in the same second; the floor keeps a minimum gap.
 * A provider-supplied Retry-After wins when it is longer.
 *
 * With the defaults (5 attempts, 2s base) a job retries after roughly
 * 1-2s, 2-4s, 4-8s and 8-16s, then lands in the dead-letter queue.
 */
const BACKOFF_TYPE = 'jittered-exponential';

const RETRY_DEFAULTS = Object.freeze({
  attempts: 5,
  baseMs: 2000,
  maxMs: 5 * 60 * 1000,
});

function computeBackoff(attemptsMade, { baseMs = RETRY_DEFAULTS.baseMs, maxMs = RETRY_DEFAULTS.maxMs, random = Math.random } = {}) {
  const n = Math.max(1, attemptsMade);
  // Clamp the exponent so huge attempt counts cannot overflow to Infinity.
  const cap = Math.min(maxMs, baseMs * 2 ** Math.min(n - 1, 30));
  return Math.floor(cap / 2 + random() * (cap / 2));
}

/**
 * BullMQ worker `settings.backoffStrategy`. BullMQ calls it with the attempt
 * number that just failed (1 on the first failure) and the thrown error.
 */
function createBackoffStrategy(opts = {}) {
  const maxMs = opts.maxMs ?? RETRY_DEFAULTS.maxMs;
  return function backoffStrategy(attemptsMade, type, err) {
    const delay = computeBackoff(attemptsMade, opts);
    const retryAfter = err && Number.isFinite(err.retryAfterMs) ? Math.min(err.retryAfterMs, maxMs) : 0;
    return Math.max(delay, retryAfter);
  };
}

/** Job options that opt a job into this policy. */
function retryJobOptions(attempts = RETRY_DEFAULTS.attempts) {
  return { attempts, backoff: { type: BACKOFF_TYPE } };
}

/** True when the attempt now running is the last one BullMQ will make. */
function isFinalAttempt(job) {
  return job.attemptsMade + 1 >= (job.opts?.attempts ?? 1);
}

module.exports = { BACKOFF_TYPE, RETRY_DEFAULTS, computeBackoff, createBackoffStrategy, retryJobOptions, isFinalAttempt };
