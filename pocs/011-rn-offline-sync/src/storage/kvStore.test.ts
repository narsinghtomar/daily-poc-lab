import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore, readJson, writeJson } from './kvStore.ts';

const isNumberList = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === 'number');

test('memory store sets, reads, removes and lists keys', () => {
  const store = createMemoryStore({ a: '1' });
  store.set('b', '2');
  assert.equal(store.getString('a'), '1');
  assert.deepEqual(store.getAllKeys().sort(), ['a', 'b']);
  store.remove('a');
  assert.equal(store.getString('a'), undefined);
  assert.deepEqual(store.getAllKeys(), ['b']);
});

test('writeJson and readJson round-trip a valid value', () => {
  const store = createMemoryStore();
  writeJson(store, 'list', [1, 2, 3]);
  assert.deepEqual(readJson(store, 'list', isNumberList), [1, 2, 3]);
});

test('readJson returns undefined for a missing key without touching the store', () => {
  const store = createMemoryStore({ other: 'x' });
  assert.equal(readJson(store, 'list', isNumberList), undefined);
  assert.deepEqual(store.getAllKeys(), ['other']);
});

test('readJson drops corrupt JSON so it does not fail on every launch', () => {
  const store = createMemoryStore({ list: '{not json' });
  assert.equal(readJson(store, 'list', isNumberList), undefined);
  assert.equal(store.getString('list'), undefined);
});

test('readJson drops a value with the wrong shape', () => {
  const store = createMemoryStore({ list: JSON.stringify(['a', 'b']) });
  assert.equal(readJson(store, 'list', isNumberList), undefined);
  assert.equal(store.getString('list'), undefined);
});
