// The "smart" recommender: explainable roles, learned tastes, fairness, day rules, !want.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recommendSmart, learn, mostOwed } from '../src/smart.js';
import { allowedToday, decide, weekdayOf, daysBetween } from '../src/recommend.js';
import { compare } from '../scripts/compare.js';
import { simulateMonth } from '../scripts/month.js';
import { makeFlat, baseConfig, DISHES, addDays, opt } from './helpers/flat.js';

const M = ['a', 'b', 'c'];
const settings = { optionsPerPoll: 3, noRepeatDays: 3 };
const groupOf = Object.fromEntries(DISHES.map((d) => [d.name, d.group]));
const smart = (history, today, extra = {}) => recommendSmart({ dishes: DISHES, history, today, settings, members: M, ...extra });

/** `days` of history in which each member always picks their kind of food when it's offered. */
function grow(days, likes, { start = '2026-11-01', pickSettings = settings } = {}) {
  const history = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const poll = recommendSmart({ dishes: DISHES, history, today: date, settings: pickSettings, members: M });
    const votes = {};
    const picks = {};
    for (const m of M) {
      const liked = poll.options.find((o) => groupOf[o] === likes[m]);
      if (!liked && likes[m] !== '*') continue;
      votes[m] = [liked ?? poll.options[0]];
      picks[m] = votes[m][0];
    }
    const r = decide({ ...poll, votes }, history, date, settings);
    history.push({ date, dish: r.dish, reason: r.reason, options: poll.options, fallback: poll.fallback, picks });
  }
  return history;
}

test('S1 same day, same history: same poll (a restart never reshuffles)', () => {
  const history = grow(20, { a: 'chicken', b: 'paneer', c: 'dal-rice' });
  assert.deepEqual(smart(history, '2026-11-21'), smart(history, '2026-11-21'));
});

test('S2 basics: right number of distinct options, default among them, no recent repeats', () => {
  const history = grow(40, { a: 'chicken', b: 'paneer', c: '*' });
  for (let i = 0; i < 30; i++) {
    const date = addDays('2026-12-11', i);
    const poll = smart(history, date);
    assert.equal(new Set(poll.options).size, 3);
    assert.ok(poll.options.includes(poll.fallback));
    for (const o of poll.options) {
      assert.ok(
        !history.some((h) => h.dish === o && daysBetween(h.date, date) >= 1 && daysBetween(h.date, date) <= 3),
        `${o} repeated within 3 days`,
      );
      assert.ok(poll.why[o]?.role, `${o} has a reason`);
    }
  }
});

test('S3 the default is the dish gone longest without (the "fresh" slot)', () => {
  const history = grow(25, { a: '*', b: '*', c: '*' });
  const poll = smart(history, '2026-11-26');
  assert.equal(poll.why[poll.fallback].role, 'fresh');
  const model = learn(history, DISHES, '2026-11-26', M);
  const longest = Math.max(...poll.options.map((o) => model.since(o)));
  assert.equal(model.since(poll.fallback), longest);
});

test('S4 it learns: someone who keeps picking chicken sees chicken on the poll more often', () => {
  const none = grow(45, { a: '*', b: '*', c: '*' });
  const fan = grow(45, { a: 'chicken', b: 'chicken', c: '*' });
  const share = (history) => {
    let hits = 0;
    for (let i = 0; i < 30; i++) hits += smart(history, addDays('2026-12-16', i * 3)).options.some((o) => groupOf[o] === 'chicken') ? 1 : 0;
    return hits / 30;
  };
  assert.ok(share(fan) > share(none) + 0.15, `fans ${share(fan)} vs neutral ${share(none)}`);
  // And it is offered as the favourite because of who likes it, not by accident.
  const asFavourite = (history) => {
    let hits = 0;
    for (let i = 0; i < 30; i++) {
      const poll = smart(history, addDays('2026-12-16', i * 3));
      hits += poll.options.some((o) => groupOf[o] === 'chicken' && poll.why[o].role === 'favourite' && poll.why[o].fans?.length >= 2)
        ? 1
        : 0;
    }
    return hits / 30;
  };
  assert.ok(asFavourite(fan) >= 0.5, `chicken offered as the fans' favourite on ${asFavourite(fan)} of days`);
  assert.equal(asFavourite(none), 0);
  const model = learn(fan, DISHES, '2026-12-16', M);
  assert.ok(model.appeal('a', '🍗 Chicken Biryani') > 0.6);
  assert.equal(model.appeal('c', 'A dish nobody has seen'), 0.5, 'no evidence = neutral');
});

test('S5 fairness: whoever keeps getting outvoted gets a "fair" option they like', () => {
  // a and b always agree; c likes paneer and always loses.
  const history = [];
  for (let i = 0; i < 12; i++) {
    const date = addDays('2026-11-10', i);
    const options = ['🍛 Chole Chawal', '🧈 Paneer Butter Masala + Roti', '🥗 Mix Veg + Roti'];
    history.push({ date, dish: options[0], options, picks: { a: options[0], b: options[0], c: options[1] } });
  }
  assert.equal(mostOwed(history, DISHES, '2026-11-22', M), 'c');
  const poll = smart(history, '2026-11-22');
  const fair = Object.entries(poll.why).find(([, w]) => w.role === 'fair');
  assert.ok(fair, JSON.stringify(poll.why));
  assert.equal(fair[1].who, 'c');
  assert.equal(groupOf[fair[0]], 'paneer');
  // If c is out tonight, there is nobody to be fair to.
  const without = smart(history, '2026-11-22', { away: ['c'] });
  assert.ok(!Object.values(without.why).some((w) => w.role === 'fair'));
});

test('S6 someone who just never votes is not "outvoted"', () => {
  const history = [];
  for (let i = 0; i < 12; i++) {
    const options = ['🍛 Chole Chawal', '🧈 Paneer Butter Masala + Roti', '🥗 Mix Veg + Roti'];
    history.push({ date: addDays('2026-11-10', i), dish: options[0], options, picks: { a: options[0], b: options[0] } });
  }
  assert.equal(mostOwed(history, DISHES, '2026-11-22', M), null);
});

test('S7 not the same kind of food night after night', () => {
  const history = grow(60, { a: 'chicken', b: 'chicken', c: 'chicken' });
  let backToBack = 0;
  for (let i = 15; i < history.length; i++) {
    if (history[i].dish && groupOf[history[i].dish] === groupOf[history[i - 1].dish]) backToBack++;
  }
  assert.ok(backToBack <= 2, `${backToBack} back-to-back nights of the same kind`);
});

test('S8 day rules: nothing is assumed; avoid / only / prefer / months do what the config says', () => {
  const tue = '2026-12-01';
  assert.equal(weekdayOf(tue), 'tue');
  const chicken = DISHES[0];
  assert.equal(allowedToday(chicken, tue, {}), true, 'no rule, no restriction');
  const rules = { dayRules: { tue: { avoid: ['chicken', 'egg'] }, sun: { prefer: ['special'], note: 'Sunday special' } } };
  assert.equal(allowedToday(chicken, tue, rules), false);
  for (let i = 0; i < 8; i++) {
    const poll = recommendSmart({
      dishes: DISHES,
      history: [],
      today: addDays(tue, i * 7),
      settings: { ...settings, ...rules },
      members: M,
    });
    assert.ok(poll.options.every((o) => !['chicken', 'egg'].includes(groupOf[o])));
  }
  let sundays = 0;
  for (let i = 0; i < 8; i++) {
    const poll = recommendSmart({
      dishes: DISHES,
      history: [],
      today: addDays('2026-12-06', i * 7),
      settings: { ...settings, ...rules },
      members: M,
    });
    const special = poll.options.find((o) => groupOf[o] === 'special');
    if (special) sundays++;
    if (special && poll.why[special].role !== 'fresh') assert.equal(poll.why[special].note, 'Sunday special');
  }
  assert.ok(sundays >= 7, `a special on ${sundays}/8 Sundays`);
  // A fast: only the listed kinds for those dates.
  const fast = { calendar: [{ from: '2026-12-10', to: '2026-12-12', only: ['sabzi', 'dal-rice'], note: 'fast' }] };
  assert.ok(
    recommendSmart({ dishes: DISHES, history: [], today: '2026-12-11', settings: { ...settings, ...fast }, members: M }).options.every(
      (o) => ['sabzi', 'dal-rice'].includes(groupOf[o]),
    ),
  );
  assert.equal(allowedToday(chicken, '2026-12-13', fast), true);
  // Seasonal dish.
  assert.equal(allowedToday({ name: 'Sarson ka Saag', months: [11, 12, 1, 2] }, '2026-07-01'), false);
  assert.equal(allowedToday({ name: 'Sarson ka Saag', months: [11, 12, 1, 2] }, '2026-12-01'), true);
});

test('S9 works with no member list and no history at all', () => {
  const poll = recommendSmart({ dishes: DISHES, history: [], today: '2026-12-01', settings });
  assert.equal(poll.options.length, 3);
  assert.equal(new Set(poll.options.map((o) => groupOf[o])).size, 3, 'three different kinds of food');
});

// --- in the bot ---

const smartConfig = () => ({ ...baseConfig(), recommend: { optionsPerPoll: 3, noRepeatDays: 3, strategy: 'smart', tieBreak: 'fair' } });

test('S10 !want puts the dish in the next poll, once, with one short reply', async () => {
  const flat = makeFlat({ config: smartConfig() });
  flat.setNow('2026-12-01', '10:00');
  await flat.says('Arjun', '!want pav bhaji');
  assert.equal(flat.groupTexts().length, 1);
  assert.match(flat.groupTexts()[0], /Arjun.*Pav Bhaji/);
  await flat.tick('2026-12-01', '18:00');
  assert.ok(flat.poll().options.includes('🍞 Pav Bhaji'));
  assert.equal(flat.poll().why['🍞 Pav Bhaji'].role === 'want' || flat.poll().why['🍞 Pav Bhaji'].role === 'fresh', true);
  assert.deepEqual(flat.state.wants, {}, 'granted, so forgotten');
  await flat.says('Arjun', '!want sushi');
  assert.match(flat.groupTexts().at(-1), /Couldn't find "sushi"/);
  await flat.says('Guest', '!want paneer', { ids: 'pn' });
  assert.deepEqual(flat.state.wants, {}, 'guests cannot steer the menu');
});

test('S11 !why explains each option; names are real, the default is marked', async () => {
  const flat = makeFlat({ config: smartConfig() });
  for (let i = 0; i < 8; i++) {
    const date = addDays('2026-12-01', i);
    await flat.tick(date, '18:00');
    flat.setNow(date, '18:05');
    await flat.votes('Arjun', opt(0));
    await flat.votes('Omar', opt(0));
    await flat.votes('Isha', opt(1));
  }
  await flat.tick('2026-12-09', '18:00');
  flat.setNow('2026-12-09', '18:01');
  await flat.says('Omar', '!why');
  const reply = flat.groupTexts().at(-1);
  assert.equal(reply.split('\n').length, 4);
  for (const o of flat.poll().options) assert.ok(reply.includes(`*${o}*`));
  assert.match(reply, /the default if nobody votes/);
  assert.match(reply, /Isha has been outvoted lately|one for Isha/);
  assert.doesNotMatch(reply, /undefined|null|9198/);
});

test('S12 a fair tie-break goes to whoever has been losing, and says so by name', async () => {
  const flat = makeFlat({ config: smartConfig() });
  for (let i = 0; i < 6; i++) {
    const date = addDays('2026-12-01', i);
    await flat.tick(date, '18:00');
    flat.setNow(date, '18:05');
    await flat.votes('Arjun', opt(0));
    await flat.votes('Omar', opt(0));
    await flat.votes('Isha', opt(1)); // loses every night
  }
  const date = '2026-12-07';
  await flat.tick(date, '18:00');
  flat.setNow(date, '18:05');
  const [x, y] = flat.poll().options.filter((o) => o !== flat.poll().fallback);
  await flat.votes('Arjun', x);
  await flat.votes('Isha', y);
  await flat.tick(date, '18:45');
  assert.equal(flat.entry().dish, y);
  assert.match(flat.groupTexts().at(-1).split('\n')[0], /Isha/);
});

test('S13 with nobody owed, a tie falls back to the usual rule and never names anyone', async () => {
  const flat = makeFlat({ config: smartConfig() });
  await flat.tick('2026-12-01', '18:00');
  await flat.votes('Arjun', opt(0));
  await flat.votes('Isha', opt(1));
  await flat.tick('2026-12-01', '18:45');
  assert.doesNotMatch(flat.groupTexts().at(-1).split('\n')[0], /Arjun|Isha|Omar/);
});

test('S14 the honesty checks of the simulated month also hold with the smart strategy', async () => {
  const { days } = await simulateMonth({ seed: 5, days: 45, config: smartConfig() });
  const results = days.filter((d) => d.entry?.dish);
  assert.ok(results.length > 30);
  for (const d of days) {
    for (const m of d.messages.filter((x) => x.kind === 'text'))
      assert.doesNotMatch(m.body, /undefined|null|NaN|\{\w+\}|\(\)/, `${d.date}: ${m.body}`);
    assert.ok(d.messages.filter((x) => x.kind === 'poll').length <= 1);
    if (d.entry?.options) assert.equal(typeof d.entry.picks, 'object');
  }
});

test('S15 measured on made-up flats, smart beats classic where it should and never repeats more', () => {
  const config = JSON.parse(readFileSync('config.example.json', 'utf8'));
  const r = compare({ flats: 40, days: 75, config, strategies: ['classic', 'smart', 'smart + fair ties', 'smart, tastes switched off'] });
  const [c, s, f, blind] = [r.classic, r.smart, r['smart + fair ties'], r['smart, tastes switched off']];
  // Part of the gain is weekly balance, which needs no learning. Learning must add to it,
  // or the "learns your tastes" claim is empty.
  assert.ok(blind.satisfaction > c.satisfaction + 0.005, 'weekly balance alone helps');
  assert.ok(s.satisfaction > blind.satisfaction + 0.01, `learned tastes add on top: ${s.satisfaction} vs ${blind.satisfaction}`);
  assert.ok(s.pollHit > blind.pollHit + 0.01);
  assert.ok(s.satisfaction > c.satisfaction + 0.02, `satisfaction ${s.satisfaction} vs ${c.satisfaction}`);
  assert.ok(s.worstOff > c.worstOff + 0.02, 'the least happy roommate is better off');
  assert.ok(s.quiet > c.quiet + 0.02, 'the quiet voter is better off');
  assert.ok(s.pollHit > c.pollHit + 0.03);
  assert.ok(s.backToBack < c.backToBack / 2);
  assert.ok(s.repeat7 <= c.repeat7 + 0.005);
  assert.ok(s.distinct30 >= c.distinct30 - 3, 'variety does not collapse');
  assert.ok(f.winGap < s.winGap, 'fair ties narrow the gap in whose pick wins');
});
