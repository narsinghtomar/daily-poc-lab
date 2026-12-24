import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMutationQueue, type NewMutation } from '../queue/mutationQueue.ts';
import { createMemoryStore } from '../storage/kvStore.ts';
import { createDemoServer } from './demoServer.ts';
import { createReplayer, type SendMutation } from './replayer.ts';

const create = (entityId: string): NewMutation => ({ kind: 'create', entity: 'note', entityId, payload: { title: entityId } });
const edit = (entityId: string, title: string, baseVersion?: number): NewMutation => ({
  kind: 'update',
  entity: 'note',
  entityId,
  payload: { title },
  baseVersion,
});

const sharedNote = { entity: 'note', entityId: 'shared', record: { version: 2, value: { title: 'theirs' } } };

/** `wrap` lets a test put a bad network between the replayer and the server. */
function setup(wrap: (send: SendMutation) => SendMutation = (send) => send) {
  const store = createMemoryStore();
  const queue = createMutationQueue(store);
  const server = createDemoServer([sharedNote]);
  const sent: string[] = [];
  const network = wrap(server.send);
  const replayer = createReplayer({
    queue,
    send: (m) => {
      sent.push(m.entityId);
      return network(m);
    },
  });
  return { store, queue, server, sent, replayer };
}

/** A send that waits until the test decides how it ends. */
function gate() {
  let open!: () => void;
  let fail!: (error: Error) => void;
  const wait = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { wait, open, fail };
}

test('nothing is sent while offline, then everything in order on reconnect', async () => {
  const { queue, sent, replayer } = setup();
  ['a', 'b', 'c'].forEach((id) => queue.enqueue(create(id)));
  assert.equal(await replayer.run(), 'offline');
  assert.deepEqual(sent, []);
  assert.equal(await replayer.setOnline(true), 'drained');
  assert.deepEqual(sent, ['a', 'b', 'c']);
  assert.deepEqual(queue.list(), []);
});

test('a failed send stops the pass, keeps the order and resumes on reconnect', async () => {
  let down = true;
  const { queue, sent, replayer } = setup((send) => async (m) => {
    if (m.entityId === 'b' && down) throw new Error('timeout');
    return send(m);
  });
  ['a', 'b', 'c'].forEach((id) => queue.enqueue(create(id)));
  assert.equal(await replayer.setOnline(true), 'failed');
  assert.deepEqual(sent, ['a', 'b']);
  down = false;
  await replayer.setOnline(false);
  assert.equal(await replayer.setOnline(true), 'drained');
  assert.deepEqual(sent, ['a', 'b', 'b', 'c']);
});

test('a write applied before its response was lost is not applied twice', async () => {
  let loseResponse = true;
  const { queue, server, replayer } = setup((send) => async (m) => {
    const result = await send(m);
    if (loseResponse) throw new Error('connection reset');
    return result;
  });
  queue.enqueue(create('a'));
  assert.equal(await replayer.setOnline(true), 'failed');
  loseResponse = false;
  assert.equal(await replayer.run(), 'drained');
  assert.equal(server.get('note', 'a')?.version, 1);
});

test('offline edits to one record follow each other without a false conflict', async () => {
  const { queue, server, replayer } = setup();
  queue.enqueue(create('a'));
  queue.enqueue(edit('a', 'second'));
  queue.enqueue(edit('a', 'third'));
  assert.equal(await replayer.setOnline(true), 'drained');
  assert.deepEqual(queue.list(), []);
  assert.deepEqual(server.get('note', 'a'), { version: 3, value: { title: 'third' } });
});

test('a conflict keeps the write with the server copy and does not overwrite it', async () => {
  const { store, queue, server, replayer } = setup();
  queue.enqueue(edit('shared', 'mine', 1));
  assert.equal(await replayer.setOnline(true), 'drained');
  const expected = { reason: 'conflict', serverVersion: 2, serverValue: { title: 'theirs' } };
  assert.deepEqual(queue.peek()?.issue, expected);
  assert.deepEqual(createMutationQueue(store).peek()?.issue, expected, 'survives a restart');
  assert.deepEqual(server.get('note', 'shared'), sharedNote.record);
});

test('a conflict holds back later writes to that record only, and is not sent again', async () => {
  const { queue, sent, replayer } = setup();
  queue.enqueue(edit('shared', 'mine', 1));
  queue.enqueue(edit('shared', 'mine again', 1));
  queue.enqueue(create('other'));
  await replayer.setOnline(true);
  await replayer.run();
  assert.deepEqual(sent, ['shared', 'other']);
  assert.deepEqual(queue.list().map((m) => m.entityId), ['shared', 'shared']);
});

test('a rejected write is kept with the reason', async () => {
  const { queue, replayer } = setup();
  queue.enqueue(edit('missing', 'x'));
  await replayer.setOnline(true);
  assert.deepEqual(queue.peek()?.issue, { reason: 'rejected', message: 'Record does not exist' });
});

test('overlapping triggers send each write once, including one queued mid-pass', async () => {
  const { wait, open } = gate();
  const { queue, sent, replayer } = setup((send) => async (m) => {
    await wait;
    return send(m);
  });
  queue.enqueue(create('a'));
  const pass = replayer.setOnline(true);
  queue.enqueue(create('b'));
  assert.equal(await replayer.run(), 'busy');
  open();
  assert.equal(await pass, 'drained');
  assert.deepEqual(sent, ['a', 'b']);
});

test('losing the connection mid-pass stops before the next write', async () => {
  const { wait, open } = gate();
  const { queue, sent, replayer } = setup((send) => async (m) => {
    await wait;
    return send(m);
  });
  queue.enqueue(create('a'));
  queue.enqueue(create('b'));
  const pass = replayer.setOnline(true);
  await replayer.setOnline(false);
  open();
  assert.equal(await pass, 'offline');
  assert.deepEqual(sent, ['a']);
  assert.deepEqual(queue.list().map((m) => m.entityId), ['b']);
});

test('a reconnect during a send that then fails is not lost', async () => {
  const { wait, fail } = gate();
  let first = true;
  const { queue, sent, replayer } = setup((send) => async (m) => {
    if (first) {
      first = false;
      await wait;
    }
    return send(m);
  });
  queue.enqueue(create('a'));
  const pass = replayer.setOnline(true);
  await replayer.setOnline(false);
  assert.equal(await replayer.setOnline(true), 'busy');
  fail(new Error('connection reset'));
  assert.equal(await pass, 'drained');
  assert.deepEqual(sent, ['a', 'a']);
});

test('activity reports the write being sent, then clears', async () => {
  const { queue, replayer } = setup();
  const a = queue.enqueue(create('a'));
  const b = queue.enqueue(edit('missing', 'x'));
  const seen: unknown[] = [];
  const unsubscribe = replayer.subscribe(() => seen.push(replayer.activity()));
  await replayer.setOnline(true);
  assert.deepEqual(seen, [{ sendingId: a.id }, {}, { sendingId: b.id }, {}]);
  unsubscribe();
  queue.enqueue(create('c'));
  await replayer.run();
  assert.equal(seen.length, 4);
});

test('activity remembers a failed write until it is tried again', async () => {
  let down = true;
  const { queue, replayer } = setup((send) => async (m) => {
    if (down) throw new Error('timeout');
    return send(m);
  });
  const a = queue.enqueue(create('a'));
  await replayer.setOnline(true);
  assert.deepEqual(replayer.activity(), { failedId: a.id });
  down = false;
  const pass = replayer.run();
  assert.deepEqual(replayer.activity(), { sendingId: a.id });
  await pass;
  assert.deepEqual(replayer.activity(), {});
});
