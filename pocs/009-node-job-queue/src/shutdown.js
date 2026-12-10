'use strict';

/**
 * Graceful shutdown for long-running processes (worker, API).
 *
 * On the first SIGTERM/SIGINT the steps run in order: e.g. stop the worker
 * (BullMQ's `worker.close()` stops fetching and waits for active jobs), then
 * close queues and Redis connections. If that takes longer than `timeoutMs`
 * (keep it below the orchestrator's kill grace period), the process exits 1;
 * jobs still running lose their lock and BullMQ's stall checker hands them to
 * another worker, so they are retried rather than lost. A second signal
 * skips the wait and exits immediately.
 */
function createShutdown({ steps, timeoutMs = 25_000, logger = console, exit = process.exit }) {
  let pending = null;

  return function shutdown(signal = 'shutdown') {
    if (pending) {
      logger.error(`[shutdown] ${signal} received again, exiting now`);
      exit(1);
      return pending;
    }
    logger.log(`[shutdown] ${signal} received, draining (timeout ${timeoutMs} ms)`);

    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });

    const run = (async () => {
      let failed = false;
      for (const { name, close } of steps) {
        try {
          await close();
        } catch (err) {
          failed = true;
          logger.error(`[shutdown] closing ${name} failed: ${err.message}`);
        }
      }
      return failed ? 'error' : 'ok';
    })();

    pending = Promise.race([run, timeout]).then((outcome) => {
      clearTimeout(timer);
      if (outcome === 'timeout') logger.error('[shutdown] timed out, exiting with active work');
      else logger.log(`[shutdown] closed${outcome === 'error' ? ' with errors' : ''}`);
      const code = outcome === 'ok' ? 0 : 1;
      exit(code);
      return code;
    });
    return pending;
  };
}

function onTerminationSignals(shutdown, proc = process) {
  for (const signal of ['SIGTERM', 'SIGINT']) proc.on(signal, () => shutdown(signal));
}

module.exports = { createShutdown, onTerminationSignals };
