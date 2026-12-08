'use strict';

const http = require('node:http');
const { ValidationError } = require('./email');

const MAX_BODY_BYTES = 64 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(json) });
  res.end(json);
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'content-type must be application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, `body exceeds ${MAX_BODY_BYTES} bytes`);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'body is not valid JSON');
  }
}

/**
 * HTTP producer API. Depends only on the producer interface, so tests can
 * pass a fake and the server never imports Redis directly.
 *
 *   POST /emails          enqueue, 202 { id }   (Idempotency-Key header optional)
 *   GET  /emails/:id      job state
 *   GET  /healthz         liveness
 */
function createApi({ producer, logger = console }) {
  return http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (pathname === '/healthz' && req.method === 'GET') return send(res, 200, { ok: true });

      if (pathname === '/emails') {
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        const body = await readJson(req);
        const { id } = await producer.enqueue(body, { idempotencyKey: req.headers['idempotency-key'] });
        res.setHeader('location', `/emails/${encodeURIComponent(id)}`);
        return send(res, 202, { id });
      }

      const match = /^\/emails\/([^/]+)$/.exec(pathname);
      if (match) {
        if (req.method !== 'GET') throw new HttpError(405, 'method not allowed');
        const job = await producer.status(decodeURIComponent(match[1]));
        if (!job) throw new HttpError(404, 'job not found');
        return send(res, 200, job);
      }

      throw new HttpError(404, 'not found');
    } catch (err) {
      if (err instanceof ValidationError) return send(res, 400, { error: 'validation_failed', details: err.details });
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      // Most likely Redis is unreachable: the producer connection fails fast by design.
      logger.error('request failed:', err.message);
      return send(res, 503, { error: 'queue unavailable, retry later' });
    }
  });
}

module.exports = { createApi, MAX_BODY_BYTES };
