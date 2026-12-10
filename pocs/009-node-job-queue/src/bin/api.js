'use strict';

const { loadConfig } = require('../config');
const { createConnection } = require('../connection');
const { createQueue, QUEUE_NAMES } = require('../queues');
const { createEmailProducer } = require('../producer');
const { createApi } = require('../api');
const { createShutdown, onTerminationSignals } = require('../shutdown');

const { redisUrl, prefix } = loadConfig();
const port = Number(process.env.PORT) || 3009;
const shutdownTimeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS) || 10_000;

const connection = createConnection(redisUrl, { role: 'producer' });
connection.on('error', (err) => console.error('[api] redis:', err.message));
const queue = createQueue(QUEUE_NAMES.email, { connection, prefix });
const server = createApi({ producer: createEmailProducer(queue) });

server.listen(port, () => console.log(`[api] listening on http://localhost:${port}`));

// Stop accepting requests, let in-flight ones finish their enqueue, then
// close Redis. Idle keep-alive sockets would otherwise hold server.close() open.
const shutdown = createShutdown({
  timeoutMs: shutdownTimeoutMs,
  steps: [
    {
      name: 'http server',
      close: () =>
        new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
          server.closeIdleConnections();
        }),
    },
    { name: 'queue', close: () => queue.close() },
    { name: 'redis', close: () => connection.quit() },
  ],
});
onTerminationSignals(shutdown);
