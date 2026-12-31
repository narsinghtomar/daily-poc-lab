'use strict';
const { createHttpModel } = require('./model');
const { createTools } = require('./tools');
const { createTerminalConfirm } = require('./confirm');
const { createTrace, createFileWriter, formatTotals } = require('./trace');
const { runAgent, DEFAULT_MAX_STEPS } = require('./loop');

async function main() {
  const task = process.argv.slice(2).join(' ').trim();
  if (!task) throw new Error('Usage: yarn agent "<task>"');

  const { env } = process;
  const model = createHttpModel({ url: env.AGENT_MODEL_URL, name: env.AGENT_MODEL_NAME, apiKey: env.AGENT_MODEL_KEY });
  const trace = createTrace({ writeLine: createFileWriter(env.AGENT_TRACE_FILE || 'agent-trace.log') });

  let result;
  try {
    result = await runAgent({
      task,
      model,
      tools: createTools({ baseUrl: env.TICKET_API_URL || 'http://127.0.0.1:4012' }),
      maxSteps: env.AGENT_MAX_STEPS ? Number(env.AGENT_MAX_STEPS) : DEFAULT_MAX_STEPS,
      confirmWrite: createTerminalConfirm(),
      onStep: trace.onStep,
    });
  } finally {
    // On stderr, so stdout holds only the answer. Also after a failure: those tokens were spent too.
    console.error(formatTotals(trace.totals()));
  }

  if (result.status === 'done') return console.log(result.answer);
  console.error(`Stopped without an answer: ${result.status} after ${result.steps} step(s)`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
