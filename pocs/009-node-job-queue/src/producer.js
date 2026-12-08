'use strict';

const { parseEmailJob, isValidIdempotencyKey, ValidationError } = require('./email');

/**
 * Thin layer between callers (HTTP handler, other services) and the queue.
 * An idempotency key becomes the BullMQ job id, so a client retrying the same
 * request gets the existing job back instead of a second email.
 */
function createEmailProducer(queue) {
  async function enqueue(payload, { idempotencyKey } = {}) {
    const data = parseEmailJob(payload);
    const opts = {};
    if (idempotencyKey !== undefined) {
      if (!isValidIdempotencyKey(idempotencyKey)) {
        throw new ValidationError(['Idempotency-Key must be 8-128 characters of letters, digits, _ or -']);
      }
      // BullMQ rejects ':' and pure integers in custom ids; the prefix rules out both.
      opts.jobId = `email-${idempotencyKey}`;
    }
    const job = await queue.add('send', data, opts);
    return { id: job.id };
  }

  async function status(id) {
    const job = await queue.getJob(id);
    if (!job) return null;
    return {
      id: job.id,
      state: await job.getState(),
      attempts: job.attemptsMade,
      result: job.returnvalue ?? null,
      failedReason: job.failedReason || null,
    };
  }

  return { enqueue, status };
}

module.exports = { createEmailProducer };
