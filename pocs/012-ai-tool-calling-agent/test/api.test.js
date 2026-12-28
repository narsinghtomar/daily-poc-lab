'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/api/app');
const { createTicketStore } = require('../src/api/ticketStore');

const NOW = '2026-12-28T10:00:00.000Z';

/** Runs `fn` against a fresh API, so tests do not share tickets. */
async function withApi(fn, store = createTicketStore({ now: () => new Date(NOW) })) {
  const server = createApp({ store }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, options) => {
    const res = await fetch(base + path, options);
    return { status: res.status, headers: res.headers, body: await res.json() };
  };
  const post = (body) =>
    request('/tickets', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  try {
    await fn({ get: request, post, create: (ticket) => post(JSON.stringify(ticket)) });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const ids = (res) => res.body.items.map((t) => t.id);
const fields = (res) => res.body.error.details.map((d) => d.field);

test('search without filters returns the newest tickets first', () => withApi(async ({ get }) => {
  const res = await get('/tickets');
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 5);
  assert.deepEqual(ids(res), ['T-5', 'T-4', 'T-3', 'T-2', 'T-1']);
}));

test('search needs every word, in title or description, in any case', () => withApi(async ({ get }) => {
  assert.deepEqual(ids(await get('/tickets?q=MOBILE')), ['T-5', 'T-1']);
  assert.deepEqual(ids(await get('/tickets?q=mobile%20password')), ['T-5']);
  assert.deepEqual(ids(await get('/tickets?q=nothing-like-this')), []);
}));

test('search combines text and status', () => withApi(async ({ get }) => {
  assert.deepEqual(ids(await get('/tickets?q=mobile&status=open')), ['T-1']);
}));

test('limit cuts the items but total still counts every match', () => withApi(async ({ get }) => {
  const res = await get('/tickets?limit=2');
  assert.deepEqual(ids(res), ['T-5', 'T-4']);
  assert.equal(res.body.total, 5);
}));

test('search rejects bad params and names each one', () => withApi(async ({ get }) => {
  const res = await get('/tickets?status=done&limit=0&sort=asc');
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'invalid_request');
  assert.deepEqual(fields(res).sort(), ['limit', 'sort', 'status']);
  for (const query of ['limit=21', 'limit=1.5', 'limit=abc', 'limit=', 'q=a&q=b', `q=${'x'.repeat(201)}`]) {
    assert.equal((await get(`/tickets?${query}`)).status, 400, query);
  }
}));

test('get returns one ticket, or 404 for an unknown id', () => withApi(async ({ get }) => {
  const found = await get('/tickets/T-2');
  assert.equal(found.status, 200);
  assert.equal(found.body.title, 'Password reset email arrives late');

  const missing = await get('/tickets/T-999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'not_found');
}));

test('create applies defaults and the ticket can be read and searched', () => withApi(async ({ get, create }) => {
  const res = await create({ title: '  Export to CSV is empty  ' });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('location'), '/tickets/T-6');
  assert.deepEqual(res.body, {
    id: 'T-6',
    title: 'Export to CSV is empty',
    description: '',
    status: 'open',
    priority: 'medium',
    createdAt: NOW,
  });
  assert.deepEqual((await get('/tickets/T-6')).body, res.body);
  assert.deepEqual(ids(await get('/tickets?q=csv')), ['T-6']);
}));

test('create rejects bad input and stores nothing', () => withApi(async ({ get, create }) => {
  const res = await create({ title: ' ', description: 5, priority: 'urgent', status: 'closed' });
  assert.equal(res.status, 400);
  assert.deepEqual(fields(res).sort(), ['description', 'priority', 'status', 'title']);
  assert.equal((await create({ title: 'x'.repeat(121) })).status, 400);
  assert.equal((await create([])).status, 400);
  assert.equal((await get('/tickets')).body.total, 5);
}));

test('a missing, broken or oversized body gets a JSON error', () => withApi(async ({ get, post }) => {
  assert.equal((await get('/tickets', { method: 'POST' })).body.error.code, 'invalid_request');
  assert.equal((await post('{"title":')).body.error.code, 'invalid_json');
  const large = await post(JSON.stringify({ title: 'x', description: 'x'.repeat(20_000) }));
  assert.equal(large.status, 413);
  assert.equal(large.body.error.code, 'body_too_large');
}));

test('an unknown route gets a JSON 404', () => withApi(async ({ get }) => {
  const res = await get('/users');
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'route_not_found');
}));

test('an unexpected failure gives a 500 without internal details', async (t) => {
  t.mock.method(console, 'error', () => {});
  const store = { get: () => { throw new Error('connection to db-internal:5432 refused'); } };
  await withApi(async ({ get }) => {
    const res = await get('/tickets/T-1');
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { error: { code: 'internal_error', message: 'Something went wrong' } });
  }, store);
});

test('changing a returned ticket does not change the stored one', () => {
  const store = createTicketStore();
  store.get('T-1').title = 'changed';
  store.search({ limit: 5 }).items[0].title = 'changed';
  assert.equal(store.get('T-1').title, 'Checkout fails with a 502 on mobile');
  assert.equal(store.get('T-5').title, 'Mobile app logs users out after an update');
});
