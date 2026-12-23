import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore, type KeyValueStore } from '../storage/kvStore.ts';
import { createMutationQueue, randomId, type NewMutation } from './mutationQueue.ts';

const note = (entityId: string): NewMutation => ({
  kind: 'create',
  entity: 'note',
  entityId,
  payload: { title: `Note ${entityId}` },
});

const open = (store: KeyValueStore) => createMutationQueue(store, { now: () => 1_000 });
const entityIds = (queue: ReturnType<typeof open>) => queue.list().map((m) => m.entityId);

test('a new queue is empty', () => {
  const queue = open(createMemoryStore());
  assert.equal(queue.peek(), undefined);
  assert.deepEqual(queue.list(), []);
});

test('enqueue stamps the write and peek returns the oldest', () => {
  const queue = createMutationQueue(createMemoryStore(), { now: () => 1_000, createId: () => 'id-1' });
  const queued = queue.enqueue(note('a'));
  queue.enqueue(note('b'));
  assert.deepEqual(queued, { ...note('a'), id: 'id-1', seq: 1, createdAt: 1_000 });
  assert.equal(queue.peek(), queued);
});

test('pending writes survive a restart in order, past ten entries', () => {
  const store = createMemoryStore();
  const queue = open(store);
  const ids = Array.from({ length: 12 }, (_, i) => `n${i}`);
  ids.forEach((id) => queue.enqueue(note(id)));

  // MMKV does not promise key order.
  const reversed = { ...store, getAllKeys: () => store.getAllKeys().reverse() };
  const reopened = open(reversed);
  assert.deepEqual(entityIds(reopened), ids);
  assert.deepEqual(reopened.list(), queue.list());
});

test('order continues after a restart', () => {
  const store = createMemoryStore();
  const first = open(store);
  first.enqueue(note('a'));
  first.enqueue(note('b'));
  const second = open(store);
  second.enqueue(note('c'));
  assert.deepEqual(entityIds(open(store)), ['a', 'b', 'c']);
});

test('remove deletes one write from memory and disk', () => {
  const store = createMemoryStore();
  const queue = open(store);
  const a = queue.enqueue(note('a'));
  queue.enqueue(note('b'));
  assert.equal(queue.remove(a.id), true);
  assert.equal(queue.remove(a.id), false);
  assert.deepEqual(entityIds(queue), ['b']);
  assert.deepEqual(entityIds(open(store)), ['b']);
});

test('a delete is stored without a payload', () => {
  const store = createMemoryStore();
  open(store).enqueue({ kind: 'delete', entity: 'note', entityId: 'a' });
  assert.equal(open(store).peek()?.kind, 'delete');
});

test('changing the payload after enqueue does not change the queued write', () => {
  const queue = open(createMemoryStore());
  const payload = { title: 'before' };
  queue.enqueue({ kind: 'update', entity: 'note', entityId: 'a', payload });
  payload.title = 'after';
  const queued = queue.peek();
  assert.ok(queued && queued.kind !== 'delete');
  assert.deepEqual(queued.payload, { title: 'before' });
});

test('unreadable entries are skipped, kept on disk and never overwritten', () => {
  const store = createMemoryStore({
    'queue.mutation.4': '{broken',
    'queue.mutation.7': JSON.stringify({ kind: 'merge', id: 'x', seq: 7 }),
    'network.lastOnlineAt': '123',
  });
  const queue = open(store);
  assert.deepEqual(queue.list(), []);
  assert.equal(queue.unreadableCount(), 2);
  assert.equal(queue.enqueue(note('a')).seq, 8);
  assert.equal(store.getString('queue.mutation.4'), '{broken');
});

test('a failed disk write is reported and leaves the queue unchanged', () => {
  const store = createMemoryStore();
  const full: KeyValueStore = {
    ...store,
    set: () => {
      throw new Error('disk full');
    },
  };
  const queue = open(full);
  assert.throws(() => queue.enqueue(note('a')), /disk full/);
  assert.deepEqual(queue.list(), []);
});

test('subscribers hear about changes until they unsubscribe', () => {
  const queue = open(createMemoryStore());
  let calls = 0;
  const unsubscribe = queue.subscribe(() => {
    calls += 1;
  });
  const before = queue.list();
  assert.equal(queue.list(), before, 'snapshot is stable between changes');
  const a = queue.enqueue(note('a'));
  assert.notEqual(queue.list(), before);
  queue.remove(a.id);
  assert.equal(calls, 2);
  unsubscribe();
  queue.enqueue(note('b'));
  assert.equal(calls, 2);
});

test('random ids do not repeat', () => {
  assert.equal(new Set(Array.from({ length: 1_000 }, randomId)).size, 1_000);
});

test('settle removes the write and moves later writes to that record to the new version', () => {
  const store = createMemoryStore();
  const queue = open(store);
  const edit = (entityId: string, baseVersion: number): NewMutation => ({
    kind: 'update',
    entity: 'note',
    entityId,
    payload: {},
    baseVersion,
  });
  const first = queue.enqueue(edit('a', 1));
  queue.enqueue(edit('b', 1));
  queue.enqueue(edit('a', 1));
  queue.enqueue(edit('a', 5)); // made after reading a newer copy
  queue.settle(first, 2);
  assert.deepEqual(queue.list().map((m) => m.baseVersion), [1, 2, 5]);
  assert.deepEqual(open(store).list(), queue.list());
});

test('a crash before settle finishes keeps the write queued', () => {
  const store = createMemoryStore();
  let crash = false;
  const flaky: KeyValueStore = {
    ...store,
    remove: (key) => {
      if (crash) throw new Error('killed');
      store.remove(key);
    },
  };
  const queue = open(flaky);
  const a = queue.enqueue(note('a'));
  crash = true;
  assert.throws(() => queue.settle(a, 1), /killed/);
  assert.deepEqual(open(store).list(), [a]);
});

test('markIssue on a write that is gone does nothing', () => {
  const queue = open(createMemoryStore());
  assert.equal(queue.markIssue('nope', { reason: 'rejected', message: 'x' }), false);
});
