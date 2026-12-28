'use strict';

const STATUSES = ['open', 'closed'];
const PRIORITIES = ['low', 'medium', 'high'];
const LIMITS = { q: 200, title: 120, description: 2000, results: 20 };
const DEFAULT_RESULTS = 5;

const unknownFields = (input, allowed) =>
  Object.keys(input)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({ field: key, message: `unknown field, allowed: ${allowed.join(', ')}` }));

/** Both parsers return { value, errors }. Use `value` only when `errors` is empty. */
function parseSearch(query) {
  const errors = unknownFields(query, ['q', 'status', 'limit']);
  const { q = '', status, limit = String(DEFAULT_RESULTS) } = query;

  // Repeated params (?q=a&q=b) arrive as arrays.
  if (typeof q !== 'string' || q.length > LIMITS.q) {
    errors.push({ field: 'q', message: `must be one string of at most ${LIMITS.q} characters` });
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    errors.push({ field: 'status', message: `must be one of: ${STATUSES.join(', ')}` });
  }
  const max = typeof limit === 'string' && /^\d+$/.test(limit) ? Number(limit) : NaN;
  if (!(max >= 1 && max <= LIMITS.results)) {
    errors.push({ field: 'limit', message: `must be a whole number from 1 to ${LIMITS.results}` });
  }
  return { value: { q, status, limit: max }, errors };
}

function parseNewTicket(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { value: null, errors: [{ field: 'body', message: 'must be a JSON object' }] };
  }
  const errors = unknownFields(body, ['title', 'description', 'priority']);
  const { title, description = '', priority = 'medium' } = body;

  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle || cleanTitle.length > LIMITS.title) {
    errors.push({ field: 'title', message: `is required, 1 to ${LIMITS.title} characters` });
  }
  if (typeof description !== 'string' || description.length > LIMITS.description) {
    errors.push({ field: 'description', message: `must be a string of at most ${LIMITS.description} characters` });
  }
  if (!PRIORITIES.includes(priority)) {
    errors.push({ field: 'priority', message: `must be one of: ${PRIORITIES.join(', ')}` });
  }
  return { value: { title: cleanTitle, description, priority }, errors };
}

module.exports = { parseSearch, parseNewTicket };
