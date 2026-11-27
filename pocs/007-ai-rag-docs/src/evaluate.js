'use strict';

const fs = require('node:fs/promises');

/**
 * Reads and validates an eval set: `{ cases: [{ id, question, expected[], facts[] }] }`.
 * `expected` holds the chunk ids that contain the answer; `facts` are phrases a
 * correct answer must contain (matched case-insensitively).
 */
function parseEvalSet(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || !Array.isArray(data.cases) || !data.cases.length) throw new Error('eval set must have a non-empty "cases" array');
  const seen = new Set();
  return data.cases.map((c, i) => {
    const where = `case ${i + 1}${c && c.id ? ` (${c.id})` : ''}`;
    if (!c || typeof c.id !== 'string' || !c.id) throw new Error(`${where}: "id" is required`);
    if (seen.has(c.id)) throw new Error(`${where}: duplicate id`);
    seen.add(c.id);
    if (typeof c.question !== 'string' || !c.question.trim()) throw new Error(`${where}: "question" is required`);
    const strings = (v) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s.trim());
    if (!strings(c.expected)) throw new Error(`${where}: "expected" must be a non-empty array of chunk ids`);
    if (c.facts !== undefined && !strings(c.facts)) throw new Error(`${where}: "facts" must be a non-empty array of strings`);
    return Object.freeze({ id: c.id, question: c.question.trim(), expected: [...c.expected], facts: [...(c.facts || [])] });
  });
}

async function loadEvalSet(file) {
  return parseEvalSet(await fs.readFile(file, 'utf8'));
}

/** Scores one `ask()` result against its case. Pure, so it is easy to test. */
function scoreCase(evalCase, result) {
  const expected = new Set(evalCase.expected);
  const retrievedIds = result.retrieved.map((r) => r.id);
  const idx = retrievedIds.findIndex((id) => expected.has(id));
  const rank = idx === -1 ? null : idx + 1;
  const answer = result.answered ? result.answer.toLowerCase() : '';
  const missingFacts = result.answered ? evalCase.facts.filter((f) => !answer.includes(f.toLowerCase())) : [...evalCase.facts];
  return {
    id: evalCase.id,
    question: evalCase.question,
    hit: rank !== null,
    rank,
    reciprocalRank: rank ? 1 / rank : 0,
    answered: result.answered,
    reason: result.answered ? null : result.reason,
    citedExpected: result.answered && result.citations.some((c) => expected.has(c.id)),
    factsFound: evalCase.facts.length - missingFacts.length,
    missingFacts,
    correct: result.answered && missingFacts.length === 0 && result.citations.some((c) => expected.has(c.id)),
    retrieved: retrievedIds,
  };
}

const ratio = (n, d) => (d ? Number((n / d).toFixed(4)) : 0);

/** Aggregates case scores into the headline numbers. */
function summarize(scores) {
  const n = scores.length;
  const count = (fn) => scores.filter(fn).length;
  return {
    cases: n,
    hitRate: ratio(count((s) => s.hit), n),
    hitAt1: ratio(count((s) => s.rank === 1), n),
    mrr: ratio(scores.reduce((sum, s) => sum + s.reciprocalRank, 0), n),
    answerRate: ratio(count((s) => s.answered), n),
    citationAccuracy: ratio(count((s) => s.citedExpected), count((s) => s.answered)),
    answerAccuracy: ratio(count((s) => s.correct), n),
  };
}

/**
 * Runs every case through `ask` sequentially (keeps load on a hosted model
 * predictable) and returns per-case scores plus a summary.
 */
async function runEval({ cases, ask }) {
  const scores = [];
  for (const c of cases) scores.push(scoreCase(c, await ask(c.question)));
  return { summary: summarize(scores), cases: scores };
}

const pct = (x) => `${(x * 100).toFixed(0)}%`;

/** Plain-text report for the terminal. */
function formatReport({ summary, cases }, { topK } = {}) {
  const lines = cases.map((s) => {
    const rank = s.rank ? `@${s.rank}` : 'miss';
    const outcome = s.correct ? 'correct' : s.answered ? (s.citedExpected ? 'missing facts' : 'wrong source') : `refused: ${s.reason}`;
    const detail = s.missingFacts.length && s.answered ? `  (missing: ${s.missingFacts.join(', ')})` : '';
    return `${s.hit ? 'HIT ' : 'MISS'} ${rank.padEnd(5)} ${s.id.padEnd(22)} ${outcome}${detail}`;
  });
  const k = topK ? `@${topK}` : '';
  return [
    ...lines,
    '',
    `Retrieval hit rate${k}: ${pct(summary.hitRate)}  (hit@1 ${pct(summary.hitAt1)}, MRR ${summary.mrr.toFixed(3)})`,
    `Answered:           ${pct(summary.answerRate)}  (cited the expected chunk in ${pct(summary.citationAccuracy)} of answers)`,
    `Answer accuracy:    ${pct(summary.answerAccuracy)}  (answered, cited the expected chunk and stated every fact)`,
    `${summary.cases} case(s)`,
  ].join('\n');
}

module.exports = { loadEvalSet, parseEvalSet, scoreCase, summarize, runEval, formatReport };
