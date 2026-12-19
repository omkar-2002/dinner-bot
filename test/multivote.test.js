// Several dishes may be ticked in the poll: each ticked dish gets a vote.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlat, skip } from './helpers/flat.js';
import { pollContent } from '../src/whatsapp.js';

const D = '2026-12-01';

test('V1 the poll lets you tick several dishes', () => {
  const { poll } = pollContent('Dinner tonight?', ['A', 'B', 'Skip'], Buffer.alloc(32));
  assert.equal(poll.selectableCount, 0, 'WhatsApp: 0 = any number of answers');
  assert.deepEqual(poll.values, ['A', 'B', 'Skip']);
});

test('V2 every dish you tick counts: the dish most people are happy with wins', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  const [a, b, c] = flat.poll().options;
  await flat.votes('Arjun', [a, b]);
  await flat.votes('Isha', [b, c]);
  await flat.votes('Omar', [a]);
  // a: 2, b: 2, c: 1: a tie between a and b, settled by the usual tie rules.
  assert.equal(flat.entry().reason, 'tie');
  assert.ok([a, b].includes(flat.entry().dish));
  assert.deepEqual(flat.entry().counts, { [a]: 2, [b]: 2, [c]: 1 });

  const two = makeFlat();
  await two.tick(D, '18:00');
  const [x, y, z] = two.poll().options;
  await two.votes('Arjun', [x, y]);
  await two.votes('Isha', [y, z]);
  await two.votes('Omar', [z, y]);
  assert.equal(two.entry().dish, y, 'everyone ticked y');
  assert.equal(two.entry().reason, 'vote');
  assert.equal(two.entry().eating, 3);
  assert.equal(two.entry().picks?.[Object.keys(two.config.members)[0]], y, "Arjun's recorded pick is the one that won");
});

test('V3 Skip ticked with dishes means not eating, and those dishes get no vote', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  const [a, b] = flat.poll().options;
  await flat.votes('Arjun', [a, skip(flat.poll())]);
  await flat.votes('Isha', [b]);
  await flat.votes('Omar', [b, a]);
  const e = flat.entry();
  assert.equal(e.eating, 2);
  assert.equal(e.counts[a], 1, "only Omar's vote for a");
  assert.equal(e.dish, b);
});
