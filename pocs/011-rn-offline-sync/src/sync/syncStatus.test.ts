import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Mutation, MutationIssue } from '../queue/mutationQueue.ts';
import { describeStatus, offlineMessage, toSyncItems } from './syncStatus.ts';

const conflict: MutationIssue = { reason: 'conflict', serverVersion: 2, serverValue: { title: 'theirs' } };
const rejected: MutationIssue = { reason: 'rejected', message: 'Title is too long' };

let seq = 0;
const write = (entityId: string, issue?: MutationIssue): Mutation => {
  seq += 1;
  return { kind: 'update', entity: 'note', entityId, payload: {}, id: `m${seq}`, seq, createdAt: 0, issue };
};
const statuses = (...args: Parameters<typeof toSyncItems>) => toSyncItems(...args).map((i) => i.status);

test('writes wait until the replayer reports on them', () => {
  const [a, b] = [write('a'), write('b')];
  assert.deepEqual(statuses([a, b], {}), ['waiting', 'waiting']);
  assert.deepEqual(statuses([a, b], { sendingId: a.id }), ['sending', 'waiting']);
  assert.deepEqual(statuses([a, b], { failedId: a.id }), ['failed', 'waiting']);
});

test('a refused write blocks later writes to the same record only', () => {
  const items = [write('a'), write('a', conflict), write('b'), write('a')];
  assert.deepEqual(statuses(items, {}), ['waiting', 'conflict', 'waiting', 'blocked']);
});

test('a stored refusal wins over activity that has not been cleared yet', () => {
  const a = write('a', rejected);
  assert.deepEqual(statuses([a], { sendingId: a.id }), ['rejected']);
});

test('refused writes say why', () => {
  const items = [write('a', conflict), write('b', { ...conflict, serverValue: null }), write('c', rejected)];
  assert.deepEqual(toSyncItems(items, {}).map(describeStatus), [
    'Changed on the server first',
    'Deleted on the server first',
    'Title is too long',
  ]);
});

test('the offline message counts only writes that will sync on reconnect', () => {
  assert.equal(offlineMessage([]), 'Changes you make will be saved on this device.');
  const items = [write('a', conflict), write('a'), write('b')];
  assert.equal(offlineMessage(toSyncItems(items, {})), '1 change will sync when you are back online.');
  const more = [...items, write('c')];
  assert.equal(offlineMessage(toSyncItems(more, {})), '2 changes will sync when you are back online.');
});
