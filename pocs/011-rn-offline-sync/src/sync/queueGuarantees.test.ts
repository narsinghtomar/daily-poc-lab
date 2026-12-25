/**
 * The three promises the queue, the replayer and the server make together:
 * ordering, retry and dedupe. Every "restart" below opens a new queue and
 * replayer on the same store, which is all that is left after the app is killed.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createMutationQueue, type Mutation, type NewMutation } from '../queue/mutationQueue.ts';
import { createMemoryStore, type KeyValueStore } from '../storage/kvStore.ts';
import { createDemoServer } from './demoServer.ts';
import { createReplayer, type SendMutation } from './replayer.ts';

const create = (entityId: string, title = entityId): NewMutation => ({
  kind: 'create',
  entity: 'note',
  entityId,
  payload: { title },
});
const edit = (entityId: string, title: string, baseVersion?: number): NewMutation => ({
  kind: 'update',
  entity: 'note',
  entityId,
  payload: { title },
  baseVersion,
});

const launch = (store: KeyValueStore, send: SendMutation) => {
  const queue = createMutationQueue(store);
  return { queue, replayer: createReplayer({ queue, send }) };
};

/** The demo server plus a log of the writes that really changed a record, in order. */
function recordingServer() {
  const server = createDemoServer();
  const applied: string[] = [];
  const send: SendMutation = async (m) => {
    const before = server.get(m.entity, m.entityId)?.version;
    const result = await server.send(m);
    if (server.get(m.entity, m.entityId)?.version !== before) applied.push(m.id);
    return result;
  };
  return { ...server, send, applied };
}

/** Small seeded generator (mulberry32), so a failing run can be repeated exactly. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe('ordering', () => {
  test('a device clock that jumps back does not reorder writes', async () => {
    const store = createMemoryStore();
    const times = [3_000, 1_000, 2_000];
    const queue = createMutationQueue(store, { now: () => times.shift() ?? 0 });
    ['a', 'b', 'c'].forEach((id) => queue.enqueue(create(id)));

    const sent: string[] = [];
    const server = createDemoServer();
    const { replayer } = launch(store, (m) => {
      sent.push(m.entityId);
      return server.send(m);
    });
    await replayer.setOnline(true);
    assert.deepEqual(sent, ['a', 'b', 'c']);
  });

  test('a create, edit and delete of one record made offline arrive in that order', async () => {
    const server = recordingServer();
    const { queue, replayer } = launch(createMemoryStore(), server.send);
    const ids = [create('a'), edit('a', 'second'), { kind: 'delete', entity: 'note', entityId: 'a' } as const].map(
      (m) => queue.enqueue(m).id,
    );
    assert.equal(await replayer.setOnline(true), 'drained');
    assert.deepEqual(server.applied, ids);
    assert.deepEqual(server.get('note', 'a'), { version: 3, value: null });
  });
});

describe('retry', () => {
  test('every retry sends the same write with the same id, also after a restart', async () => {
    const store = createMemoryStore();
    const server = createDemoServer();
    const attempts: Mutation[] = [];
    const send: SendMutation = async (m) => {
      attempts.push(m);
      if (attempts.length < 4) throw new Error('timeout');
      return server.send(m);
    };

    const first = launch(store, send);
    const queued = first.queue.enqueue(create('a'));
    assert.equal(await first.replayer.setOnline(true), 'failed');
    assert.equal(await first.replayer.run(), 'failed');

    const second = launch(store, send);
    assert.equal(await second.replayer.setOnline(true), 'failed');
    assert.equal(await second.replayer.run(), 'drained');
    assert.deepEqual(attempts, [queued, queued, queued, queued]);
    assert.deepEqual(store.getAllKeys(), [], 'nothing is left on disk');
  });

  test('a failed send is reported once per attempt and is not marked as refused', async () => {
    const queue = createMutationQueue(createMemoryStore());
    const errors: string[] = [];
    const replayer = createReplayer({
      queue,
      send: () => Promise.reject(new Error('503')),
      onError: (_, m) => errors.push(m.id),
    });
    const { id } = queue.enqueue(create('a'));
    await replayer.setOnline(true);
    await replayer.run();
    assert.deepEqual(errors, [id, id]);
    assert.equal(queue.peek()?.issue, undefined);
  });
});

describe('dedupe', () => {
  test('the app dying after the server applied a write does not apply it twice', async () => {
    const store = createMemoryStore();
    const server = recordingServer();
    // The later edit is already moved to the new version when the app dies,
    // but the applied write is still on disk.
    const dying: KeyValueStore = {
      ...store,
      remove: () => {
        throw new Error('killed');
      },
    };
    const before = launch(dying, server.send);
    const ids = [create('a'), edit('a', 'second')].map((m) => before.queue.enqueue(m).id);
    assert.equal(await before.replayer.setOnline(true), 'failed');
    assert.deepEqual(server.applied, ids.slice(0, 1));

    const after = launch(store, server.send);
    assert.equal(after.queue.list().length, 2);
    assert.equal(await after.replayer.setOnline(true), 'drained');
    assert.deepEqual(server.applied, ids);
    assert.deepEqual(server.get('note', 'a'), { version: 2, value: { title: 'second' } });
  });

  test('a repeated id gets the first answer even after the record moved on', async () => {
    const server = createDemoServer();
    const queue = createMutationQueue(createMemoryStore());
    const first = queue.enqueue(create('a'));
    const answer = await server.send(first);
    await server.send(queue.enqueue(edit('a', 'second', 1)));
    assert.deepEqual(await server.send(first), answer);
    assert.deepEqual(server.get('note', 'a'), { version: 2, value: { title: 'second' } });
  });

  test('two identical edits are two writes: only the id decides what is a duplicate', async () => {
    const server = recordingServer();
    const { queue, replayer } = launch(createMemoryStore(), server.send);
    const ids = [create('a'), edit('a', 'same'), edit('a', 'same')].map((m) => queue.enqueue(m).id);
    assert.equal(new Set(ids).size, 3);
    await replayer.setOnline(true);
    assert.deepEqual(server.applied, ids);
  });
});

test('random failures, lost responses and restarts: every write applied once, in order', async () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const random = seededRandom(seed);
    const label = `seed ${seed}`;
    const disk = createMemoryStore();
    let faults = true;
    const store: KeyValueStore = {
      ...disk,
      remove: (key) => {
        if (faults && random() < 0.2) throw new Error('killed before the write was removed');
        disk.remove(key);
      },
    };
    const server = recordingServer();
    const send: SendMutation = async (m) => {
      if (faults && random() < 0.3) throw new Error('request lost');
      const result = await server.send(m);
      if (faults && random() < 0.3) throw new Error('response lost');
      return result;
    };

    let app = launch(store, send);
    const queued: string[] = [];
    const lastTitle = new Map<string, string>();
    for (let step = 0; step < 15; step += 1) {
      const entityId = `n${Math.floor(random() * 3)}`;
      const title = `step ${step}`;
      const write = lastTitle.has(entityId)
        ? edit(entityId, title, server.get('note', entityId)?.version)
        : create(entityId, title);
      queued.push(app.queue.enqueue(write).id);
      lastTitle.set(entityId, title);
      if (random() < 0.3) app = launch(store, send);
      if (random() < 0.5) await app.replayer.setOnline(true);
    }

    faults = false;
    app = launch(store, send);
    assert.equal(await app.replayer.setOnline(true), 'drained', label);
    assert.deepEqual(app.queue.list(), [], label);
    assert.deepEqual(server.applied, queued, label);
    for (const [entityId, title] of lastTitle) {
      assert.deepEqual(server.get('note', entityId)?.value, { title }, label);
    }
  }
});
