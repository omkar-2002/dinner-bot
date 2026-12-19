// Teasing lines about a person: only on milestone days, and several ticked dishes are understood.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyFacts } from '../src/facts.js';

const SKIP = 'Skip';
const dishes = ['A', 'B', 'C', 'D'].map((name) => ({ name, group: name === 'D' ? 'x' : name.toLowerCase() }));
const members = { 911: 'Arjun', 922: 'Isha' };
const day = (n) => `2026-12-${String(n).padStart(2, '0')}`;

/** n days of polls before `today`; votes(i) -> { digits: picks } for day i. */
function setup(n, votes, winner = 'A') {
  const state = { polls: {}, history: [], skipped: {} };
  for (let i = 1; i <= n; i++) {
    const v = Object.fromEntries(Object.entries(votes(i)).map(([d, p]) => [`${d}@s.whatsapp.net`, p]));
    state.polls[day(i)] = { id: `p${i}`, options: ['A', 'B', 'C'], skipOption: SKIP, votes: v };
    state.history.push({ date: day(i), dish: winner, reason: 'vote' });
  }
  return state;
}
const facts = (state, date, votes, dish = 'A') =>
  historyFacts(
    state,
    {
      date,
      poll: {
        id: 'today',
        options: ['A', 'B', 'C'],
        skipOption: SKIP,
        votes: Object.fromEntries(Object.entries(votes).map(([d, p]) => [`${d}@s.whatsapp.net`, p])),
      },
      result: { dish, reason: 'vote' },
      expected: 2,
    },
    members,
    dishes,
  ).join('\n');

test('S1 a streak is mentioned on its milestone days only, never two days running', () => {
  // Isha doesn't vote: day 3 of it is a milestone, day 4 is not.
  const three = facts(
    setup(2, () => ({ 911: ['A'] })),
    day(3),
    { 911: ['A'] },
  );
  assert.match(three, /Isha.*3 days|3 days.*Isha/);
  const four = facts(
    setup(3, () => ({ 911: ['A'] })),
    day(4),
    { 911: ['A'] },
  );
  assert.doesNotMatch(four, /Isha/);
});

test('S2 several ticked: your pick lost only if none of them won', () => {
  // Arjun ticks B and C every day; A always wins: that is a losing streak.
  const lost = facts(
    setup(2, () => ({ 911: ['B', 'C'], 922: ['A'] })),
    day(3),
    { 911: ['B', 'C'], 922: ['A'] },
  );
  assert.match(lost, /Arjun/);
  // Lost the two days before, but today he also ticks A, which wins: the streak is over.
  const won = facts(
    setup(2, () => ({ 911: ['B', 'C'], 922: ['A'] })),
    day(3),
    { 911: ['B', 'A'], 922: ['A'] },
  );
  assert.doesNotMatch(won, /Arjun/);
});
