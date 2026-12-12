// config.noVote: a flatmate whose pick doesn't count for now. They still eat, and can skip.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlat, baseConfig, opt, skip, PEOPLE, GROUP } from './helpers/flat.js';
import { validateConfig } from '../src/config.js';

const D = '2026-12-01';
const muted = () => makeFlat({ config: { ...baseConfig(), noVote: ['Omar'] } });
const reminders = (flat) => flat.sent.filter((m) => m.to === GROUP && m.kind === 'text' && m.mentions.length);

test('N1 the other two decide: the poll closes when they have voted, and his pick changes nothing', async () => {
  const flat = muted();
  await flat.tick(D, '18:00');
  await flat.votes('Omar', opt(2));
  await flat.votes('Omar', opt(2)); // twice, in case it is counted
  await flat.votes('Arjun', opt(1));
  assert.equal(flat.entry(), undefined, 'Isha has not voted yet');
  await flat.votes('Isha', opt(0));
  const e = flat.entry();
  assert.ok(e, 'closed early without Omar');
  assert.equal(e.reason, 'tie', 'one vote each for Arjun and Isha; Omar not counted');
  assert.notEqual(e.dish, flat.poll().options[2]);
  assert.equal(e.eating, 3, 'Omar still eats');
  assert.doesNotMatch(flat.groupTexts().at(-1), /Omar/, "he isn't named as not voting");
});

test('N2 the reminder does not tag him; his Skip still counts for the cook', async () => {
  const flat = muted();
  await flat.tick(D, '18:00');
  await flat.tick(D, '18:40'); // nobody has voted
  const [r] = reminders(flat);
  assert.deepEqual(r.mentions.sort(), [PEOPLE.Arjun.pn, PEOPLE.Isha.pn].sort(), 'Omar is not tagged');
  await flat.votes('Omar', skip);
  await flat.tick(D, '18:45');
  assert.equal(flat.entry().eating, 2);
});

test('N3 he can !skip but not pick, shuffle or cancel the dish', async () => {
  const flat = muted();
  await flat.tick(D, '18:00');
  flat.setNow(D, '18:05');
  for (const cmd of ['!tonight pav bhaji', '!shuffle', '!nodinner']) {
    await flat.says('Omar', cmd);
    assert.match(flat.groupTexts().at(-1), /vote is paused/, cmd);
  }
  assert.equal(flat.polls().length, 1);
  assert.equal(flat.entry(), undefined);
  await flat.says('Omar', '!skip');
  await flat.votes('Arjun', opt(0));
  await flat.votes('Isha', opt(0));
  assert.equal(flat.entry().eating, 2);
});

test('N4 without noVote everyone counts as before; a misspelt name is refused', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.votes('Arjun', opt(1));
  await flat.votes('Isha', opt(0));
  assert.equal(flat.entry(), undefined, 'waits for Omar');
  const { errors } = validateConfig({ ...baseConfig(), noVote: ['Omer'] });
  assert.ok(
    errors.some((e) => /noVote: "Omer"/.test(e)),
    errors.join('; '),
  );
  const all = validateConfig({ ...baseConfig(), noVote: ['Omar', 'Arjun', 'Isha'] });
  assert.ok(all.errors.some((e) => /someone has to vote/.test(e)));
});
