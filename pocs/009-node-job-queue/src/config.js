'use strict';

const DEFAULT_REDIS_URL = 'redis://localhost:6379';
const DEFAULT_PREFIX = 'poc009';

/**
 * Read queue settings from the environment. Pure, so tests can pass their own env.
 */
function loadConfig(env = process.env) {
  const redisUrl = env.REDIS_URL || DEFAULT_REDIS_URL;
  let url;
  try {
    url = new URL(redisUrl);
  } catch {
    throw new Error(`REDIS_URL is not a valid URL: ${redisUrl}`);
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error(`REDIS_URL must use redis:// or rediss://, got ${url.protocol}`);
  }

  const prefix = env.QUEUE_PREFIX || DEFAULT_PREFIX;
  if (!/^[\w-]+$/.test(prefix)) {
    throw new Error(`QUEUE_PREFIX may only contain letters, digits, _ and -: ${prefix}`);
  }

  return { redisUrl, prefix };
}

module.exports = { loadConfig, DEFAULT_REDIS_URL, DEFAULT_PREFIX };
