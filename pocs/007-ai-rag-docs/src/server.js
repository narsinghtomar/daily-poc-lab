'use strict';

const http = require('node:http');

const MAX_BODY_BYTES = 16 * 1024;
const MAX_QUESTION_CHARS = 500;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(json) });
  res.end(json);
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'content-type must be application/json');
  }
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, `body must be at most ${MAX_BODY_BYTES} bytes`);
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new HttpError(400, 'body must be valid JSON');
  }
}

function validQuestion(body) {
  const q = body && typeof body.question === 'string' ? body.question.trim() : '';
  if (!q) throw new HttpError(400, 'question must be a non-empty string');
  if (q.length > MAX_QUESTION_CHARS) throw new HttpError(400, `question must be at most ${MAX_QUESTION_CHARS} characters`);
  return q;
}

/**
 * Request handler for the answer API.
 *   GET  /health  -> index stats
 *   POST /answer  { question } -> 200 { answered, answer, citations, ... }
 * A refusal is still a 200: the request was fine, the docs just do not cover it.
 * Unexpected errors are logged and returned as a generic 500.
 */
function createHandler({ ask, info = {}, log = console }) {
  return async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (pathname === '/health') {
        if (req.method !== 'GET') throw new HttpError(405, 'use GET');
        return send(res, 200, { ok: true, ...info });
      }
      if (pathname === '/answer') {
        if (req.method !== 'POST') throw new HttpError(405, 'use POST');
        const question = validQuestion(await readJson(req));
        return send(res, 200, await ask(question));
      }
      throw new HttpError(404, 'not found');
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      log.error(`${req.method} ${pathname} failed: ${err.message}`);
      return send(res, 500, { error: 'internal error' });
    }
  };
}

function createServer(options) {
  return http.createServer(createHandler(options));
}

module.exports = { createServer, createHandler, MAX_BODY_BYTES, MAX_QUESTION_CHARS };
