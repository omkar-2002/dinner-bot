// !tonight <dish>: the flat has agreed on a dish, so it is set without a vote.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlat, opt, skip } from './helpers/flat.js';

const D = '2026-12-01';
const lastText = (flat) => flat.groupTexts().at(-1);

test('T1 !tonight during the poll closes it: that dish is announced, the cook is told, nothing more happens', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:10');
  await flat.says('Omar', '!tonight pav bhaji');
  assert.equal(flat.entry().dish, '🍞 Pav Bhaji');
  assert.equal(flat.entry().reason, 'chosen');
  assert.match(lastText(flat), /Tonight: \*🍞 Pav Bhaji\* \(Omar's call\)/);
  assert.equal(flat.cookTexts().length, 1);
  assert.match(flat.cookTexts()[0], /Pav Bhaji/);
  assert.match(flat.cookTexts()[0], /3/);

  const texts = flat.groupTexts().length;
  await flat.votes('Isha', opt(1));
  await flat.tick(D, '18:40');
  await flat.tick(D, '18:45');
  await flat.tick(D, '18:50');
  assert.equal(flat.groupTexts().length, texts, 'no reminder, no second result');
  assert.equal(flat.cookTexts().length, 1);
  assert.equal(flat.entry().dish, '🍞 Pav Bhaji');
  assert.equal(flat.state.history.filter((h) => h.date === D).length, 1);
});

test('T2 !tonight before the poll: no poll that day, and skippers are not cooked for', async () => {
  const flat = makeFlat();
  flat.setNow(D, '12:00');
  await flat.says('Isha', '!skip');
  await flat.says('Arjun', '!tonight biryani');
  assert.equal(flat.entry().dish, '🍗 Chicken Biryani');
  assert.equal(flat.entry().eating, 2);
  assert.match(flat.cookTexts()[0], /2/);
  await flat.tick(D, '18:00');
  await flat.tick(D, '18:45');
  assert.equal(flat.polls().length, 0);
  assert.equal(flat.cookTexts().length, 1);

  // With a poll open, a Skip tapped in the poll counts the same way.
  const b = makeFlat();
  await b.tick(D, '18:00');
  await b.votes('Isha', skip);
  await b.says('Arjun', '!tonight biryani');
  assert.equal(b.entry().eating, 2);
});

test('T3 !tonight after the result replaces the dish and the cook hears a change of plan', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.tick(D, '18:45');
  const first = flat.entry().dish;
  assert.notEqual(first, '🍞 Pav Bhaji');
  await flat.says('Omar', '!tonight pav bhaji');
  assert.equal(flat.entry().dish, '🍞 Pav Bhaji');
  assert.deepEqual(flat.entry().changedFrom, [first]);
  assert.equal(flat.cookTexts().length, 2);
  assert.match(flat.cookTexts()[1], /Pav Bhaji/);
  assert.match(flat.cookTexts()[1], /change/i);
  assert.match(lastText(flat), /Changed\. Tonight: \*🍞 Pav Bhaji\*/);
  assert.doesNotMatch(lastText(flat), /haven't told the cook/);

  await flat.says('Omar', '!tonight pav bhaji');
  assert.match(lastText(flat), /already tonight's dish/);
  assert.equal(flat.cookTexts().length, 2);
});

test('T4 !tonight never guesses: no dish, an unknown dish, or two matches change nothing', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.says('Omar', '!tonight');
  assert.match(lastText(flat), /Say which dish/);
  await flat.says('Omar', '!tonight sushi');
  assert.match(lastText(flat), /Couldn't find "sushi"/);
  await flat.says('Omar', '!tonight chicken');
  assert.match(lastText(flat), /Which one\?.*Chicken Biryani.*Chicken Masala/);
  await flat.says('Guest', '!tonight pav bhaji', { ids: 'pn' });
  assert.equal(flat.entry(), undefined);
  assert.equal(flat.cookTexts().length, 0);
  assert.equal(flat.poll().decided, undefined, 'the poll is still open');
});

test('T5 !tonight on a night that was called off switches dinner back on with that dish', async () => {
  const flat = makeFlat();
  flat.setNow(D, '12:00');
  await flat.says('Arjun', '!nodinner');
  flat.setNow(D, '18:30');
  await flat.says('Arjun', '!tonight pav bhaji');
  assert.equal(flat.entry().dish, '🍞 Pav Bhaji');
  assert.equal(flat.cookTexts().length, 1);
  await flat.tick(D, '18:45');
  assert.equal(flat.cookTexts().length, 1);
});

test('T6 !tonight late at night sets the dish but leaves the cook alone, and says so', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.tick(D, '18:45');
  flat.setNow(D, '21:00');
  await flat.says('Omar', '!tonight pav bhaji');
  assert.equal(flat.entry().dish, '🍞 Pav Bhaji');
  assert.equal(flat.cookTexts().length, 1, 'only the original message');
  assert.match(lastText(flat), /haven't told the cook/);
});
