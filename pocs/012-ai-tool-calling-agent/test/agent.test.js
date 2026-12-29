'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/api/app');
const { createTicketStore } = require('../src/api/ticketStore');
const { createTools } = require('../src/agent/tools');
const { createHttpModel } = require('../src/agent/model');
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
  const result = await runAgent({ task: 'Follow up on the mobile bug', model, tools });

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
  const result = await runAgent({ task: 'create', model, tools, maxSteps: 1 });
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
    'unknown_tool', 'invalid_arguments', 'invalid_arguments', 'invalid_request', 'not_found',
  ]);
  assert.match(errors[0].message, /search_tickets, get_ticket, create_ticket/);
  assert.deepEqual(errors[3].details.map((d) => d.field).sort(), ['state', 'status']);
}));

test('a cut-off or empty reply is not reported as an answer, and its calls are not run', () => withTools(async ({ store, tools }) => {
  const cutOff = { ...wants(call('create_ticket', { title: 'Half' })), finishReason: 'length' };
  for (const reply of [cutOff, says('The ticket is', 'length'), says('', 'stop')]) {
    const result = await runAgent({ task: 'x', model: scriptedModel(reply), tools });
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
      return Response.json({ choices: [{ message, finish_reason: 'stop' }] });
    },
  });
  const [tool] = createTools({ baseUrl: 'http://api.test' });
  const reply = await model.chat({ messages: [{ role: 'user', content: 'hi' }], tools: [tool] });

  assert.deepEqual(reply, { message, finishReason: 'stop' });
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
