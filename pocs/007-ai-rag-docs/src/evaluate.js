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

/**
 * A section split for size gets ids like `a.md#x~2`. Any part of an expected
 * section counts as that section, so smaller chunk sizes are scored fairly.
 */
const sectionId = (id) => id.replace(/~\d+$/, '');

/** Scores one `ask()` result against its case. Pure, so it is easy to test. */
function scoreCase(evalCase, result) {
  const wanted = new Set(evalCase.expected.map(sectionId));
  const expected = { has: (id) => wanted.has(sectionId(id)) };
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

/** Reads a list of questions the docs do not answer: `{ questions: ["..."] }`. */
async function loadUnanswerable(file) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!data || !Array.isArray(data.questions) || !data.questions.every((q) => typeof q === 'string' && q.trim())) {
    throw new Error('unanswerable set must have a "questions" array of strings');
  }
  return data.questions.map((q) => q.trim());
}

/**
 * Guardrail check: asks questions the docs cannot answer and counts how each
 * was handled. `blocked` = stopped by the min-score cutoff before generation,
 * `declined` = the generator said the sources do not cover it, `falseAnswers`
 * = answered anyway (the number to keep at zero).
 */
async function runGuardrailCheck({ questions, ask }) {
  let blocked = 0;
  let declined = 0;
  const falseAnswers = [];
  for (const q of questions) {
    const r = await ask(q);
    if (r.answered) falseAnswers.push(q);
    else if (r.reason === 'no_match') blocked += 1;
    else declined += 1;
  }
  return { questions: questions.length, blocked, declined, falseAnswers };
}

/** Every combination of the grid values, in a stable order. */
function expandGrid({ chunkMaxChars, topK, minScore }) {
  const out = [];
  for (const c of chunkMaxChars) for (const k of topK) for (const m of minScore) out.push({ chunkMaxChars: c, topK: k, minScore: m });
  return out;
}

/**
 * Runs the eval (and the guardrail check, if questions are given) once per
 * setting. `makeAsk(setting)` builds an `ask` for that setting, so the sweep
 * measures the real pipeline rather than a re-implementation of it.
 */
async function runSweep({ cases, unanswerable = [], grid, makeAsk }) {
  const rows = [];
  for (const setting of expandGrid(grid)) {
    const ask = await makeAsk(setting);
    const { summary } = await runEval({ cases, ask });
    const guard = unanswerable.length ? await runGuardrailCheck({ questions: unanswerable, ask }) : null;
    rows.push({ ...setting, ...summary, falseAnswers: guard ? guard.falseAnswers.length : null, blocked: guard ? guard.blocked : null });
  }
  return rows;
}

/** One line per setting, aligned for the terminal. */
function formatSweep(rows, { unanswerable = 0 } = {}) {
  const head = ['chars', 'top_k', 'min', 'hit@k', 'hit@1', 'MRR', 'answered', 'accuracy'];
  if (unanswerable) head.push(`blocked/${unanswerable}`, 'false_ans');
  const body = rows.map((r) => {
    const cols = [r.chunkMaxChars, r.topK, r.minScore, pct(r.hitRate), pct(r.hitAt1), r.mrr.toFixed(3), pct(r.answerRate), pct(r.answerAccuracy)];
    if (unanswerable) cols.push(r.blocked, r.falseAnswers);
    return cols.map(String);
  });
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)));
  return [head, ...body].map((cols) => cols.map((c, i) => c.padStart(widths[i])).join('  ')).join('\n');
}

module.exports = {
  loadEvalSet,
  parseEvalSet,
  scoreCase,
  summarize,
  runEval,
  formatReport,
  loadUnanswerable,
  runGuardrailCheck,
  expandGrid,
  runSweep,
  formatSweep,
};
