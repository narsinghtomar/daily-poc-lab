'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const { createApp } = require('../src/api/app');
const { createTicketStore } = require('../src/api/ticketStore');
const { createTools } = require('../src/agent/tools');
const { createHttpModel } = require('../src/agent/model');
const { createArgsCheck } = require('../src/agent/argsCheck');
const { createTerminalConfirm } = require('../src/agent/confirm');
const { runAgent } = require('../src/agent/loop');

const call = (name, args, id = 'c1') => ({
  id,
  type: 'function',
  function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
});
const wants = (...calls) => ({
  message: { role: 'assistant', content: null, tool_calls: calls },
  finishReason: 'tool_calls',
});
const says = (content, finishReason = 'stop') => ({ message: { role: 'assistant', content }, finishReason });

/** Plays the replies in order and repeats the last one. Keeps what it was sent. */
function scriptedModel(...replies) {
  const seen = [];
  return {
    seen,
    async chat({ messages }) {
      seen.push(structuredClone(messages));
      return replies[Math.min(seen.length, replies.length) - 1];
    },
  };
}

/** Runs `fn` with tools that talk to a fresh ticket API over HTTP. */
async function withTools(fn) {
  const store = createTicketStore();
  const server = createApp({ store }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await fn({ store, tools: createTools({ baseUrl: `http://127.0.0.1:${server.address().port}` }) });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const toolResults = (messages) => messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
const approve = async () => true;
const countTickets = (store) => store.search({ limit: 1 }).total;

test('answers without tools in one step', async () => {
  const result = await runAgent({ task: 'hi', model: scriptedModel(says('Hello')), tools: [] });
  assert.deepEqual([result.status, result.answer, result.steps], ['done', 'Hello', 1]);
});

test('runs each tool against the API and sends the results back', () => withTools(async ({ store, tools }) => {
  const model = scriptedModel(
    wants(call('search_tickets', { q: 'mobile', status: 'open', limit: 3 })),
    wants(call('get_ticket', { id: 'T-1' }, 'c2'), call('create_ticket', { title: 'Follow up' }, 'c3')),
    says('Created T-6'),
  );
  const result = await runAgent({ task: 'Follow up on the mobile bug', model, tools, confirmWrite: approve });

  assert.deepEqual([result.status, result.answer, result.steps], ['done', 'Created T-6', 3]);
  const [search, ticket, created] = toolResults(model.seen[2]);
  assert.deepEqual(search.items.map((t) => t.id), ['T-1']);
  assert.equal(ticket.id, 'T-1');
  assert.equal(created.id, 'T-6');
  assert.equal(store.get('T-6').title, 'Follow up');
  assert.deepEqual(model.seen[2].map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool', 'tool']);
  assert.deepEqual(model.seen[2].filter((m) => m.role === 'tool').map((m) => m.tool_call_id), ['c1', 'c2', 'c3']);
}));

test('a model that never stops asking for tools is stopped at maxSteps', () => withTools(async ({ tools }) => {
  const model = scriptedModel(wants(call('get_ticket', { id: 'T-1' })));
  const result = await runAgent({ task: 'loop', model, tools, maxSteps: 3 });
  assert.deepEqual([result.status, result.answer, result.steps], ['max_steps', null, 3]);
  assert.equal(model.seen.length, 3);
}));

test('a write asked for on the last step is not run', () => withTools(async ({ store, tools }) => {
  const model = scriptedModel(wants(call('create_ticket', { title: 'Too late' })));
  const result = await runAgent({ task: 'create', model, tools, maxSteps: 1, confirmWrite: approve });
  assert.equal(result.status, 'max_steps');
  assert.equal(countTickets(store), 5);
}));

test('an answer on the last allowed step still counts', () => withTools(async ({ tools }) => {
  const model = scriptedModel(wants(call('get_ticket', { id: 'T-1' })), says('It is open'));
  assert.equal((await runAgent({ task: 'status', model, tools, maxSteps: 2 })).status, 'done');
}));

test('bad calls come back to the model as errors and the loop goes on', () => withTools(async ({ tools }) => {
  const model = scriptedModel(
    wants(
      call('delete_ticket', {}, 'a'),
      call('get_ticket', '{"id":', 'b'),
      call('get_ticket', 'null', 'c'),
      call('search_tickets', { status: 'done', state: 'open' }, 'd'),
      call('get_ticket', { id: 'T-999' }, 'e'),
    ),
    says('Sorry'),
  );
  const result = await runAgent({ task: 'x', model, tools });
  assert.equal(result.status, 'done');
  const errors = toolResults(model.seen[1]).map((r) => r.error);
  assert.deepEqual(errors.map((e) => e.code), [
    'unknown_tool', 'invalid_arguments', 'invalid_arguments', 'invalid_arguments', 'not_found',
  ]);
  assert.match(errors[0].message, /search_tickets, get_ticket, create_ticket/);
  assert.deepEqual(errors[3].details.map((d) => d.field).sort(), ['state', 'status']);
}));

test('a cut-off or empty reply is not reported as an answer, and its calls are not run', () => withTools(async ({ store, tools }) => {
  const cutOff = { ...wants(call('create_ticket', { title: 'Half' })), finishReason: 'length' };
  for (const reply of [cutOff, says('The ticket is', 'length'), says('', 'stop')]) {
    const result = await runAgent({ task: 'x', model: scriptedModel(reply), tools, confirmWrite: approve });
    assert.deepEqual([result.status, result.answer], ['incomplete', null]);
  }
  assert.equal(countTickets(store), 5);
}));

test('when the API is down, the error for a write says the outcome is unknown', async () => {
  const tools = createTools({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  const [, get, create] = tools;
  const read = await get.run({ id: 'T-1' });
  const write = await create.run({ title: 'x' });
  assert.equal(read.error.code, 'api_unavailable');
  assert.doesNotMatch(read.error.message, /may or may not/);
  assert.match(write.error.message, /may or may not have been saved/);
});

test('rejects an empty task or a bad maxSteps before calling the model', async () => {
  const model = scriptedModel(says('x'));
  await assert.rejects(runAgent({ task: ' ', model, tools: [] }), /task/);
  for (const maxSteps of [0, -1, 1.5, NaN, Infinity]) {
    await assert.rejects(runAgent({ task: 'x', model, tools: [], maxSteps }), /maxSteps/);
  }
  assert.equal(model.seen.length, 0);
});

test('model client sends tool schemas without the code and returns the message unchanged', async () => {
  let sent;
  const message = { role: 'assistant', content: 'ok', extra: 'kept' };
  const model = createHttpModel({
    url: 'http://model.test/chat',
    name: 'some-model',
    apiKey: 'k',
    fetchImpl: async (url, init) => {
      sent = { url, headers: init.headers, body: JSON.parse(init.body) };
      return Response.json({
        choices: [{ message, finish_reason: 'stop' }],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      });
    },
  });
  const [tool] = createTools({ baseUrl: 'http://api.test' });
  const reply = await model.chat({ messages: [{ role: 'user', content: 'hi' }], tools: [tool] });

  assert.deepEqual(reply, { message, finishReason: 'stop', tokens: { input: 12, output: 3 } });
  assert.equal(sent.headers.authorization, 'Bearer k');
  assert.deepEqual(sent.body.tools, [{
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }]);
});

test('model client fails on an HTTP error, a reply without a message, or missing settings', async () => {
  const withReply = (res) => createHttpModel({ url: 'http://m.test', name: 'm', fetchImpl: async () => res });
  const input = { messages: [], tools: [] };
  await assert.rejects(withReply(new Response('no', { status: 503 })).chat(input), /503/);
  await assert.rejects(withReply(Response.json({ choices: [] })).chat(input), /no message/);
  assert.throws(() => createHttpModel({ name: 'm' }), /AGENT_MODEL_URL/);
  assert.throws(() => createHttpModel({ url: 'u' }), /AGENT_MODEL_NAME/);
});

test('invalid arguments are refused before the user is asked or the API is called', async () => {
  const unexpected = async () => { throw new Error('should not be called'); };
  const tools = createTools({ baseUrl: 'http://api.test', fetchImpl: unexpected });
  const model = scriptedModel(
    wants(
      call('create_ticket', { title: ' ', priority: 'urgent' }, 'a'),
      call('create_ticket', {}, 'b'),
      call('get_ticket', { id: '../users' }, 'c'),
      call('search_tickets', { limit: 500, q: null }, 'd'),
    ),
    says('Sorry'),
  );
  const { messages } = await runAgent({ task: 'x', model, tools, confirmWrite: unexpected });
  const errors = toolResults(messages).map((r) => r.error);
  assert.ok(errors.every((e) => e.code === 'invalid_arguments'));
  assert.deepEqual(errors.map((e) => e.details.map((d) => d.field)), [['title', 'priority'], ['title'], ['id'], ['limit', 'q']]);
  assert.equal(errors[0].details[1].message, 'must be one of: low, medium, high');
});

test('only writes need approval, and the user sees exactly what will run', () => withTools(async ({ store, tools }) => {
  const asked = [];
  const model = scriptedModel(
    wants(call('search_tickets', { q: 'csv' }), call('create_ticket', { title: 'CSV is empty', priority: 'high' }, 'c2')),
    says('Created T-6'),
  );
  const confirmWrite = async (request) => {
    assert.equal(countTickets(store), 5, 'asked before anything is saved');
    asked.push(request);
    return true;
  };
  await runAgent({ task: 'create', model, tools, confirmWrite });
  assert.deepEqual(asked, [{ name: 'create_ticket', args: { title: 'CSV is empty', priority: 'high' } }]);
  assert.equal(store.get('T-6').priority, 'high');
}));

test('a write runs only when the answer is exactly true, and the model is told', () => withTools(async ({ store, tools }) => {
  for (const confirmWrite of [undefined, async () => false, async () => undefined, async () => 'no']) {
    const model = scriptedModel(wants(call('create_ticket', { title: 'x' })), says('Not created'));
    const result = await runAgent({ task: 'create', model, tools, confirmWrite });
    assert.equal(result.status, 'done');
    assert.equal(toolResults(result.messages)[0].error.code, 'not_approved');
  }
  assert.equal(countTickets(store), 5);
}));

test('a tool that is not marked read-only is treated as a write', async () => {
  let ran = false;
  const tool = {
    name: 'close_all',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => { ran = true; },
  };
  await runAgent({ task: 'x', model: scriptedModel(wants(call('close_all', {})), says('ok')), tools: [tool] });
  assert.equal(ran, false);
});

test('argument check accepts the limits and refuses inherited names and near misses', () => {
  const [search, get, create] = createTools({ baseUrl: 'http://api.test' }).map((t) => createArgsCheck(t.parameters));
  for (const limit of [1, 20]) assert.deepEqual(search({ limit }), []);
  for (const limit of [0, 21, 1.5, '5']) assert.equal(search({ limit }).length, 1, String(limit));
  assert.deepEqual(create({ title: 'x'.repeat(120) }), []);
  assert.equal(create({ title: 'x'.repeat(121) }).length, 1);
  assert.equal(get({ id: 'T-1\n' }).length, 1);
  assert.deepEqual(search(JSON.parse('{"__proto__":1,"toString":2}')).map((e) => e.field), ['__proto__', 'toString']);
});

test('a schema with a rule that would not be enforced is refused up front', () => {
  const schema = (id, extra) => ({ type: 'object', properties: { id }, additionalProperties: false, ...extra });
  assert.throws(() => createArgsCheck(schema({ type: 'string', format: 'email' })), /id uses format/);
  assert.throws(() => createArgsCheck(schema({ type: 'array' })), /type array/);
  assert.throws(() => createArgsCheck(schema({ type: 'string' }, { additionalProperties: true })), /additionalProperties/);
  assert.throws(() => createArgsCheck(schema({ type: 'string' }, { oneOf: [] })), /oneOf/);
});

/** Answers the approval question with `typed`, or closes the input when it is null. */
async function askInTerminal({ typed, isTTY = true, args = { title: 'x' } }) {
  const input = Object.assign(new PassThrough(), { isTTY });
  const output = Object.assign(new PassThrough(), { isTTY });
  const answer = createTerminalConfirm({ input, output })({ name: 'create_ticket', args });
  if (typed === null) input.end();
  else input.write(`${typed}\n`);
  return { approved: await answer, shown: String(output.read()) };
}

test('terminal approval takes only y or yes, and leaving the question ends the run', async () => {
  for (const typed of ['y', 'YES', ' y ']) assert.equal((await askInTerminal({ typed })).approved, true, typed);
  for (const typed of ['', 'n', 'yeah', 'ok']) assert.equal((await askInTerminal({ typed })).approved, false, typed);
  await assert.rejects(askInTerminal({ typed: null }), /create_ticket was not run/);
});

test('without a terminal a write is refused, even if the input says yes', async () => {
  const { approved, shown } = await askInTerminal({ typed: 'y', isTTY: false });
  assert.equal(approved, false);
  assert.match(shown, /needs a terminal/);
});

test('hidden characters in arguments are shown escaped', async () => {
  const { shown } = await askInTerminal({ typed: 'n', args: { title: 'a\u001b[2Kb\u202ec\u009bd\ne' } });
  assert.ok(shown.includes('title: "a\\u001b[2Kb\\u{202e}c\\u{9b}d\\ne"'), shown);
});
