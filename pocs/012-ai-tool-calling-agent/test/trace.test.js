'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { runAgent } = require('../src/agent/loop');
const { createHttpModel } = require('../src/agent/model');
const { createTrace, createFileWriter, formatTotals } = require('../src/agent/trace');

const call = (name, args) => ({ id: name, function: { name, arguments: JSON.stringify(args) } });
const wants = (calls, tokens, finishReason = 'tool_calls') => ({ message: { role: 'assistant', tool_calls: calls }, finishReason, tokens });
const says = (content, tokens) => ({ message: { role: 'assistant', content }, finishReason: 'stop', tokens });

const parameters = { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: false };
const read = { name: 'read', readOnly: true, parameters, run: async () => ({ ok: true }) };
const write = { name: 'write', parameters, run: async () => ({ ok: true }) };

/** Runs the agent on scripted replies. A reply that is an Error is thrown. */
async function traceRun(replies, options = {}) {
  const lines = [];
  const trace = createTrace({ writeLine: (line) => lines.push(line), runId: 'r1', clock: () => new Date(0) });
  const queue = [...replies];
  const model = {
    async chat() {
      const reply = queue.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  let error = null;
  try {
    await runAgent({ task: 'secret task', model, tools: [read, write], onStep: trace.onStep, ...options });
  } catch (err) {
    error = err;
  }
  return { records: lines.map((line) => JSON.parse(line)), raw: lines.join(''), totals: trace.totals(), error };
}

test('writes one line per step with tokens, latency and tool results', async () => {
  const { records, totals } = await traceRun([
    wants([call('read', { text: 'a' }), call('write', {}), call('nope', {}), call('read', { text: 1 })], { input: 100, output: 20 }),
    says('Done', { input: 180, output: 5 }),
  ]);

  assert.deepEqual(records.map((r) => [r.run, r.time, r.step, r.outcome]), [
    ['r1', '1970-01-01T00:00:00.000Z', 1, 'tools'],
    ['r1', '1970-01-01T00:00:00.000Z', 2, 'done'],
  ]);
  assert.equal(records[0].model.finishReason, 'tool_calls');
  assert.ok(Number.isInteger(records[0].model.latencyMs));
  assert.deepEqual(records[0].tools.map((t) => [t.name, t.args, t.result, t.latencyMs !== null]), [
    ['read', ['text'], 'ok', true],
    ['write', [], 'not_approved', false],
    ['nope', [], 'unknown_tool', false],
    ['read', ['text'], 'invalid_arguments', false],
  ]);
  assert.deepEqual([totals.steps, totals.toolCalls, totals.inputTokens, totals.outputTokens], [2, 4, 280, 25]);
});

test('the task, argument values, tool results and the answer are not in the trace', async () => {
  const leaky = { ...read, run: async () => ({ email: 'secret result' }) };
  const { raw } = await traceRun([wants([call('read', { text: 'secret value' })]), says('secret answer')], { tools: [leaky] });
  assert.doesNotMatch(raw, /secret/);
});

test('waiting for approval is not counted as tool time', async () => {
  const { records } = await traceRun([wants([call('write', {})]), says('ok')], {
    confirmWrite: async () => { await sleep(60); return true; },
  });
  const [tool] = records[0].tools;
  assert.equal(tool.result, 'ok');
  assert.ok(tool.approvalMs >= 50, `approval took ${tool.approvalMs}`);
  assert.ok(tool.latencyMs < tool.approvalMs, `tool took ${tool.latencyMs}`);
});

test('calls that were skipped are shown as not run', async () => {
  const lastStep = await traceRun([wants([call('write', {})])], { maxSteps: 1 });
  const cutOff = await traceRun([wants([{ id: 'half' }], undefined, 'length')]);
  assert.equal(lastStep.records[0].outcome, 'max_steps');
  assert.equal(cutOff.records[0].outcome, 'incomplete');
  for (const { records, totals } of [lastStep, cutOff]) {
    assert.equal(records[0].tools[0].result, 'not_run');
    assert.equal(totals.toolCalls, 0);
  }
});

test('a step that throws is still traced, and the error still reaches the caller', async () => {
  const modelDown = await traceRun([new Error('down')]);
  assert.match(modelDown.error.message, /down/);
  assert.equal(modelDown.records[0].outcome, 'failed');
  assert.ok(Number.isInteger(modelDown.records[0].model.latencyMs));

  const cancelled = await traceRun([wants([call('read', {}), call('write', {})])], {
    confirmWrite: async () => { throw new Error('cancelled'); },
  });
  assert.match(cancelled.error.message, /cancelled/);
  assert.equal(cancelled.records[0].outcome, 'failed');
  assert.deepEqual(cancelled.records[0].tools.map((t) => t.result), ['ok', 'not_run']);

  const broken = { ...read, run: async () => { throw new Error('bug'); } };
  const crashed = await traceRun([wants([call('read', {})])], { tools: [broken] });
  assert.equal(crashed.records[0].tools[0].result, 'failed');
});

test('missing token counts are unknown, not zero', async () => {
  const { records, totals } = await traceRun([wants([call('read', {})], { input: 10, output: 2 }), says('ok')]);
  assert.equal(records[1].model.inputTokens, null);
  assert.equal(totals.inputTokens, null);
  assert.match(formatTotals(totals), /tokens unknown in \/ unknown out/);

  const model = createHttpModel({
    url: 'http://m.test',
    name: 'm',
    fetchImpl: async () => Response.json({ choices: [{ message: { content: 'x' } }] }),
  });
  assert.deepEqual((await model.chat({ messages: [], tools: [] })).tokens, { input: null, output: null });
});

test('a failing trace warns once and does not stop the run', async () => {
  const warnings = [];
  const trace = createTrace({
    writeLine: () => { throw new Error('disk full'); },
    warn: (message) => warnings.push(message),
  });
  const replies = [wants([call('read', {})]), says('ok')];
  const model = { chat: async () => replies.shift() };
  const result = await runAgent({ task: 'x', model, tools: [read], onStep: trace.onStep });
  assert.equal(result.status, 'done');
  assert.deepEqual(warnings, ['Trace is incomplete: disk full']);
});

test('the file writer adds to an existing file and refuses a bad path at the start', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'trace.log');
  createFileWriter(file)('one\n');
  createFileWriter(file)('two\n');
  assert.equal(fs.readFileSync(file, 'utf8'), 'one\ntwo\n');
  assert.throws(() => createFileWriter(path.join(dir, 'missing', 'trace.log')), /ENOENT/);
});
