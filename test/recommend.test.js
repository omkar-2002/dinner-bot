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

// --- Every poll is new; a dish the flat turned down rests (REST_DAYS / REST_DAYS_TWICE) ---

const menu = 'ABCDEFGHIJKL'.split('').map((n) => ({ name: n, group: n }));
const day = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const poll = (n, options, dish, reason = 'vote', tried) => ({
  offered: { date: day(n), options, ...(tried ? { tried } : {}) },
  history: { date: day(n), dish, reason },
});
const run = (polls, today, settings = { optionsPerPoll: 3, noRepeatDays: 3 }, dishes = menu) =>
  pickOptions(
    dishes,
    polls.map((p) => p.history),
    today,
    settings,
    polls.map((p) => p.offered),
  );

test('R1 nothing from the last 3 days of polls, eaten or not', () => {
  const polls = [
    poll(1, ['A', 'B', 'C'], 'A', 'no-votes'),
    poll(2, ['D', 'E', 'F'], 'D', 'no-votes'),
    poll(3, ['G', 'H', 'I'], 'G', 'no-votes'),
  ];
  const { options } = run(polls, day(4));
  assert.deepEqual(
    options.filter((o) => 'ABCDEFGHI'.includes(o)),
    [],
    `got ${options}`,
  );
  // Day 5: day 1 is 4 days back, so A-C may come back.
  const next = run(polls, day(5), { optionsPerPoll: 3, noRepeatDays: 3 }, menu.slice(0, 9));
  assert.deepEqual(new Set(next.options), new Set(['A', 'B', 'C']));
});

test('R2 turned down once: not offered for 10 days, even when everything else is fresher', () => {
  const polls = [poll(1, ['A', 'B', 'C'], 'A')]; // B and C lost
  for (const n of [5, 10]) {
    const { options } = run(polls, day(n), { optionsPerPoll: 9, noRepeatDays: 3 });
    assert.ok(!options.includes('B') && !options.includes('C'), `day ${n}: ${options}`);
  }
  const { options } = run(polls, day(11), { optionsPerPoll: 11, noRepeatDays: 3 });
  assert.ok(options.includes('B') && options.includes('C'), 'back after 10 days');
});

test('R7 a dish someone ticked is not turned down, even if it lost', () => {
  // A won 2-1 over B; nobody ticked C. After the 3 days, B is as free as a dish that was
  // never offered, and C rests.
  const polls = [poll(1, ['A', 'B', 'C'], 'A')];
  polls[0].history.counts = { A: 2, B: 1, C: 0 };
  const withoutB = [poll(1, ['A', 'C'], 'A')];
  withoutB[0].history.counts = { A: 2, C: 0 };
  for (const n of [5, 6, 7, 8, 9]) assert.deepEqual(run(polls, day(n)), run(withoutB, day(n)), `day ${n}`);
  assert.ok(!run(polls, day(5), { optionsPerPoll: 11, noRepeatDays: 3 }).options.includes('C'), 'C rests');
});

test('R3 turned down twice: 15 days', () => {
  const polls = [poll(1, ['A', 'B', 'C'], 'A'), poll(6, ['D', 'B', 'E'], 'D')];
  // Day 18: the other 11 dishes are all free (C and E were turned down only once), B is not.
  assert.ok(!run(polls, day(18), { optionsPerPoll: 11, noRepeatDays: 3 }).options.includes('B'), '12 days after');
  assert.ok(run(polls, day(21), { optionsPerPoll: 12, noRepeatDays: 3 }).options.includes('B'), 'back after 15');
});

test('R4 a night nobody voted on, or called off, turns nothing down', () => {
  // After the 3 days are up, such a night leaves the next polls exactly as if that
  // poll had never been sent.
  for (const [dish, reason] of [
    ['A', 'no-votes'],
    [null, 'no-dinner'],
  ]) {
    const polls = [poll(1, ['A', 'B', 'C'], dish, reason)];
    const unsent = [{ offered: { date: day(0), options: [] }, history: polls[0].history }];
    for (const n of [5, 6, 7, 8, 9]) {
      assert.deepEqual(run(polls, day(n)), run(unsent, day(n)), `${reason}, day ${n}`);
    }
  }
});

test('R5 a dish shuffled away rests like one voted down, and eating it ends the rest', () => {
  const shuffled = [poll(1, ['D', 'E', 'F'], 'D', 'no-votes', ['A', 'B', 'C'])];
  assert.ok(!run(shuffled, day(6), { optionsPerPoll: 9, noRepeatDays: 3 }).options.includes('B'));
  const eatenLater = [...shuffled, poll(3, ['B', 'G', 'H'], 'B')];
  assert.ok(run(eatenLater, day(7), { optionsPerPoll: 12, noRepeatDays: 3 }).options.includes('B'));
});

test('R6 menu too short: the dishes whose rest ends soonest come first, the last 3 days only as a last resort', () => {
  const six = menu.slice(0, 6);
  const polls = [poll(1, ['A', 'B', 'C'], 'A'), poll(3, ['D', 'E', 'F'], 'D')];
  // Day 5: B, C rest 6 more days, E, F 8 more; D was eaten 2 days ago, A is fresh.
  const { options, fallback } = run(polls, day(5), { optionsPerPoll: 3, noRepeatDays: 3 }, six);
  assert.equal(fallback, 'A');
  assert.deepEqual(new Set(options), new Set(['A', 'B', 'C']));
});
