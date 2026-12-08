// Lives a few simulated months in the flat (scripts/month.js: random votes plus everything
// that goes wrong on real WhatsApp) and checks every message against what really happened.
// The rule being tested: the bot never claims something that didn't happen, and never
// blames someone for something that wasn't their fault.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateMonth } from '../scripts/month.js';
import { POOLS } from '../src/lines.js';

const WHO = ['Arjun', 'Isha', 'Omar'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Regexes that recognise a "didn't vote" line and capture who it names. */
const MISSING = [...POOLS.missing, ...POOLS.missingLatePoll].map(
  (t) =>
    new RegExp(
      '^' +
        esc(t)
          .replace('\\{missing\\}', '(.+?)')
          .replace(/\\\{\w+\\\}/g, '.*') +
        '$',
    ),
);
const namesIn = (s) => WHO.filter((w) => new RegExp(`\\b${w}\\b`).test(s));
const isResult = (m) =>
  m.to === 'group' &&
  m.kind === 'text' &&
  !/^(👍|🔄|🍽️ !skip|Already|Dinner's already|Nothing to change|Still sending|That's 3)/.test(m.body);

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

test('M1 a year of evenings: every message matches what actually happened', async () => {
  let checked = 0;
  for (const seed of SEEDS) {
    const { days } = await simulateMonth({ seed, days: 30 });
    for (const day of days) {
      const ctx = `seed ${seed} ${day.date} [${day.truth.events.join('; ')}]`;
      const { truth, poll } = day;
      const results = day.messages.filter(isResult);
      const cook = day.messages.filter((m) => m.to === 'cook');
      assert.ok(day.messages.filter((m) => m.kind === 'poll').length <= 1, `${ctx}: more than one poll`);
      assert.ok(results.length <= 1, `${ctx}: more than one result:\n${results.map((r) => r.body).join('\n--\n')}`);
      for (const m of day.messages.filter((x) => x.kind === 'text')) {
        assert.doesNotMatch(m.body, /undefined|null|NaN|\{\w+\}|\(\)|\s{2,}\S/, `${ctx}: ${m.body}`);
      }
      if (truth.noDinner) {
        assert.equal(results.length + cook.length, 0, `${ctx}: dinner was off`);
        continue;
      }
      if (!results.length) continue;
      checked++;
      const body = results[0].body;
      const lines = body.split('\n');
      const voters = WHO.filter((w) => truth.picks[w] && truth.picks[w] !== 'SKIP');
      const skippers = WHO.filter((w) => truth.picks[w] === 'SKIP');
      const silent = WHO.filter((w) => !truth.picks[w] && !truth.unreadable.has(w));
      const unreadable = WHO.filter((w) => !truth.picks[w] && truth.unreadable.has(w));
      const dish = truth.dishBeforeChange;

      if (skippers.length === 3) {
        assert.equal(dish, null, ctx);
        assert.equal(cook.length ? /nahi banana/.test(cook[0].body) : true, true, ctx);
        continue;
      }
      // The winner is what the counted votes say.
      const tally = {};
      for (const w of voters) tally[truth.picks[w]] = (tally[truth.picks[w]] ?? 0) + 1;
      const max = Math.max(0, ...Object.values(tally));
      const top = Object.keys(tally).filter((d) => tally[d] === max);
      if (poll?.id) {
        if (!voters.length) assert.equal(dish, poll.fallback, `${ctx}: no dish votes -> the announced default`);
        else assert.ok(top.includes(dish), `${ctx}: ${dish} was not (one of) the most voted: ${JSON.stringify(tally)}`);
      }
      assert.ok(lines[0].includes(`*${dish}*`), `${ctx}: headline names the dish`);
      // Credit goes to exactly the people who picked the winner.
      // (Tie headlines name the dishes, not the voters.)
      const credited = namesIn(lines[0].split('*').at(-1));
      const pickedIt = voters.filter((w) => truth.picks[w] === dish);
      for (const w of credited) assert.ok(pickedIt.includes(w), `${ctx}: ${w} credited wrongly\n${body}`);
      if (voters.length && top.length === 1) assert.deepEqual(credited, pickedIt, `${ctx}\n${body}`);
      // "Didn't vote" names exactly the people who really didn't; never a voter, a skipper or an unreadable one.
      const missingLines = lines.slice(1).filter((l) => MISSING.some((re) => re.test(l)));
      assert.ok(missingLines.length <= 1, ctx);
      const blamed = missingLines.length ? namesIn(missingLines[0]) : [];
      for (const w of blamed) assert.ok(silent.includes(w), `${ctx}: ${w} blamed unfairly\n${body}`);
      const everyoneSilent = silent.length === 3;
      const closedEarly = voters.length + skippers.length === 3;
      if (poll?.id && !everyoneSilent && !closedEarly) assert.deepEqual(blamed, silent, `${ctx}: non-voters not named\n${body}`);
      // Unreadable: owned up to, by name.
      const warn = lines.find((l) => l.startsWith('⚠️')) ?? '';
      assert.deepEqual(namesIn(warn), poll?.id ? unreadable : [], `${ctx}\n${body}`);
      // Teasing "nobody voted" only when truly nobody did and nothing was unreadable.
      if (/Nobody voted|Zero votes|Silent treatment|Empty ballot|No votes means|I asked, you ignored/.test(lines[0])) {
        assert.ok(everyoneSilent && !unreadable.length, `${ctx}\n${body}`);
      }
      // The skip tease names exactly the skippers.
      const tease = lines.slice(1).filter(
        (l) =>
          POOLS.dateOne.concat(POOLS.dateMany).some((t) =>
            l.includes(
              t
                .replace(/\{names?\}/, '')
                .trim()
                .slice(0, 12),
            ),
          ) || /date|skip|plans|fancy|eating out|out tonight|love over/i.test(l),
      );
      if (poll?.id && skippers.length)
        assert.ok(
          tease.some((l) => skippers.every((w) => l.includes(w))),
          `${ctx}: skippers not teased by name\n${body}`,
        );
      // The cook hears the dish and the right headcount, once (plus one per !change).
      const changes = day.messages.filter((m) => m.body?.startsWith('🔄')).length;
      assert.ok(cook.length <= 1 + changes, `${ctx}: cook spammed`);
      if (cook.length) {
        const eating = 3 - (poll?.id ? skippers.length : 0);
        assert.match(cook[0].body, new RegExp(eating === 1 ? 'sirf 1 bande' : `${eating} logon`), `${ctx}: ${cook[0].body}`);
        assert.ok(cook[0].body.includes(dish.replace(/^[^\p{L}]+/u, '')), ctx);
      }
      if (/I was offline/.test(body)) assert.equal(cook.length, 0, `${ctx}: said "tell the cook" but messaged them too`);
    }
  }
  assert.ok(checked > 250, `only ${checked} results checked`);
});

test('M2 history jokes stay occasional: no nagging, no daily "comeback"', async () => {
  for (const seed of [1, 2, 3, 4]) {
    const { days } = await simulateMonth({ seed, days: 60 });
    const bodies = days.map((d) => d.messages.find(isResult)?.body ?? '');
    const count = (re) => bodies.filter((b) => re.test(b)).length;
    assert.ok(
      // Turned-down dishes rest 10-15 days, so real comebacks are more common: at most about weekly.
      count(/is back after|First .* in \d+ days/) <= 8,
      `seed ${seed}: comeback ${count(/is back after|First .* in \d+ days/)}x in 60 days`,
    );
    // The same person is not nagged about the same streak two days running.
    const nag = /(hasn't voted in|without voting|pick lost|is 0 for|days running|days straight)/;
    for (let i = 1; i < bodies.length; i++) {
      for (const w of WHO) {
        const hit = (b) => b.split('\n').some((l) => l.includes(w) && nag.test(l));
        assert.ok(
          !(hit(bodies[i]) && hit(bodies[i - 1])),
          `seed ${seed}: ${w} nagged two days running\n${bodies[i - 1]}\n---\n${bodies[i]}`,
        );
      }
    }
  }
});

test('M3 a calm month (no mishaps): one poll, one result, one cook message every single day', async () => {
  const { days } = await simulateMonth({ seed: 3, days: 30, calm: true });
  for (const day of days) {
    assert.equal(day.messages.filter((m) => m.kind === 'poll').length, 1, day.date);
    assert.equal(day.messages.filter(isResult).length, 1, day.date);
    assert.equal(day.messages.filter((m) => m.to === 'cook').length, 1, day.date);
    assert.equal(day.messages.length, 3, `${day.date}: nothing else in the group`);
  }
});
