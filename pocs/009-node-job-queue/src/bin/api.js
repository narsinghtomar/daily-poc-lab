'use strict';

const { loadConfig } = require('../config');
const { createConnection } = require('../connection');
const { createQueue, QUEUE_NAMES } = require('../queues');
const { createEmailProducer } = require('../producer');
const { createApi } = require('../api');

const { redisUrl, prefix } = loadConfig();
const port = Number(process.env.PORT) || 3009;

const connection = createConnection(redisUrl, { role: 'producer' });
connection.on('error', (err) => console.error('[api] redis:', err.message));
const queue = createQueue(QUEUE_NAMES.email, { connection, prefix });
const server = createApi({ producer: createEmailProducer(queue) });

server.listen(port, () => console.log(`[api] listening on http://localhost:${port}`));
