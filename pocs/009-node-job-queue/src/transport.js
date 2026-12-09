'use strict';

const { randomUUID } = require('node:crypto');

/**
 * Development transport: logs instead of sending. The worker only needs an
 * object with `send(message) -> { messageId }`, so an SMTP or provider SDK
 * transport can replace this without touching queue code. Real transports
 * should throw `TransportError` (src/failures.js) so retries can tell a
 * temporary refusal from a permanent one.
 */
function createLogTransport({ logger = console } = {}) {
  return {
    async send({ to, subject }) {
      const messageId = `<${randomUUID()}@poc009.local>`;
      logger.log(`[mail] to=${to.join(',')} subject="${subject}" id=${messageId}`);
      return { messageId };
    },
  };
}

module.exports = { createLogTransport };
