'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const scenarios = require('../scenarios/scenarios');
const { runScenario } = require('../scenarios/runner');

for (const scenario of scenarios) {
  test(`scenario ${scenario.name}: ${scenario.shows}`, () => runScenario(scenario));
}

test('scenario names are unique, so each one can be run by name', () => {
  assert.equal(new Set(scenarios.map((s) => s.name)).size, scenarios.length);
});

// A runner that lets a wrong script pass would make every scenario above worthless.
const base = {
  task: 'Show T-1',
  turns: [{ calls: [['get_ticket', { id: 'T-1' }]] }, { sees: ['ticket T-1'], answer: 'Open' }],
  expect: { status: 'done', tools: ['get_ticket: ok'], asked: [], created: [] },
};

test('the runner fails when the model is sent something the script does not expect', async () => {
  await runScenario(base);
  const [first, second] = base.turns;
  await assert.rejects(runScenario({ ...base, turns: [first, { ...second, sees: ['ticket T-2'] }] }), /Turn 2 was sent/);
  await assert.rejects(runScenario({ ...base, turns: [first, { answer: 'Open' }] }), /Turn 2 was sent/);
});

test('the runner fails when the script is too short or too long', async () => {
  await assert.rejects(runScenario({ ...base, turns: base.turns.slice(0, 1) }), /asked for turn 2/);
  await assert.rejects(runScenario({ ...base, turns: [...base.turns, { answer: 'More' }] }), /used 2 of 3/);
});

test('the runner fails when a write happens that the scenario does not list', async () => {
  const scenario = {
    ...base,
    approve: true,
    turns: [{ calls: [['create_ticket', { title: 'Surprise' }]] }, { sees: ['ticket T-6'], answer: 'Done' }],
    expect: { status: 'done', tools: ['create_ticket: ok'], asked: ['create_ticket'], created: [] },
  };
  await assert.rejects(runScenario(scenario), /ended differently/);
});
