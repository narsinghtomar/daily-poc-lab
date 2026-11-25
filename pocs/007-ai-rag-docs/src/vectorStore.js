'use strict';

const { embeddingText } = require('./chunkMarkdown');

/** Cosine similarity for arbitrary vectors (does not assume normalisation). */
function cosineSimilarity(a, b) {
  if (a.length !== b.length) throw new Error(`dimension mismatch: ${a.length} vs ${b.length}`);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/**
 * Brute-force in-memory vector index. Vectors are expected to be L2-normalised
 * (every embedder here guarantees that), so scoring is a dot product.
 * Linear scan is exact and fast enough for a few thousand chunks.
 */
class VectorStore {
  constructor(dims) {
    this.dims = dims;
    this.items = []; // [{ chunk, vector }]
  }

  get size() {
    return this.items.length;
  }

  add(chunk, vector) {
    if (vector.length !== this.dims) throw new Error(`expected ${this.dims} dims, got ${vector.length} for ${chunk.id}`);
    this.items.push({ chunk, vector });
  }

  /** Top-k chunks by score, highest first; ties break on chunk id for stable output. */
  search(queryVector, { topK = 5, minScore = 0 } = {}) {
    if (queryVector.length !== this.dims) throw new Error(`expected ${this.dims} dims, got ${queryVector.length}`);
    return this.items
      .map(({ chunk, vector }) => ({ chunk, score: dot(queryVector, vector) }))
      .filter((r) => r.score >= minScore)
      .sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id))
      .slice(0, topK);
  }
}

/**
 * Embeds chunks and loads them into a VectorStore.
 * `cache` (Map keyed by `<model>:<chunk hash>`) lets a rebuild re-embed only
 * chunks whose text changed. Embedders with `fit` are fitted on the corpus
 * first; their model name changes with the corpus, which invalidates the cache.
 * Returns the store plus how many chunks were embedded vs served from cache.
 */
async function buildIndex(chunks, embedder, { cache = new Map() } = {}) {
  const texts = chunks.map(embeddingText);
  if (typeof embedder.fit === 'function') embedder.fit(texts);
  const key = (c) => `${embedder.model}:${c.hash}`;
  const missing = chunks.map((c, i) => i).filter((i) => !cache.has(key(chunks[i])));
  if (missing.length) {
    const vectors = await embedder.embed(missing.map((i) => texts[i]));
    missing.forEach((i, j) => cache.set(key(chunks[i]), vectors[j]));
  }
  const dims = chunks.length ? cache.get(key(chunks[0])).length : embedder.dims;
  const store = new VectorStore(dims);
  for (const c of chunks) store.add(c, cache.get(key(c)));
  return { store, embedded: missing.length, cached: chunks.length - missing.length, cache };
}

/** Embeds the query with the same embedder and returns scored chunks. */
async function search(store, embedder, query, options) {
  if (!query || !query.trim()) throw new Error('query must not be empty');
  const [vector] = await embedder.embed([query]);
  return store.search(vector, options);
}

module.exports = { VectorStore, buildIndex, search, cosineSimilarity };
