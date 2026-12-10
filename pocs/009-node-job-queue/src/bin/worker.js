'use strict';

const { loadConfig } = require('../config');
const { createConnection } = require('../connection');
const { createLogTransport } = require('../transport');
const { createEmailWorker } = require('../worker');
const { createQueue, QUEUE_NAMES } = require('../queues');
const { loadRateLimit } = require('../rate-limit');
const { createShutdown, onTerminationSignals } = require('../shutdown');

const { redisUrl, prefix } = loadConfig();
const concurrency = Number(process.env.WORKER_CONCURRENCY) || 5;
const limiter = loadRateLimit(QUEUE_NAMES.email);
const shutdownTimeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS) || 25_000;

const connection = createConnection(redisUrl, { role: 'worker' });
const dlqConnection = createConnection(redisUrl, { role: 'worker' });
const deadLetterQueue = createQueue(QUEUE_NAMES.emailDeadLetter, { connection: dlqConnection, prefix });
const worker = createEmailWorker({
  connection,
  prefix,
  transport: createLogTransport(),
  deadLetterQueue,
  concurrency,
  limiter,
});
worker.on('ready', () =>
  console.log(`[worker] send-email ready (concurrency ${concurrency}, limit ${limiter.max}/${limiter.duration}ms)`),
);

// Order matters: the worker may still dead-letter a job while draining,
// so the DLQ and its connection close only after the worker has stopped.
const shutdown = createShutdown({
  timeoutMs: shutdownTimeoutMs,
  steps: [
    { name: 'worker', close: () => worker.close() },
    { name: 'dead-letter queue', close: () => deadLetterQueue.close() },
    { name: 'redis', close: () => Promise.all([connection.quit(), dlqConnection.quit()]) },
  ],
});
onTerminationSignals(shutdown);
