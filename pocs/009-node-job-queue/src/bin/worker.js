'use strict';

const { loadConfig } = require('../config');
const { createConnection } = require('../connection');
const { createLogTransport } = require('../transport');
const { createEmailWorker } = require('../worker');
const { createQueue, QUEUE_NAMES } = require('../queues');

const { redisUrl, prefix } = loadConfig();
const concurrency = Number(process.env.WORKER_CONCURRENCY) || 5;

const connection = createConnection(redisUrl, { role: 'worker' });
const deadLetterQueue = createQueue(QUEUE_NAMES.emailDeadLetter, {
  connection: createConnection(redisUrl, { role: 'worker' }),
  prefix,
});
const worker = createEmailWorker({ connection, prefix, transport: createLogTransport(), deadLetterQueue, concurrency });
worker.on('ready', () => console.log(`[worker] send-email ready (concurrency ${concurrency})`));
