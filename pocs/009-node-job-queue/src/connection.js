'use strict';

const IORedis = require('ioredis');

/**
 * Redis connection for BullMQ.
 *
 * Workers use blocking commands (BZPOPMIN etc.), so BullMQ requires
 * maxRetriesPerRequest: null; otherwise ioredis gives up on a blocked call
 * during a Redis blip and the worker throws instead of waiting to reconnect.
 * Producers keep a finite retry count so an API request fails fast when
 * Redis is down rather than hanging.
 */
function createConnection(redisUrl, { role = 'worker' } = {}) {
  if (role !== 'worker' && role !== 'producer') {
    throw new Error(`Unknown connection role: ${role}`);
  }
  return new IORedis(redisUrl, {
    maxRetriesPerRequest: role === 'worker' ? null : 3,
    enableOfflineQueue: role === 'worker',
    lazyConnect: true,
  });
}

module.exports = { createConnection };
