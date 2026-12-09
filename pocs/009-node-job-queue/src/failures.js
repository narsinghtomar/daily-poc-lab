'use strict';

const { UnrecoverableError } = require('bullmq');
const { ValidationError } = require('./email');

/**
 * Failure taxonomy for send-email jobs. Every failure gets a stable code, so
 * `failedReason` and dead-letter records can be grouped and alerted on
 * without parsing free-form provider messages.
 *
 *   invalid_payload  job data fails the contract     -> never retried
 *   rejected         provider refused for good (5xx) -> never retried
 *   transient        provider/network hiccup (4xx)   -> retried with backoff
 *   unexpected       bug or unknown error            -> retried with backoff
 */
const FAILURE_CODES = Object.freeze({
  invalidPayload: 'invalid_payload',
  rejected: 'rejected',
  transient: 'transient',
  unexpected: 'unexpected',
});

// Node network errors that are worth retrying.
const TRANSIENT_NET_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN']);

/**
 * What a transport throws when the provider answers with an error. `permanent`
 * mirrors SMTP semantics: 5xx means do not try again, 4xx means try later.
 */
class TransportError extends Error {
  constructor(message, { permanent = false, retryAfterMs } = {}) {
    super(message);
    this.name = 'TransportError';
    this.permanent = permanent;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

/** Map any thrown value to { code, retryable, message }. */
function classifyFailure(err) {
  const message = (err && err.message) || String(err);
  if (err instanceof ValidationError) {
    return { code: FAILURE_CODES.invalidPayload, retryable: false, message };
  }
  if (err instanceof TransportError) {
    return err.permanent
      ? { code: FAILURE_CODES.rejected, retryable: false, message }
      : { code: FAILURE_CODES.transient, retryable: true, message };
  }
  if (err && TRANSIENT_NET_CODES.has(err.code)) {
    return { code: FAILURE_CODES.transient, retryable: true, message };
  }
  return { code: FAILURE_CODES.unexpected, retryable: true, message };
}

/**
 * Turn a classified failure into the error the processor throws. The message
 * becomes BullMQ's `failedReason` ("code: message"). Non-retryable failures
 * are UnrecoverableError so BullMQ skips the remaining attempts.
 */
function toJobError(failure, cause) {
  const reason = `${failure.code}: ${failure.message}`;
  const err = failure.retryable ? new Error(reason) : new UnrecoverableError(reason);
  err.code = failure.code;
  if (cause && Number.isFinite(cause.retryAfterMs)) err.retryAfterMs = cause.retryAfterMs;
  return err;
}

/** Inverse of toJobError for reading a stored failedReason back. */
function parseFailedReason(reason) {
  if (!reason) return null;
  const match = /^([a-z_]+): ([\s\S]*)$/.exec(reason);
  return match ? { code: match[1], message: match[2] } : { code: FAILURE_CODES.unexpected, message: reason };
}

module.exports = { FAILURE_CODES, TransportError, classifyFailure, toJobError, parseFailedReason };
