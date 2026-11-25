'use strict';

/**
 * Embedding providers share one shape:
 *   { model: string, dims: number, embed(texts: string[]): Promise<Float32Array[]> }
 * Every returned vector is L2-normalised, so cosine similarity is a plain dot product.
 * An embedder may also expose `fit(texts)` to learn corpus statistics before indexing.
 */

const STOPWORDS = new Set(
  'a an and are as at be by can do does for from has have how i if in is it its of on or so that the their then this to was what when where which who why will with you your'.split(' '),
);

/** Lowercased word tokens with stopwords dropped and a light plural/tense suffix strip. */
function tokenize(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return words
    .filter((w) => !STOPWORDS.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w));
}

/** 32-bit FNV-1a hash. Deterministic across runs and machines. */
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function normalize(vec) {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  return vec;
}

/** Word unigrams and bigrams with their counts. */
function features(text) {
  const tokens = tokenize(text);
  const counts = new Map();
  const bump = (f) => counts.set(f, (counts.get(f) || 0) + 1);
  tokens.forEach((t, i) => {
    bump(t);
    if (i > 0) bump(`${tokens[i - 1]} ${t}`);
  });
  return counts;
}

/**
 * Offline embedder using the hashing trick over word unigrams and bigrams,
 * weighted by sublinear TF and, once `fit` has seen the corpus, by IDF.
 * Lexical rather than semantic, but deterministic, dependency-free and fast,
 * which makes it a good default for tests and a baseline for the eval later.
 */
function createHashEmbedder({ dims = 1024 } = {}) {
  if (!Number.isInteger(dims) || dims < 16) throw new Error('dims must be an integer >= 16');
  let idf = null; // Map<feature, weight>
  let unseenIdf = 1;
  let fingerprint = '';

  const embedOne = (text) => {
    const vec = new Float32Array(dims);
    for (const [feature, tf] of features(text)) {
      const h = fnv1a(feature);
      const sign = h & 0x80000000 ? -1 : 1; // signed hashing keeps collisions unbiased
      const weight = idf ? (idf.get(feature) ?? unseenIdf) : 1;
      vec[h % dims] += sign * (1 + Math.log(tf)) * weight;
    }
    return normalize(vec);
  };

  return {
    get model() {
      return `hash-${dims}${fingerprint && `-idf.${fingerprint}`}`;
    },
    dims,
    /** Learns IDF weights from the corpus. Vectors from before and after a fit are not comparable. */
    fit(texts) {
      const df = new Map();
      for (const t of texts) for (const f of features(t).keys()) df.set(f, (df.get(f) || 0) + 1);
      const n = texts.length;
      idf = new Map([...df].map(([f, d]) => [f, Math.log((n + 1) / (d + 1)) + 1]));
      unseenIdf = Math.log(n + 1) + 1;
      fingerprint = fnv1a([...df.keys()].sort().join('|') + n).toString(36);
    },
    embed: async (texts) => texts.map(embedOne),
  };
}

/**
 * Embedder for any HTTP endpoint that speaks the common
 * `POST { model, input: string[] } -> { data: [{ index, embedding }] }` shape.
 * Requests are batched; the key is read from config, never from source.
 */
function createHttpEmbedder({ url, model, apiKey, batchSize = 64, fetchImpl = globalThis.fetch }) {
  if (!url) throw new Error('RAG_EMBED_URL is required for the http embedder');
  if (!model) throw new Error('RAG_EMBED_MODEL is required for the http embedder');
  let dims = 0;

  async function embedBatch(input) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, input }),
    });
    if (!res.ok) throw new Error(`embedding request failed: ${res.status} ${await res.text().catch(() => '')}`.trim());
    const body = await res.json();
    if (!Array.isArray(body.data) || body.data.length !== input.length) {
      throw new Error(`embedding response had ${body.data?.length ?? 0} vectors for ${input.length} inputs`);
    }
    return [...body.data]
      .sort((a, b) => a.index - b.index)
      .map((d) => {
        const vec = normalize(Float32Array.from(d.embedding));
        if (dims && vec.length !== dims) throw new Error(`inconsistent embedding size ${vec.length}, expected ${dims}`);
        dims = vec.length;
        return vec;
      });
  }

  return {
    model,
    get dims() {
      return dims;
    },
    async embed(texts) {
      const out = [];
      for (let i = 0; i < texts.length; i += batchSize) out.push(...(await embedBatch(texts.slice(i, i + batchSize))));
      return out;
    },
  };
}

function createEmbedder(config) {
  if (config.embedProvider === 'hash') return createHashEmbedder({ dims: config.embedDims });
  if (config.embedProvider === 'http') {
    return createHttpEmbedder({ url: config.embedUrl, model: config.embedModel, apiKey: config.embedApiKey });
  }
  throw new Error(`unknown embed provider "${config.embedProvider}" (use hash or http)`);
}

module.exports = { createEmbedder, createHashEmbedder, createHttpEmbedder, tokenize, normalize, fnv1a };
