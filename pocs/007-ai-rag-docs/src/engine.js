'use strict';

const { loadDocs } = require('./loadDocs');
const { chunkDocs } = require('./chunkMarkdown');
const { createEmbedder } = require('./embeddings');
const { buildIndex } = require('./vectorStore');
const { answerQuestion, createGenerator } = require('./answer');

/**
 * Loads the docs folder, builds the index once and returns an `ask(question)`
 * bound to it. The CLI and the HTTP server both sit on top of this.
 */
async function createEngine(config, { generator = createGenerator(config), embedder = createEmbedder(config) } = {}) {
  const started = Date.now();
  const { docs } = await loadDocs(config.docsDir, config);
  const { store } = await buildIndex(chunkDocs(docs, { maxChars: config.chunkMaxChars }), embedder);
  const info = Object.freeze({
    docs: docs.length,
    chunks: store.size,
    embedder: embedder.model,
    generator: generator.name,
    indexMs: Date.now() - started,
  });
  const ask = (question) =>
    answerQuestion({ question, store, embedder, generator, topK: config.topK, minScore: config.minScore });
  return { ask, info };
}

module.exports = { createEngine };
