'use strict';

const { Queue } = require('bullmq');

const QUEUE_NAMES = Object.freeze({
  email: 'send-email',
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

function createQueue(name, { connection, prefix }) {
  if (!Object.values(QUEUE_NAMES).includes(name)) {
    throw new Error(`Unknown queue: ${name}`);
  }
  return new Queue(name, {
    connection,
    prefix,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

module.exports = { QUEUE_NAMES, DEFAULT_JOB_OPTIONS, createQueue };
