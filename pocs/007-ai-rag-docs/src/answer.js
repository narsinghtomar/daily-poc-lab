'use strict';

const { tokenize } = require('./embeddings');
const { search } = require('./vectorStore');

/** Sentinel a generator returns when the sources do not answer the question. */
const NO_ANSWER = 'NO_ANSWER';

const REFUSALS = Object.freeze({
  no_match: 'I could not find anything in the docs about that.',
  not_in_sources: 'The closest docs do not answer that question.',
  uncited: 'I could not produce an answer backed by a cited source.',
});

/** `operations/rollbacks.md:9-13`, the human-readable citation for a chunk. */
function sourceRef(chunk) {
  return `${chunk.docId}:${chunk.startLine}-${chunk.endLine}`;
}

/**
 * Grounded prompt for an LLM generator. Sources are numbered so the model can
 * cite them as [n]; anything outside them must be refused with NO_ANSWER.
 */
function buildPrompt(question, sources) {
  const blocks = sources.map(
    (s) => `[${s.n}] ${sourceRef(s.chunk)} (${s.chunk.headingPath.join(' > ')})\n${s.chunk.text}`,
  );
  const system = [
    'You answer questions using only the numbered sources provided.',
    'Cite the source of every sentence with its number in square brackets, for example [2].',
    `If the sources do not contain the answer, reply with exactly ${NO_ANSWER} and nothing else.`,
    'Do not use outside knowledge. Keep the answer short.',
  ].join(' ');
  const user = `Sources:\n\n${blocks.join('\n\n')}\n\nQuestion: ${question}`;
  return { system, user };
}

/** Splits chunk text into plain sentences (list markers and inline code ticks removed). */
function sentences(text) {
  return text
    .split(/\n{2,}|\n(?=\s*(?:[-*+]|\d+\.)\s)/)
    .map((block) => block.replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '').replace(/\s+/g, ' ').trim())
    .filter((block) => block && !block.startsWith('```') && !block.startsWith('|'))
    .flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z`"(])/))
    .map((s) => s.replace(/`/g, '').trim())
    .filter((s) => s.length > 2);
}

/**
 * Offline, deterministic generator: picks the sentences from the retrieved
 * chunks that share the most terms with the question and cites each one.
 * It cannot invent text, which makes it a safe default and a baseline for the
 * eval. Returns NO_ANSWER when no sentence covers enough of the question.
 */
function createExtractiveGenerator({ maxSentences = 2, minCoverage = 0.3 } = {}) {
  return {
    name: 'extractive',
    async generate(question, sources) {
      const qTerms = new Set(tokenize(question));
      if (!qTerms.size) return NO_ANSWER;
      const candidates = [];
      sources.forEach((s, rank) => {
        const heading = new Set(tokenize(s.chunk.headingPath.join(' ')));
        sentences(s.chunk.text).forEach((sentence, pos) => {
          const terms = new Set(tokenize(sentence));
          let hits = 0;
          for (const t of qTerms) if (terms.has(t)) hits += 1;
          else if (heading.has(t)) hits += 0.5; // the section heading gives the sentence its topic
          const coverage = hits / qTerms.size;
          if (coverage > 0) candidates.push({ n: s.n, sentence, coverage, score: coverage * (1 + s.score), rank, pos });
        });
      });
      const best = candidates.sort((a, b) => b.score - a.score || a.rank - b.rank || a.pos - b.pos);
      if (!best.length || best[0].coverage < minCoverage) return NO_ANSWER;
      return best
        .slice(0, maxSentences)
        .filter((c) => c.coverage >= minCoverage)
        .sort((a, b) => a.rank - b.rank || a.pos - b.pos) // read in source order
        .map((c) => `${c.sentence.replace(/[.!?]?$/, '')} [${c.n}].`)
        .join(' ');
    },
  };
}

/**
 * LLM generator for any endpoint that speaks the common chat-completions shape:
 * `POST { model, messages, temperature } -> { choices: [{ message: { content } }] }`.
 * The key comes from config, never from source.
 */
function createHttpGenerator({ url, model, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
  if (!url) throw new Error('RAG_GEN_URL is required for the http generator');
  if (!model) throw new Error('RAG_GEN_MODEL is required for the http generator');
  return {
    name: `http:${model}`,
    async generate(question, sources) {
      const { system, user } = buildPrompt(question, sources);
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`generation request failed: ${res.status}`);
      const body = await res.json();
      const content = body?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error('generation response had no message content');
      return content.trim();
    },
  };
}

function createGenerator(config) {
  if (config.genProvider === 'extractive') return createExtractiveGenerator();
  if (config.genProvider === 'http') {
    return createHttpGenerator({ url: config.genUrl, model: config.genModel, apiKey: config.genApiKey });
  }
  throw new Error(`unknown generator "${config.genProvider}" (use extractive or http)`);
}

/** Citation numbers used in an answer, e.g. "a [1] b [2, 3]" -> [1, 2, 3]. */
function citedNumbers(text) {
  const out = new Set();
  for (const m of text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    for (const n of m[1].split(',')) out.add(Number(n));
  }
  return [...out].sort((a, b) => a - b);
}

function refusal(reason, question, retrieved) {
  return { answered: false, question, reason, answer: REFUSALS[reason], citations: [], retrieved };
}

/**
 * Retrieve, generate, then verify. The answer is only returned when it cites at
 * least one retrieved source and every citation points at a real source;
 * otherwise the caller gets a refusal with a machine-readable reason.
 */
async function answerQuestion({ question, store, embedder, generator, topK = 5, minScore = 0.1 }) {
  const q = typeof question === 'string' ? question.trim() : '';
  if (!q) throw new Error('question must not be empty');

  const hits = await search(store, embedder, q, { topK, minScore });
  const sources = hits.map((h, i) => ({ n: i + 1, chunk: h.chunk, score: h.score }));
  const retrieved = sources.map((s) => ({ n: s.n, id: s.chunk.id, score: Number(s.score.toFixed(4)) }));
  if (!sources.length) return refusal('no_match', q, retrieved);

  const text = (await generator.generate(q, sources)).trim();
  if (!text || text === NO_ANSWER || text.startsWith(NO_ANSWER)) return refusal('not_in_sources', q, retrieved);

  const cited = citedNumbers(text);
  const valid = cited.length > 0 && cited.every((n) => n >= 1 && n <= sources.length);
  if (!valid) return refusal('uncited', q, retrieved);

  return {
    answered: true,
    question: q,
    answer: text,
    citations: cited.map((n) => {
      const { chunk, score } = sources[n - 1];
      return { n, id: chunk.id, source: sourceRef(chunk), headingPath: chunk.headingPath, score: Number(score.toFixed(4)) };
    }),
    retrieved,
  };
}

module.exports = {
  NO_ANSWER,
  REFUSALS,
  answerQuestion,
  buildPrompt,
  citedNumbers,
  createExtractiveGenerator,
  createGenerator,
  createHttpGenerator,
  sentences,
  sourceRef,
};
