'use strict';

const { Worker } = require('bullmq');
const { parseEmailJob } = require('./email');
const { QUEUE_NAMES } = require('./queues');
const { classifyFailure, toJobError } = require('./failures');
const { createBackoffStrategy, isFinalAttempt } = require('./retry');
const { sendToDeadLetter } = require('./dead-letter');

/**
 * Job processor, kept separate from the Worker so it can be unit tested
 * without Redis. Every failure is classified (src/failures.js):
 * - non-retryable ones (bad payload, provider 5xx) throw UnrecoverableError,
 *   so BullMQ skips the remaining attempts;
 * - retryable ones are rethrown for BullMQ to retry with backoff.
 * When a failure is final (non-retryable, or the last attempt), the job is
 * copied to the dead-letter queue before the error is rethrown.
 */
function createEmailProcessor({ transport, deadLetterQueue, logger = console }) {
  return async function processEmail(job) {
    try {
      const message = parseEmailJob(job.data);
      const { messageId } = await transport.send(message);
      return { messageId, recipients: message.to.length };
    } catch (err) {
      const failure = classifyFailure(err);
      if (deadLetterQueue && (!failure.retryable || isFinalAttempt(job))) {
        try {
          await sendToDeadLetter(deadLetterQueue, job, failure);
        } catch (dlqErr) {
          // The job still ends in the failed set (kept for a week), so it is
          // not lost; log loudly so the gap is visible.
          logger.error(`[worker] could not dead-letter job ${job.id}: ${dlqErr.message}`);
        }
      }
      throw toJobError(failure, err);
    }
  };
}

/**
 * `limiter` ({ max, duration }) is enforced per queue in Redis, shared by
 * every worker on the queue; see src/rate-limit.js.
 */
function createEmailWorker({ connection, prefix, transport, deadLetterQueue, concurrency = 5, limiter, backoff, logger = console }) {
  const worker = new Worker(QUEUE_NAMES.email, createEmailProcessor({ transport, deadLetterQueue, logger }), {
    connection,
    prefix,
    concurrency,
    ...(limiter && { limiter }),
    settings: { backoffStrategy: createBackoffStrategy(backoff) },
  });
  worker.on('failed', (job, err) => {
    const attempt = `${job?.attemptsMade}/${job?.opts.attempts ?? 1}`;
    logger.error(`[worker] job ${job?.id} failed (attempt ${attempt}): ${err.message}`);
  });
  // Without an 'error' listener a Redis hiccup becomes an unhandled 'error' event.
  worker.on('error', (err) => logger.error('[worker] error:', err.message));
  return worker;
}

module.exports = { createEmailProcessor, createEmailWorker };
