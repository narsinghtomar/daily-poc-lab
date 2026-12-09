'use strict';

const { Queue } = require('bullmq');
const { retryJobOptions } = require('./retry');

const QUEUE_NAMES = Object.freeze({
  email: 'send-email',
  emailDeadLetter: 'send-email-dlq',
});

/**
 * Defaults every job inherits unless the producer overrides them.
 * Completed jobs are trimmed so Redis memory stays bounded; failed jobs are
 * kept longer because they are what you inspect during an incident.
 */
const DEFAULT_JOB_OPTIONS = Object.freeze({
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
});

const JOB_OPTIONS = Object.freeze({
  [QUEUE_NAMES.email]: Object.freeze({ ...DEFAULT_JOB_OPTIONS, ...retryJobOptions() }),
  // Dead letters are the record of last resort: never trimmed automatically.
  [QUEUE_NAMES.emailDeadLetter]: Object.freeze({ attempts: 1, removeOnComplete: false, removeOnFail: false }),
});

function createQueue(name, { connection, prefix }) {
  if (!Object.values(QUEUE_NAMES).includes(name)) {
    throw new Error(`Unknown queue: ${name}`);
  }
  return new Queue(name, {
    connection,
    prefix,
    defaultJobOptions: JOB_OPTIONS[name],
  });
}

module.exports = { QUEUE_NAMES, DEFAULT_JOB_OPTIONS, JOB_OPTIONS, createQueue };
