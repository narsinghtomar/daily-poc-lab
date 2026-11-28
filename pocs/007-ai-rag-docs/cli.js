#!/usr/bin/env node
'use strict';

const { loadConfig } = require('./src/config');
const { loadDocs } = require('./src/loadDocs');
const { chunkDocs } = require('./src/chunkMarkdown');
const { createEmbedder } = require('./src/embeddings');
const { buildIndex, search: searchIndex } = require('./src/vectorStore');
const { createEngine } = require('./src/engine');
const { createServer } = require('./src/server');
const { loadEvalSet, runEval, formatReport, loadUnanswerable, runSweep, formatSweep } = require('./src/evaluate');

async function list() {
  const config = loadConfig();
  const { docs, skipped } = await loadDocs(config.docsDir, config);
  for (const d of docs) console.log(`${d.id.padEnd(36)} ${String(d.bytes).padStart(6)} B  ${d.hash}  ${d.title}`);
  for (const s of skipped) console.warn(`skipped ${s.id}: ${s.reason}`);
  console.log(`\n${docs.length} doc(s) loaded from ${config.docsDir}`);
}

async function chunks() {
  const config = loadConfig();
  const { docs } = await loadDocs(config.docsDir, config);
  const all = chunkDocs(docs, { maxChars: config.chunkMaxChars });
  for (const c of all) {
    const lines = `L${c.startLine}-${c.endLine}`.padEnd(9);
    console.log(`${c.id.padEnd(52)} ${lines} ${String(c.chars).padStart(5)} ch  ${c.headingPath.join(' > ')}`);
  }
  console.log(`\n${all.length} chunk(s) from ${docs.length} doc(s), max ${config.chunkMaxChars} chars`);
}

async function search(query) {
  if (!query) throw new Error('Usage: rag-docs search "<question>"');
  const config = loadConfig();
  const { docs } = await loadDocs(config.docsDir, config);
  const embedder = createEmbedder(config);
  const started = Date.now();
  const { store } = await buildIndex(chunkDocs(docs, { maxChars: config.chunkMaxChars }), embedder);
  const indexMs = Date.now() - started;
  const results = await searchIndex(store, embedder, query, { topK: config.topK, minScore: config.minScore });
  if (!results.length) console.log(`No chunk scored above ${config.minScore}.`);
  for (const { chunk, score } of results) {
    console.log(`${score.toFixed(3)}  ${chunk.docId}:${chunk.startLine}-${chunk.endLine}  ${chunk.headingPath.join(' > ')}`);
    console.log(`       ${chunk.text.replace(/\s+/g, ' ').slice(0, 110)}`);
  }
  console.log(`\n${store.size} chunk(s) indexed with ${embedder.model} in ${indexMs} ms, top ${config.topK}, min score ${config.minScore}`);
}

async function ask(question) {
  if (!question) throw new Error('Usage: rag-docs ask "<question>"');
  const { ask: answer, info } = await createEngine(loadConfig());
  const result = await answer(question);
  console.log(result.answered ? result.answer : `Refused (${result.reason}): ${result.answer}`);
  if (result.citations.length) console.log('\nSources:');
  for (const c of result.citations) console.log(`  [${c.n}] ${c.source}  ${c.headingPath.join(' > ')}  (score ${c.score})`);
  console.log(`\n${info.chunks} chunk(s), ${info.embedder}, generator ${info.generator}, ${result.retrieved.length} retrieved`);
}

async function evaluate(flags) {
  const config = loadConfig();
  if (config.evalMinHitRate < 0) throw new Error('RAG_EVAL_MIN_HIT_RATE must be between 0 and 1');
  const cases = await loadEvalSet(config.evalFile);
  const { ask: answer, info } = await createEngine(config);
  const report = await runEval({ cases, ask: answer });
  if (flags === '--json') console.log(JSON.stringify({ config: { ...info, topK: config.topK, minScore: config.minScore }, ...report }, null, 2));
  else {
    console.log(formatReport(report, { topK: config.topK }));
    console.log(`${info.chunks} chunk(s), ${info.embedder}, generator ${info.generator}, min score ${config.minScore}`);
  }
  if (report.summary.hitRate < config.evalMinHitRate) {
    console.error(`Hit rate ${report.summary.hitRate} is below RAG_EVAL_MIN_HIT_RATE=${config.evalMinHitRate}`);
    process.exitCode = 1;
  }
}

/** Parses `--chars 200,1200 --k 1,5 --min 0,0.1` into sweep grid values. */
function parseGrid(flags, config) {
  const grid = { chunkMaxChars: [200, 400, 1200], topK: [1, 3, 5], minScore: [0, 0.1, 0.2] };
  const keys = { '--chars': 'chunkMaxChars', '--k': 'topK', '--min': 'minScore' };
  const parts = flags ? flags.split(/\s+/) : [];
  for (let i = 0; i < parts.length; i += 2) {
    const key = keys[parts[i]];
    const values = (parts[i + 1] || '').split(',').filter(Boolean).map(Number);
    if (!key || !values.length || values.some((v) => !Number.isFinite(v))) {
      throw new Error('Usage: rag-docs sweep [--chars 200,400,1200] [--k 1,3,5] [--min 0,0.1,0.2]');
    }
    grid[key] = values;
  }
  // Reuse config validation so a sweep cannot run a setting the server would reject.
  for (const c of grid.chunkMaxChars) loadConfig({ RAG_CHUNK_MAX_CHARS: String(c) });
  for (const k of grid.topK) loadConfig({ RAG_TOP_K: String(k) });
  for (const m of grid.minScore) loadConfig({ RAG_MIN_SCORE: String(m) });
  return grid;
}

async function sweep(flags) {
  const config = loadConfig();
  const grid = parseGrid(flags, config);
  const cases = await loadEvalSet(config.evalFile);
  const unanswerable = await loadUnanswerable(config.unanswerableFile);
  const rows = await runSweep({
    cases,
    unanswerable,
    grid,
    makeAsk: async (s) => (await createEngine({ ...config, ...s })).ask,
  });
  console.log(formatSweep(rows, { unanswerable: unanswerable.length }));
  console.log(`\n${cases.length} answerable + ${unanswerable.length} unanswerable question(s), ${config.embedProvider} embedder, ${config.genProvider} generator`);
}

async function serve() {
  const config = loadConfig();
  const { ask: answer, info } = await createEngine(config);
  const server = createServer({ ask: answer, info });
  server.listen(config.port, () => {
    console.log(`Indexed ${info.chunks} chunk(s) from ${info.docs} doc(s) in ${info.indexMs} ms`);
    console.log(`POST http://localhost:${config.port}/answer  { "question": "..." }`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

const commands = { list, chunks, search, ask, eval: evaluate, sweep, serve };
const [cmd, ...rest] = process.argv.slice(2);
if (!commands[cmd]) {
  console.log('Usage: rag-docs <list|chunks|search "<question>"|ask "<question>"|eval [--json]|sweep [--chars a,b] [--k a,b] [--min a,b]|serve>');
  process.exit(cmd ? 1 : 0);
}
commands[cmd](rest.join(' ').trim()).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
