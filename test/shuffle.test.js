// !shuffle: a different set of dishes for today, before or after the poll has gone out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlat, baseConfig, opt, skip, PEOPLE, GROUP, DISHES } from './helpers/flat.js';

const D = '2026-12-01';
const overlap = (a, b) => a.filter((x) => b.includes(x));
const lastText = (flat) => flat.groupTexts().at(-1);
const reminders = (flat) => flat.sent.filter((m) => m.to === GROUP && m.kind === 'text' && m.mentions.length);

async function openPoll(flat = makeFlat()) {
  await flat.tick(D, '18:00');
  return flat;
}

test('F1 !shuffle during the poll posts a new poll with none of the dishes already offered', async () => {
  const flat = await openPoll();
  const first = flat.poll();
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:05');
  await flat.says('Isha', '!shuffle');

  assert.equal(flat.polls().length, 2, 'a second poll went out');
  const second = flat.poll();
  assert.notEqual(second.id, first.id);
  assert.equal(second.options.length, 3);
  assert.deepEqual(overlap(second.options, first.options), [], 'all different dishes');
  assert.ok(second.options.includes(second.fallback), 'the default is one of the new options');
  assert.deepEqual(flat.polls()[1].options.at(-1), first.skipOption, 'Skip is still the last option');
  assert.ok(flat.polls()[1].title.includes(second.fallback), 'the title names the new default');
  assert.deepEqual(second.votes, {}, 'dish votes on the old poll are void');
  assert.match(lastText(flat), /vote again/);

  // A second shuffle avoids both earlier sets.
  await flat.says('Isha', '!shuffle');
  const third = flat.poll();
  assert.deepEqual(overlap(third.options, [...first.options, ...second.options]), []);
  assert.match(lastText(flat), /last shuffle/);
});

test('F2 after a shuffle only votes on the new poll count', async () => {
  const flat = await openPoll();
  const old = flat.poll();
  flat.setNow(D, '18:05');
  await flat.says('Omar', '!shuffle');
  const fresh = flat.poll();

  // Someone taps the old poll anyway: ignored, and it closes nothing.
  for (const who of ['Arjun', 'Isha', 'Omar']) await flat.deliver(flat.wa.vote(who, old.options[0], { pollId: old.id }));
  assert.deepEqual(flat.poll().votes, {});
  assert.equal(flat.entry(), undefined, 'not decided by votes on the old poll');

  for (const who of ['Arjun', 'Isha', 'Omar']) await flat.votes(who, fresh.options[1]);
  assert.equal(flat.entry().dish, fresh.options[1]);
  assert.deepEqual(flat.entry().options, fresh.options, 'history records what the final poll offered');
  assert.match(flat.cookTexts()[0], new RegExp(fresh.options[1].replace(/^\S+\s/, '').split(' ')[0]));
});

test('F3 a skip survives the shuffle: not eating is not eating', async () => {
  const flat = await openPoll();
  await flat.votes('Isha', skip);
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:05');
  await flat.says('Arjun', '!shuffle');
  assert.match(lastText(flat), /Skips still stand/);
  const fresh = flat.poll();
  assert.deepEqual(Object.values(fresh.votes), [[fresh.skipOption]], "only Isha's skip carried over");

  await flat.votes('Arjun', fresh.options[0]);
  assert.equal(flat.entry(), undefined, 'Omar has not answered yet');
  await flat.votes('Omar', fresh.options[0]);
  assert.equal(flat.entry().dish, fresh.options[0], 'closes early: Isha does not have to skip again');
  assert.equal(flat.entry().eating, 2);
});

test('F4 two shuffles a night, then no more', async () => {
  const flat = await openPoll();
  flat.setNow(D, '18:05');
  await flat.says('Arjun', '!shuffle');
  await flat.says('Arjun', '!shuffle');
  assert.equal(flat.polls().length, 3);
  const before = flat.poll();
  await flat.says('Isha', '!shuffle');
  assert.equal(flat.polls().length, 3, 'no fourth poll');
  assert.equal(flat.poll(), before);
  assert.match(lastText(flat), /2 shuffles already/);
});

test('F5 !shuffle before the poll changes what the poll will offer, silently', async () => {
  const control = await openPoll();
  const flat = makeFlat();
  flat.setNow(D, '12:00');
  await flat.says('Omar', '!shuffle');
  assert.equal(flat.polls().length, 0, 'no poll at noon');
  assert.match(lastText(flat), /different set of dishes/);

  await flat.tick(D, '18:00');
  assert.equal(flat.polls().length, 1);
  assert.deepEqual(overlap(flat.poll().options, control.poll().options), [], 'not the set it would have been');
  // It counts as one of the two.
  flat.setNow(D, '18:05');
  await flat.says('Omar', '!shuffle');
  await flat.says('Omar', '!shuffle');
  assert.equal(flat.polls().length, 2);
});

test('F6 no shuffle in the last ten minutes, after the result, or on a night that is off', async () => {
  const flat = await openPoll();
  const poll = flat.poll();
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:36');
  await flat.says('Isha', '!shuffle');
  assert.equal(flat.polls().length, 1);
  assert.equal(flat.poll(), poll, 'the poll and its votes are untouched');
  assert.equal(Object.keys(poll.votes).length, 1);
  assert.match(lastText(flat), /Too close to the deadline/);

  await flat.tick(D, '18:45');
  const dish = flat.entry().dish;
  await flat.says('Isha', '!shuffle');
  assert.equal(flat.polls().length, 1);
  assert.equal(flat.entry().dish, dish);
  assert.match(lastText(flat), /already decided.*!change/);

  const off = makeFlat();
  off.setNow(D, '12:00');
  await off.says('Arjun', '!nodinner');
  await off.says('Arjun', '!shuffle');
  assert.match(lastText(off), /Dinner's off tonight/);
  await off.tick(D, '18:00');
  assert.equal(off.polls().length, 0);
});

test('F7 the new poll cannot be sent: the old poll and its votes stand, and the turn is not used up', async () => {
  const flat = await openPoll();
  const poll = flat.poll();
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:05');
  flat.failSend.poll = 1;
  await flat.says('Isha', '!shuffle');
  assert.equal(flat.poll(), poll);
  assert.equal(Object.keys(poll.votes).length, 1, "Arjun's vote is still there");
  assert.match(lastText(flat), /current one stands/);

  await flat.says('Isha', '!shuffle');
  await flat.says('Isha', '!shuffle');
  assert.equal(flat.polls().length, 3, 'both shuffles still available');
  assert.deepEqual(overlap(flat.poll().options, poll.options), []);
});

test('F8 a guest cannot shuffle', async () => {
  const flat = await openPoll();
  flat.setNow(D, '18:05');
  await flat.says('Guest', '!shuffle', { ids: 'pn' });
  assert.equal(flat.polls().length, 1);
  assert.equal(flat.groupTexts().length, 0);
});

test('F9 after a shuffle the reminder tags whoever has not voted on the new poll', async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0));
  await flat.votes('Isha', opt(1));
  flat.setNow(D, '18:20'); // late enough that a poll first posted now would get no nudge
  await flat.says('Omar', '!shuffle');
  await flat.votes('Omar', opt(0));
  await flat.tick(D, '18:40');
  const [r] = reminders(flat);
  assert.ok(r, 'a reminder goes out');
  assert.deepEqual(r.mentions.sort(), [PEOPLE.Arjun.pn, PEOPLE.Isha.pn].sort(), 'their old votes no longer count');

  // They don't vote again: Omar's vote on the new poll is the only one, so it decides.
  await flat.tick(D, '18:45');
  assert.equal(flat.entry().dish, flat.poll().options[0]);
  assert.equal(flat.entry().reason, 'vote');
});

test('F10 a menu too short to offer anything else says so and changes nothing', async () => {
  const config = { ...baseConfig(), dishes: DISHES.slice(0, 4).map((d) => ({ ...d })) };
  const flat = await openPoll(makeFlat({ config }));
  const poll = flat.poll();
  flat.setNow(D, '18:05');
  await flat.says('Arjun', '!shuffle');
  assert.equal(flat.polls().length, 1);
  assert.equal(flat.poll(), poll);
  assert.match(lastText(flat), /Not enough other dishes/);
  assert.deepEqual(flat.state.shuffles, {}, 'nothing is held back from later polls');
});

test('F11 a shuffle survives a restart: the default at the deadline is from the shuffled set', async () => {
  const flat = makeFlat({ config: { ...baseConfig(), recommend: { optionsPerPoll: 3, noRepeatDays: 3, strategy: 'smart' } } });
  const control = await openPoll(makeFlat({ config: flat.config }));
  flat.setNow(D, '12:00');
  await flat.says('Isha', '!shuffle');
  const again = makeFlat({ config: flat.config, state: JSON.parse(JSON.stringify(flat.state)) });
  await again.tick(D, '18:00');
  assert.deepEqual(overlap(again.poll().options, control.poll().options), []);
  assert.ok(again.poll().why, '!why still has its reasons');
});
