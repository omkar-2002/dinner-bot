import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickOptions, decide, daysSinceServed } from '../src/recommend.js';

const dishes = [
  { name: 'Dal', group: 'dal' },
  { name: 'Rajma', group: 'dal' },
  { name: 'Paneer', group: 'paneer' },
  { name: 'Aloo Gobi', group: 'sabzi' },
  { name: 'Pulao', group: 'rice' },
  { name: 'Chicken', group: 'non-veg', notOn: ['tue'] },
];

test('dishes eaten in the last noRepeatDays are left out', () => {
  const history = [
    { date: '2026-11-24', dish: 'Paneer' },
    { date: '2026-11-25', dish: 'Pulao' },
  ];
  const { options } = pickOptions(dishes, history, '2026-11-26', { optionsPerPoll: 4, noRepeatDays: 3 });
  assert.equal(options.length, 4);
  assert.ok(!options.includes('Paneer'));
  assert.ok(!options.includes('Pulao'));
});

test('fallback is the most overdue dish and is in the options', () => {
  const history = dishes
    .filter((d) => d.name !== 'Rajma')
    .map((d, i) => ({ date: `2026-11-${String(10 + i).padStart(2, '0')}`, dish: d.name }));
  history.push({ date: '2026-10-01', dish: 'Rajma' });
  const { options, fallback } = pickOptions(dishes, history, '2026-11-26');
  assert.equal(fallback, 'Rajma');
  assert.ok(options.includes('Rajma'));
});

test('options spread across groups when possible', () => {
  const { options } = pickOptions(dishes, [], '2026-11-26', { optionsPerPoll: 4 });
  const groups = options.map((o) => dishes.find((d) => d.name === o).group);
  assert.equal(new Set(groups).size, 4);
});

test('notOn days are respected (2026-11-24 is a Tuesday)', () => {
  for (let i = 0; i < 5; i++) {
    const { options } = pickOptions(dishes, [], '2026-11-24', { optionsPerPoll: 5 });
    assert.ok(!options.includes('Chicken'));
  }
});

test('same date gives the same poll (restarts do not reshuffle)', () => {
  assert.deepEqual(pickOptions(dishes, [], '2026-11-26'), pickOptions(dishes, [], '2026-11-26'));
});

test('no-repeat window relaxes instead of failing when the list is short', () => {
  const two = dishes.slice(0, 2);
  const history = [{ date: '2026-11-25', dish: 'Dal' }];
  const { options } = pickOptions(two, history, '2026-11-26', { optionsPerPoll: 4, noRepeatDays: 3 });
  assert.deepEqual(new Set(options), new Set(['Dal', 'Rajma']));
});

test('decide: clear winner', () => {
  const r = decide({ options: ['A', 'B', 'C'], fallback: 'C', votes: { x: ['A'], y: ['A'], z: ['B'] } }, [], '2026-11-26');
  assert.equal(r.dish, 'A');
  assert.equal(r.reason, 'vote');
  assert.equal(r.counts.A, 2);
});

test('decide: no votes -> fallback', () => {
  const r = decide({ options: ['A', 'B'], fallback: 'B', votes: {} }, [], '2026-11-26');
  assert.deepEqual([r.dish, r.reason], ['B', 'no-votes']);
});

test('decide: tie that includes the fallback -> fallback', () => {
  const r = decide({ options: ['A', 'B', 'C'], fallback: 'B', votes: { x: ['A'], y: ['B'] } }, [], '2026-11-26');
  assert.deepEqual([r.dish, r.reason], ['B', 'tie']);
});

test('decide: tie without the fallback -> most overdue of the tied dishes', () => {
  const history = [
    { date: '2026-11-20', dish: 'A' },
    { date: '2026-11-01', dish: 'B' },
  ];
  const r = decide({ options: ['A', 'B', 'C'], fallback: 'C', votes: { x: ['A'], y: ['B'] } }, history, '2026-11-26');
  assert.deepEqual([r.dish, r.reason, r.tied], ['B', 'tie', ['A', 'B']]);
});

test('decide: tieBreak "fallback" sends every tie to the fallback', () => {
  const r = decide({ options: ['A', 'B', 'C'], fallback: 'C', votes: { x: ['A'], y: ['B'] } }, [], '2026-11-26', { tieBreak: 'fallback' });
  assert.equal(r.dish, 'C');
});

test('daysSinceServed ignores today and treats never-served as overdue', () => {
  assert.equal(daysSinceServed('X', [{ date: '2026-11-26', dish: 'X' }], '2026-11-26'), 30);
  assert.equal(daysSinceServed('X', [{ date: '2026-11-23', dish: 'X' }], '2026-11-26'), 3);
});

test('a dish that keeps losing polls gets offered less', () => {
  const many = [
    { name: 'Loser', group: 'a' },
    { name: 'B', group: 'b' },
    { name: 'C', group: 'c' },
    { name: 'D', group: 'd' },
    { name: 'E', group: 'e' },
    { name: 'F', group: 'f' },
  ];
  // Loser was in the last 4 polls and never won; it would otherwise tie the rest at "never eaten".
  const offered = ['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25'].map((date) => ({
    date,
    options: ['Loser', 'X', 'Y'],
  }));
  const { options, fallback } = pickOptions(many, [], '2026-11-26', { optionsPerPoll: 3 }, offered);
  assert.ok(!options.includes('Loser'));
  assert.notEqual(fallback, 'Loser');
});
