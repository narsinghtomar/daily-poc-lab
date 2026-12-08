'use strict';

const { Worker, UnrecoverableError } = require('bullmq');
const { parseEmailJob, ValidationError } = require('./email');
const { QUEUE_NAMES } = require('./queues');

/**
 * Job processor, kept separate from the Worker so it can be unit tested
 * without Redis. A malformed payload will never succeed, so it is marked
 * unrecoverable (no retries); transport errors are rethrown so BullMQ can
 * retry them once retry policy lands.
 */
function createEmailProcessor({ transport }) {
  return async function processEmail(job) {
    let message;
    try {
      message = parseEmailJob(job.data);
    } catch (err) {
      if (err instanceof ValidationError) throw new UnrecoverableError(err.message);
      throw err;
    }
    const { messageId } = await transport.send(message);
    return { messageId, recipients: message.to.length };
  };
}

function createEmailWorker({ connection, prefix, transport, concurrency = 5, logger = console }) {
  const worker = new Worker(QUEUE_NAMES.email, createEmailProcessor({ transport }), {
    connection,
    prefix,
    concurrency,
  });
  worker.on('failed', (job, err) => logger.error(`[worker] job ${job?.id} failed: ${err.message}`));
  // Without an 'error' listener a Redis hiccup becomes an unhandled 'error' event.
  worker.on('error', (err) => logger.error('[worker] error:', err.message));
  return worker;
}

module.exports = { createEmailProcessor, createEmailWorker };
