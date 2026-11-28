'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseEvalSet,
  loadEvalSet,
  scoreCase,
  summarize,
  runEval,
  formatReport,
  loadUnanswerable,
  runGuardrailCheck,
  expandGrid,
  runSweep,
  formatSweep,
} = require('../src/evaluate');
const { createEngine } = require('../src/engine');
const { loadConfig } = require('../src/config');
const { loadDocs } = require('../src/loadDocs');
const { chunkDocs } = require('../src/chunkMarkdown');

const evalCase = { id: 'c1', question: 'q?', expected: ['a.md#x'], facts: ['90 seconds'] };
const answered = (answer, citedIds, retrievedIds) => ({
  answered: true,
  answer,
  citations: citedIds.map((id, i) => ({ n: i + 1, id })),
  retrieved: retrievedIds.map((id, i) => ({ n: i + 1, id, score: 0.5 })),
});
const refused = (reason, retrievedIds = []) => ({
  answered: false,
  reason,
  answer: 'no',
  citations: [],
  retrieved: retrievedIds.map((id, i) => ({ n: i + 1, id, score: 0.2 })),
});

test('parseEvalSet validates shape, ids and fields', () => {
  assert.throws(() => parseEvalSet({}), /non-empty "cases"/);
  assert.throws(() => parseEvalSet({ cases: [{ question: 'q', expected: ['a'] }] }), /"id" is required/);
  assert.throws(() => parseEvalSet({ cases: [{ id: 'a', question: ' ', expected: ['a'] }] }), /"question" is required/);
  assert.throws(() => parseEvalSet({ cases: [{ id: 'a', question: 'q', expected: [] }] }), /"expected"/);
  assert.throws(() => parseEvalSet({ cases: [{ id: 'a', question: 'q', expected: ['x'], facts: [1] }] }), /"facts"/);
  const dup = { id: 'a', question: 'q', expected: ['x'] };
  assert.throws(() => parseEvalSet({ cases: [dup, dup] }), /duplicate id/);
  assert.deepEqual(parseEvalSet(JSON.stringify({ cases: [{ ...dup, question: ' q ' }] })), [
    { id: 'a', question: 'q', expected: ['x'], facts: [] },
  ]);
});

test('scoreCase records rank, citation and facts for a correct answer', () => {
  const s = scoreCase(evalCase, answered('It takes about 90 Seconds [2].', ['a.md#x'], ['b.md#y', 'a.md#x']));
  assert.equal(s.hit, true);
  assert.equal(s.rank, 2);
  assert.equal(s.reciprocalRank, 0.5);
  assert.equal(s.citedExpected, true);
  assert.deepEqual(s.missingFacts, []);
  assert.equal(s.correct, true);
});

test('scoreCase flags a wrong source and missing facts', () => {
  const s = scoreCase(evalCase, answered('Something else [1].', ['b.md#y'], ['b.md#y', 'a.md#x']));
  assert.equal(s.hit, true);
  assert.equal(s.citedExpected, false);
  assert.deepEqual(s.missingFacts, ['90 seconds']);
  assert.equal(s.correct, false);
});

test('scoreCase treats a refusal as a miss when the chunk was not retrieved', () => {
  const s = scoreCase(evalCase, refused('no_match'));
  assert.equal(s.hit, false);
  assert.equal(s.rank, null);
  assert.equal(s.reciprocalRank, 0);
  assert.equal(s.answered, false);
  assert.equal(s.reason, 'no_match');
  assert.equal(s.correct, false);
});

test('scoreCase counts any split part of an expected section as a hit', () => {
  const s = scoreCase(evalCase, answered('About 90 seconds [1].', ['a.md#x~2'], ['b.md#y', 'a.md#x~2']));
  assert.equal(s.rank, 2);
  assert.equal(s.citedExpected, true);
  assert.equal(s.correct, true);
  // a different section whose anchor only starts the same is not a match
  assert.equal(scoreCase(evalCase, answered('x [1].', ['a.md#xy'], ['a.md#xy'])).hit, false);
});

test('summarize computes hit rate, hit@1, MRR and answer metrics', () => {
  const sum = summarize([
    { hit: true, rank: 1, reciprocalRank: 1, answered: true, citedExpected: true, correct: true },
    { hit: true, rank: 2, reciprocalRank: 0.5, answered: true, citedExpected: false, correct: false },
    { hit: false, rank: null, reciprocalRank: 0, answered: false, citedExpected: false, correct: false },
    { hit: false, rank: null, reciprocalRank: 0, answered: false, citedExpected: false, correct: false },
  ]);
  assert.deepEqual(sum, {
    cases: 4,
    hitRate: 0.5,
    hitAt1: 0.25,
    mrr: 0.375,
    answerRate: 0.5,
    citationAccuracy: 0.5,
    answerAccuracy: 0.25,
  });
  assert.equal(summarize([]).hitRate, 0);
});

test('runEval asks every question in order and formats a report', async () => {
  const asked = [];
  const cases = parseEvalSet({
    cases: [
      { id: 'one', question: 'first', expected: ['a.md#x'], facts: ['yes'] },
      { id: 'two', question: 'second', expected: ['c.md#z'] },
    ],
  });
  const ask = async (q) => {
    asked.push(q);
    return q === 'first' ? answered('yes [1].', ['a.md#x'], ['a.md#x']) : refused('no_match');
  };
  const report = await runEval({ cases, ask });
  assert.deepEqual(asked, ['first', 'second']);
  assert.equal(report.summary.hitRate, 0.5);
  const text = formatReport(report, { topK: 5 });
  assert.match(text, /HIT  @1 +one +correct/);
  assert.match(text, /MISS miss +two +refused: no_match/);
  assert.match(text, /Retrieval hit rate@5: 50%/);
});

test('the bundled eval set loads and its expected chunk ids exist in the sample docs', async () => {
  const config = loadConfig({});
  const cases = await loadEvalSet(config.evalFile);
  assert.equal(cases.length, 10);
  const { ask } = await createEngine(config);
  const report = await runEval({ cases, ask });
  // Baseline for the offline hash embedder + extractive generator. A drop here is a retrieval regression.
  assert.ok(report.summary.hitRate >= 0.8, `hit rate ${report.summary.hitRate}`);
  const { docs } = await loadDocs(config.docsDir, config);
  const ids = new Set(chunkDocs(docs, { maxChars: config.chunkMaxChars }).map((c) => c.id));
  for (const c of cases) for (const id of c.expected) assert.ok(ids.has(id), `${c.id}: unknown chunk ${id}`);
});

test('runGuardrailCheck splits refusals by reason and lists false answers', async () => {
  const ask = async (q) => (q === 'a' ? refused('no_match') : q === 'b' ? refused('not_in_sources') : answered('oops [1].', ['x'], ['x']));
  assert.deepEqual(await runGuardrailCheck({ questions: ['a', 'b', 'c'], ask }), {
    questions: 3,
    blocked: 1,
    declined: 1,
    falseAnswers: ['c'],
  });
});

test('expandGrid returns every combination in a stable order', () => {
  assert.deepEqual(expandGrid({ chunkMaxChars: [200, 400], topK: [1], minScore: [0, 0.1] }), [
    { chunkMaxChars: 200, topK: 1, minScore: 0 },
    { chunkMaxChars: 200, topK: 1, minScore: 0.1 },
    { chunkMaxChars: 400, topK: 1, minScore: 0 },
    { chunkMaxChars: 400, topK: 1, minScore: 0.1 },
  ]);
});

test('runSweep builds one ask per setting and reports eval plus guardrail numbers', async () => {
  const cases = parseEvalSet({ cases: [{ id: 'one', question: 'first', expected: ['a.md#x'] }] });
  const settings = [];
  const rows = await runSweep({
    cases,
    unanswerable: ['off topic'],
    grid: { chunkMaxChars: [400], topK: [1, 3], minScore: [0.1] },
    makeAsk: async (s) => {
      settings.push(s);
      // pretend a larger top-k lets the off-topic question slip through
      return async (q) => (q === 'first' ? answered('ok [1].', ['a.md#x'], ['a.md#x']) : s.topK > 1 ? answered('x [1].', ['b'], ['b']) : refused('no_match'));
    },
  });
  assert.equal(settings.length, 2);
  assert.deepEqual(rows.map((r) => [r.topK, r.hitRate, r.blocked, r.falseAnswers]), [
    [1, 1, 1, 0],
    [3, 1, 0, 1],
  ]);
  const text = formatSweep(rows, { unanswerable: 1 });
  assert.match(text.split('\n')[0], /chars +top_k +min +hit@k .*blocked\/1 +false_ans/);
  assert.equal(text.split('\n').length, 3);
});

test('loadUnanswerable reads the bundled set and the default pipeline refuses most of it', async () => {
  const config = loadConfig({});
  const questions = await loadUnanswerable(config.unanswerableFile);
  assert.ok(questions.length >= 5);
  const { ask } = await createEngine(config);
  const guard = await runGuardrailCheck({ questions, ask });
  // Baseline: lexical retrieval lets topically close questions through. Raising this is a guardrail regression.
  assert.ok(guard.falseAnswers.length <= 2, `false answers: ${guard.falseAnswers.join(' | ')}`);
});
