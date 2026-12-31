'use strict';
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);

/** Null when any step has no count: a total with a gap in it would look like a cheaper run. */
const sumTokens = (counts) => (counts.includes(null) ? null : sum(counts));

/**
 * Collects the step records of one run and writes each as one line of JSON.
 * Pass `onStep` to `runAgent`. Every line carries the run id, so runs can share a file.
 *
 * A failed write is reported once through `warn` and never stops the run: by then a tool
 * may already have changed something, and the user still has to hear about it.
 */
function createTrace({ writeLine, warn = console.error, runId = randomUUID(), clock = () => new Date() }) {
  const steps = [];
  let warned = false;

  return {
    onStep(record) {
      steps.push(record);
      try {
        writeLine(`${JSON.stringify({ time: clock().toISOString(), run: runId, ...record })}\n`);
      } catch (err) {
        if (!warned) warn(`Trace is incomplete: ${err.message}`);
        warned = true;
      }
    },

    totals() {
      const calls = steps.flatMap((s) => s.tools);
      return {
        run: runId,
        steps: steps.length,
        toolCalls: calls.filter((c) => c.result !== 'not_run').length,
        inputTokens: sumTokens(steps.map((s) => s.model.inputTokens)),
        outputTokens: sumTokens(steps.map((s) => s.model.outputTokens)),
        modelMs: sum(steps.map((s) => s.model.latencyMs)),
        toolMs: sum(calls.map((c) => c.latencyMs ?? 0)),
      };
    },
  };
}

/** Opens the file straight away, so a bad path fails before any model call is paid for. */
function createFileWriter(path) {
  const fd = fs.openSync(path, 'a', 0o600);
  return (line) => fs.appendFileSync(fd, line);
}

function formatTotals({ run, steps, toolCalls, inputTokens, outputTokens, modelMs, toolMs }) {
  const count = (n) => n ?? 'unknown';
  return `Run ${run}: ${steps} step(s), ${toolCalls} tool call(s), ` +
    `tokens ${count(inputTokens)} in / ${count(outputTokens)} out, model ${modelMs} ms, tools ${toolMs} ms`;
}

module.exports = { createTrace, createFileWriter, formatTotals };
