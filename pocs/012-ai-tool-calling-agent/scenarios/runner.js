'use strict';
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/api/app');
const { createTicketStore } = require('../src/api/ticketStore');
const { createTools } = require('../src/agent/tools');
const { createHttpModel } = require('../src/agent/model');
const { runAgent } = require('../src/agent/loop');

/** One short line per tool result, for `sees` and for the printed conversation. */
function summarize({ error, items, id }) {
  if (error) {
    const details = error.details?.map((d) => `${d.field} ${d.message}`).join('; ');
    return `error ${error.code}${details ? ` (${details})` : ''}`;
  }
  if (items) return `found ${items.map((t) => t.id).join(', ') || 'nothing'}`;
  return `ticket ${id}`;
}

/** The tool messages after the last assistant message, checked the way real endpoints check them. */
function newToolResults(messages) {
  const last = messages.findLastIndex((m) => m.role === 'assistant');
  if (last === -1) return [];
  const results = messages.slice(last + 1);
  assert.deepEqual(
    results.map((m) => m.tool_call_id),
    messages[last].tool_calls.map((c) => c.id),
    'every tool call needs exactly one result',
  );
  return results.map((m) => summarize(JSON.parse(m.content)));
}

/**
 * A stand-in for the model endpoint that plays `turns` in order. It is strict: a wrong tool result
 * or one request too many is a problem with the scenario, not something to play along with.
 */
function createScriptedEndpoint(turns, log) {
  let played = 0;
  let problem = null;

  function play({ messages }) {
    const step = played + 1;
    const turn = turns[played++];
    assert.ok(turn, `The script has ${turns.length} turn(s), but the agent asked for turn ${step}`);

    const seen = newToolResults(messages);
    for (const line of seen) log(`  result   ${line}`);
    assert.deepEqual(seen, turn.sees ?? [], `Turn ${step} was sent other tool results than the script expects`);

    if (turn.httpStatus) {
      log(`  model    HTTP ${turn.httpStatus}`);
      return new Response(null, { status: turn.httpStatus });
    }
    for (const [name, args] of turn.calls ?? []) log(`  model    ${name} ${JSON.stringify(args)}`);
    if (turn.answer) log(`  model    ${turn.answer}`);

    const toolCalls = turn.calls?.map(([name, args], i) => ({
      id: `call-${step}-${i + 1}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }));
    return Response.json({
      choices: [{
        message: { role: 'assistant', content: turn.answer ?? null, ...(toolCalls && { tool_calls: toolCalls }) },
        finish_reason: toolCalls ? 'tool_calls' : 'stop',
      }],
    });
  }

  return {
    async fetch(_url, init) {
      try {
        return play(JSON.parse(init.body));
      } catch (err) {
        problem = err; // Kept, because the agent would report it as an ordinary model failure.
        throw err;
      }
    },
    assertFollowed() {
      if (problem) throw problem;
      assert.equal(played, turns.length, `The agent used ${played} of ${turns.length} scripted turns`);
    },
  };
}

/** Sends the request, then fails for a write as if the connection dropped before the reply. */
async function fetchLosingWriteReplies(url, init) {
  const res = await fetch(url, init);
  if (init.method === 'GET') return res;
  await res.arrayBuffer();
  throw new TypeError('connection lost');
}

/**
 * Runs one scenario with the real loop, tools, model client and ticket API. Only the model's replies
 * and the user's approval are scripted. Rejects when the conversation or the outcome differs from the script.
 */
async function runScenario(scenario, { log = () => {} } = {}) {
  const store = createTicketStore({ tickets: scenario.tickets });
  const allTickets = () => store.search({ limit: Infinity }).items;
  const before = new Set(allTickets().map((t) => t.id));

  const endpoint = createScriptedEndpoint(scenario.turns, log);
  const steps = [];
  const asked = [];
  const server = createApp({ store }).listen(0, '127.0.0.1');
  await once(server, 'listening');

  let status;
  try {
    log(`  user     ${scenario.task}`);
    ({ status } = await runAgent({
      task: scenario.task,
      model: createHttpModel({ url: 'http://model.test', name: 'scripted', fetchImpl: endpoint.fetch }),
      tools: createTools({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        fetchImpl: scenario.loseWriteReply ? fetchLosingWriteReplies : fetch,
      }),
      maxSteps: scenario.maxSteps,
      confirmWrite: async ({ name }) => {
        asked.push(name);
        log(`  approval ${name}: ${scenario.approve ? 'yes' : 'no'}`);
        return scenario.approve === true;
      },
      onStep: (record) => steps.push(record),
    }));
  } catch (err) {
    status = `failed: ${err.message}`;
  } finally {
    server.closeAllConnections();
    server.close();
  }
  log(`  end      ${status}`);

  endpoint.assertFollowed();
  const outcome = {
    status,
    tools: steps.flatMap((s) => s.tools).map((t) => `${t.name}: ${t.result}`),
    asked,
    created: allTickets().filter((t) => !before.has(t.id)).map((t) => t.title),
  };
  assert.deepEqual(outcome, scenario.expect, 'The run ended differently than the scenario expects');
}

module.exports = { runScenario };
