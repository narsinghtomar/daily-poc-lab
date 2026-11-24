'use strict';

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function positiveInt(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  }
  return n;
}

/**
 * Reads runtime settings from the environment with safe defaults.
 * Paths are resolved against the POC root so the CLI works from any cwd.
 */
function loadConfig(env = process.env) {
  return Object.freeze({
    docsDir: path.resolve(ROOT, env.RAG_DOCS_DIR || 'docs'),
    maxFileBytes: positiveInt(env.RAG_MAX_FILE_BYTES, 256 * 1024, 'RAG_MAX_FILE_BYTES'),
    chunkMaxChars: positiveInt(env.RAG_CHUNK_MAX_CHARS, 1200, 'RAG_CHUNK_MAX_CHARS'),
  });
}

module.exports = { loadConfig, ROOT };
