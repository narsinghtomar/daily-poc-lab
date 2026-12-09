'use strict';

/**
 * Dead-letter queue. BullMQ has no built-in DLQ: a job that runs out of
 * attempts just sits in the source queue's failed set until removeOnFail
 * trims it. Copying it to a separate queue gives it a home that is never
 * trimmed, can be listed and replayed, and can be alerted on by size.
 *
 * Nothing consumes the DLQ; records wait until someone inspects or replays them.
 */

/** Record stored in the DLQ for a job that will not be retried again. */
function buildDeadLetter(job, failure, now = Date.now()) {
  return {
    queue: job.queueName,
    jobId: job.id,
    name: job.name,
    data: job.data,
    failure: { code: failure.code, message: failure.message, retryable: failure.retryable },
    attemptsMade: job.attemptsMade + 1,
    maxAttempts: job.opts?.attempts ?? 1,
    enqueuedAt: job.timestamp ?? null,
    deadLetteredAt: now,
  };
}

/**
 * Write the record to the DLQ. The DLQ job id is derived from the source job
 * id, so if the worker crashes after this write and the job is retried, the
 * second write is a no-op instead of a duplicate record.
 */
async function sendToDeadLetter(dlq, job, failure, now) {
  const record = buildDeadLetter(job, failure, now);
  await dlq.add(failure.code, record, { jobId: `dlq-${job.queueName}-${job.id}` });
  return record;
}

module.exports = { buildDeadLetter, sendToDeadLetter };
