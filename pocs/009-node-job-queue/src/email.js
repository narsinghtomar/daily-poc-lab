'use strict';

/**
 * The 'send-email' job contract, shared by the producer API and the worker.
 * Validated on both sides: the API rejects bad input with a 400, and the
 * worker refuses jobs that somehow got into Redis malformed (old producer,
 * manual enqueue) instead of retrying them forever.
 */

const MAX_SUBJECT = 200;
const MAX_TEXT = 50_000;
const MAX_RECIPIENTS = 50;
// Pragmatic check, not RFC 5322: one @, no spaces, a dot in the domain.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_KEY_RE = /^[\w-]{8,128}$/;

class ValidationError extends Error {
  constructor(details) {
    super(`Invalid email job: ${details.join('; ')}`);
    this.name = 'ValidationError';
    this.details = details;
  }
}

/**
 * Normalise and validate a send-email payload. Returns a new object with only
 * known fields so unexpected keys never reach the queue.
 */
function parseEmailJob(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError(['body must be a JSON object']);
  }

  const rawTo = Array.isArray(input.to) ? input.to : [input.to];
  const to = rawTo.map((addr) => (typeof addr === 'string' ? addr.trim().toLowerCase() : addr));
  if (to.length === 0 || to.length > MAX_RECIPIENTS) {
    errors.push(`to must have 1-${MAX_RECIPIENTS} recipients`);
  } else if (!to.every((addr) => typeof addr === 'string' && EMAIL_RE.test(addr))) {
    errors.push('to must contain valid email addresses');
  }

  const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
  if (!subject) errors.push('subject is required');
  else if (subject.length > MAX_SUBJECT) errors.push(`subject must be at most ${MAX_SUBJECT} characters`);
  else if (/[\r\n]/.test(subject)) errors.push('subject must not contain line breaks');

  const text = typeof input.text === 'string' ? input.text : '';
  if (!text.trim()) errors.push('text is required');
  else if (text.length > MAX_TEXT) errors.push(`text must be at most ${MAX_TEXT} characters`);

  if (errors.length) throw new ValidationError(errors);
  return { to: [...new Set(to)], subject, text };
}

function isValidIdempotencyKey(key) {
  return typeof key === 'string' && IDEMPOTENCY_KEY_RE.test(key);
}

module.exports = { parseEmailJob, isValidIdempotencyKey, ValidationError, MAX_SUBJECT, MAX_TEXT, MAX_RECIPIENTS };
