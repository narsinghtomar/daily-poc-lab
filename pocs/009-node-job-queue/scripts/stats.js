'use strict';

/**
 * Print a health snapshot of the send-email queue and its DLQ as JSON.
 * Exits 2 when a threshold is breached, so it can back a cron check or a
 * container probe. Thresholds: STATS_MAX_BACKLOG, STATS_MAX_OLDEST_WAIT_MS,
 * STATS_MAX_DEAD_LETTERS.
 */
const { loadConfig } = require('../src/config');
const { createConnection } = require('../src/connection');
const { createQueue, QUEUE_NAMES } = require('../src/queues');
const { collectQueueStats, evaluateHealth, DEFAULT_THRESHOLDS } = require('../src/stats');

function threshold(key, fallback) {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${key} must be a non-negative integer, got ${raw}`);
  return Number(raw);
}

async function main() {
  const thresholds = {
    maxBacklog: threshold('STATS_MAX_BACKLOG', DEFAULT_THRESHOLDS.maxBacklog),
    maxOldestWaitMs: threshold('STATS_MAX_OLDEST_WAIT_MS', DEFAULT_THRESHOLDS.maxOldestWaitMs),
    maxDeadLetters: threshold('STATS_MAX_DEAD_LETTERS', DEFAULT_THRESHOLDS.maxDeadLetters),
  };
  const { redisUrl, prefix } = loadConfig();
  const connection = createConnection(redisUrl, { role: 'producer' });
  const queue = createQueue(QUEUE_NAMES.email, { connection, prefix });
  const deadLetterQueue = createQueue(QUEUE_NAMES.emailDeadLetter, { connection, prefix });
  try {
    const stats = await collectQueueStats({ queue, deadLetterQueue });
    const health = evaluateHealth(stats, thresholds);
    console.log(JSON.stringify({ ...stats, ...health }, null, 2));
    process.exitCode = health.healthy ? 0 : 2;
  } finally {
    await queue.close();
    await deadLetterQueue.close();
    await connection.quit().catch(() => {});
  }
}

main().catch((err) => {
  console.error('stats failed:', err.message);
  process.exit(1);
});
