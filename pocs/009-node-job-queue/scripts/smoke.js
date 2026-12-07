'use strict';

/**
 * End-to-end check that Redis and BullMQ are wired up:
 * enqueue one job, process it with a worker, print the result, exit.
 */
const { Worker, QueueEvents } = require('bullmq');
const { loadConfig } = require('../src/config');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES } = require('../src/queues');

async function main() {
  const { redisUrl, prefix } = loadConfig();
  const producerConn = createConnection(redisUrl, { role: 'producer' });
  const workerConn = createConnection(redisUrl, { role: 'worker' });
  const eventsConn = createConnection(redisUrl, { role: 'worker' });

  const name = QUEUE_NAMES.email;
  const queue = createQueue(name, { connection: producerConn, prefix });
  const events = new QueueEvents(name, { connection: eventsConn, prefix });
  const worker = new Worker(name, async (job) => ({ echoed: job.data.ping }), {
    connection: workerConn,
    prefix,
  });

  try {
    await events.waitUntilReady();
    const job = await queue.add('smoke', { ping: 'pong' });
    const result = await job.waitUntilFinished(events, 10_000);
    console.log(`job ${job.id} completed:`, result);
  } finally {
    await worker.close();
    await events.close();
    await queue.close();
    await Promise.all([producerConn, workerConn, eventsConn].map((c) => c.quit().catch(() => {})));
  }
}

main().catch((err) => {
  console.error('smoke failed:', err.message);
  process.exit(1);
});
