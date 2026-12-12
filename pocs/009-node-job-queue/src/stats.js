'use strict';

/**
 * Queue health snapshot: job counts per state plus the age of the oldest
 * waiting job, checked against alert thresholds. This is what a metrics
 * exporter or a cron health check would read; `yarn stats` prints it.
 *
 * The signals that matter for a job queue:
 *   backlog     waiting + delayed jobs: are workers keeping up?
 *   oldest wait how long the head of the queue has waited: latency users feel
 *   failed      jobs that exhausted retries (kept a week, see queues.js)
 *   dead letters records in the DLQ: any growth needs a human
 */
const COUNT_STATES = Object.freeze(['waiting', 'active', 'delayed', 'prioritized', 'completed', 'failed', 'paused']);

const DEFAULT_THRESHOLDS = Object.freeze({
  maxBacklog: 1000,
  maxOldestWaitMs: 5 * 60 * 1000,
  maxDeadLetters: 0,
});

/**
 * Age of the oldest waiting job. Only the two ends of the wait list are read
 * (O(1) per call), and the older of the two is used, so the result does not
 * depend on which end BullMQ treats as the head.
 */
async function oldestWaitingMs(queue, waitingCount, now) {
  if (!waitingCount) return 0;
  const [first] = await queue.getWaiting(0, 0);
  const [last] = waitingCount > 1 ? await queue.getWaiting(waitingCount - 1, waitingCount - 1) : [];
  const stamps = [first, last].filter((job) => job && job.timestamp).map((job) => job.timestamp);
  return stamps.length ? Math.max(0, now - Math.min(...stamps)) : 0;
}

/** Read counts for the work queue and its DLQ. Works with any BullMQ Queue. */
async function collectQueueStats({ queue, deadLetterQueue, now = Date.now() }) {
  const counts = await queue.getJobCounts(...COUNT_STATES);
  const deadLetters = deadLetterQueue ? await deadLetterQueue.count() : 0;
  return {
    queue: queue.name,
    counts,
    backlog: (counts.waiting || 0) + (counts.prioritized || 0) + (counts.delayed || 0),
    oldestWaitMs: await oldestWaitingMs(queue, counts.waiting, now),
    deadLetters,
    collectedAt: now,
  };
}

/** Pure: compare a snapshot to thresholds and list what should page someone. */
function evaluateHealth(stats, thresholds = DEFAULT_THRESHOLDS) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const alerts = [];
  if (stats.backlog > t.maxBacklog) {
    alerts.push({ code: 'backlog_high', message: `backlog ${stats.backlog} > ${t.maxBacklog}` });
  }
  if (stats.oldestWaitMs > t.maxOldestWaitMs) {
    alerts.push({ code: 'queue_latency_high', message: `oldest waiting job ${stats.oldestWaitMs} ms > ${t.maxOldestWaitMs} ms` });
  }
  if (stats.deadLetters > t.maxDeadLetters) {
    alerts.push({ code: 'dead_letters', message: `${stats.deadLetters} job(s) in the dead-letter queue` });
  }
  return { healthy: alerts.length === 0, alerts };
}

module.exports = { COUNT_STATES, DEFAULT_THRESHOLDS, collectQueueStats, evaluateHealth };
