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

function scoreInRange(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < -1 || n > 1) throw new Error(`${name} must be a number between -1 and 1, got "${value}"`);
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
    embedProvider: env.RAG_EMBED_PROVIDER || 'hash',
    embedDims: positiveInt(env.RAG_EMBED_DIMS, 1024, 'RAG_EMBED_DIMS'),
    embedUrl: env.RAG_EMBED_URL || '',
    embedModel: env.RAG_EMBED_MODEL || '',
    embedApiKey: env.RAG_EMBED_API_KEY || '',
    topK: positiveInt(env.RAG_TOP_K, 5, 'RAG_TOP_K'),
    minScore: scoreInRange(env.RAG_MIN_SCORE, 0.1, 'RAG_MIN_SCORE'),
    genProvider: env.RAG_GEN_PROVIDER || 'extractive',
    genUrl: env.RAG_GEN_URL || '',
    genModel: env.RAG_GEN_MODEL || '',
    genApiKey: env.RAG_GEN_API_KEY || '',
    port: positiveInt(env.RAG_PORT, 3007, 'RAG_PORT'),
    evalFile: path.resolve(ROOT, env.RAG_EVAL_FILE || 'eval/qa.json'),
    unanswerableFile: path.resolve(ROOT, env.RAG_UNANSWERABLE_FILE || 'eval/unanswerable.json'),
    evalMinHitRate: scoreInRange(env.RAG_EVAL_MIN_HIT_RATE, 0, 'RAG_EVAL_MIN_HIT_RATE'),
  });
}

module.exports = { loadConfig, ROOT };
