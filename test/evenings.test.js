// Regression tests written as a roommate would live it: commands at odd hours, the
// laptop asleep, restarts, a full disk, config edits. Each test names what it guards.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFlat, baseConfig, opt, skip, notFallback, fallback, addDays, PEOPLE, MEMBERS } from './helpers/flat.js';
import { loadState, saveState } from '../src/state.js';
import { POOLS, pick } from '../src/lines.js';

const D = '2026-12-01'; // a Tuesday
const NEXT = '2026-12-02';
const result = (flat) => flat.groupTexts().at(-1);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A flat whose state really goes through the state file, so "restart" means reloading it. */
function onDisk(config = baseConfig()) {
  const path = join(mkdtempSync(join(tmpdir(), 'dinner-')), 'state.json');
  const boot = () => {
    const state = loadState(path, () => {});
    return makeFlat({ config, state, save: () => saveState(path, state) });
  };
  return { path, boot };
}

// --- !nodinner ---

test('E1 a night cancelled with !nodinner is never recorded as a dinner that was eaten', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.votes('Arjun', notFallback(0));
  await flat.says('Omar', '!nodinner');
  await flat.tick(D, '18:45');
  await flat.tick(D, '23:59');
  await flat.tick(NEXT, '09:00'); // next morning: the old poll gets tidied up
  assert.equal(flat.entry(D)?.dish ?? null, null, 'nobody ate anything from the bot that night');
  assert.equal(flat.cookTexts().length, 0);
  assert.equal(flat.groupTexts().length, 1, 'only the !nodinner acknowledgement');
});

test('E2 dinner switched back on late at night: the cook is not messaged, and the group is told so', async () => {
  const flat = makeFlat();
  await flat.says('Omar', '!nodinner', { at: flat.now() });
  flat.setNow(D, '22:30');
  await flat.says('Omar', '!unskip');
  assert.equal(flat.cookTexts().length, 0, 'no 10:30 pm message to the cook');
  assert.match(result(flat), /cook/i, 'the group is told the cook was not messaged');
  assert.doesNotMatch(result(flat), /offline/i, 'the bot was not offline; it must not say so');
});

test('E3 with noDinner.tellCook on, the cook hears "no dinner" once at the deadline', async () => {
  const config = { ...baseConfig(), noDinner: { tellCook: true } };
  const flat = makeFlat({ config });
  await flat.tick(D, '18:00');
  await flat.says('Omar', '!nodinner');
  await flat.tick(D, '18:45');
  await flat.tick(D, '18:46');
  assert.equal(flat.cookTexts().length, 1);
  assert.match(flat.cookTexts()[0], /nahi banana/);
  flat.setNow(D, '19:00');
  await flat.says('Arjun', '!unskip');
  assert.match(result(flat), /already off/i);
  assert.match(result(flat), /cook/i);
});

// --- the laptop asleep ---

test('E4 a poll that slept past midnight is not counted as that dish having been eaten', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  const dish = notFallback(0)(flat.poll(D));
  await flat.votes('Arjun', dish);
  await flat.tick(NEXT, '09:00');
  assert.equal(flat.groupTexts().length, 0, 'nothing announced the morning after');
  assert.equal(flat.entry(D).dish, null);
  assert.equal(flat.entry(D).reason, 'unannounced');
  // And it does not start or continue any "you didn't vote" / "your pick lost" streaks.
  await flat.tick(NEXT, '18:00');
  await flat.tick(NEXT, '18:45');
  assert.doesNotMatch(result(flat), /in a row|days running|hasn't voted/);
});

test('E5 waking up hours after the deadline: no "Tonight: X, check groceries" at 11:30 pm', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  await flat.votes('Arjun', notFallback(0));
  await flat.tick(D, '23:30');
  assert.equal(flat.groupTexts().length, 0);
  assert.equal(flat.cookTexts().length, 0);
  assert.equal(flat.entry(D).dish, null);
});

test('E6 waking shortly after the deadline: late result, cook told only within the late limit', async () => {
  const soon = makeFlat();
  await soon.tick(D, '18:00');
  await soon.tick(D, '19:05');
  assert.equal(soon.cookTexts().length, 1);
  const later = makeFlat();
  await later.tick(D, '18:00');
  await later.tick(D, '19:40');
  assert.equal(later.cookTexts().length, 0);
  assert.match(result(later), /offline.*tell the cook/);
});

test('E7 the poll went out late (bot started at 18:30): non-voters are not roasted for it', async () => {
  for (let i = 0; i < 10; i++) {
    const date = addDays(D, i);
    const flat = makeFlat();
    assert.equal(await flat.tick(date, '18:30'), 'post');
    flat.setNow(date, '18:32');
    await flat.votes('Arjun', opt(0));
    await flat.tick(date, '18:45');
    const line = result(flat).split('\n')[1];
    assert.match(line, /Isha & Omar/);
    assert.match(line, /late/i, `should own up to the short window: "${line}"`);
    assert.doesNotMatch(line, /ghost|too busy|Classic|complaints|absent/i);
  }
});

// --- history jokes must be true ---

test('E8 "hasn\'t voted in N days" does not count days when their message was unreadable', async () => {
  const flat = makeFlat();
  for (let i = 0; i < 3; i++) {
    const date = addDays(D, i);
    await flat.tick(date, '18:00');
    flat.setNow(date, '18:05');
    await flat.votes('Omar', opt(0));
    await flat.votes('Isha', opt(0));
    if (i < 2) await flat.deliver(flat.wa.stub(flat.wa.vote('Arjun', opt(1)(flat.poll()))));
    await flat.tick(date, '18:45');
  }
  assert.doesNotMatch(result(flat), /hasn't voted in|without voting/);
});

test('E9 "your pick lost N times" does not count a night the winner was swapped by !change', async () => {
  const flat = makeFlat();
  for (let i = 0; i < 3; i++) {
    const date = addDays(D, i);
    await flat.tick(date, '18:00');
    flat.setNow(date, '18:05');
    if (i === 1) {
      // Arjun's pick WON on day 2; then groceries were missing.
      await flat.votes('Arjun', opt(0));
      await flat.votes('Omar', opt(0));
      await flat.votes('Isha', opt(1));
      flat.setNow(date, '18:10');
      await flat.says('Omar', '!change');
    } else {
      await flat.votes('Arjun', opt(0));
      await flat.votes('Omar', opt(1));
      await flat.votes('Isha', opt(1));
    }
  }
  assert.doesNotMatch(result(flat), /Arjun's pick lost|Arjun is 0 for/);
});

// --- !change ---

test('E10 !change never lands on a dish that is switched off or not allowed today', async () => {
  const config = baseConfig();
  config.dishes = [
    { name: 'Dal', group: 'dal' },
    { name: 'Paneer', group: 'paneer' },
    { name: 'Chicken Curry', group: 'chicken', notOn: ['tue'] },
    { name: 'Old Dish', group: 'x', enabled: false },
  ];
  const flat = makeFlat({ config });
  await flat.tick(D, '18:00'); // Tuesday
  assert.deepEqual([...flat.poll().options].sort(), ['Dal', 'Paneer']);
  await flat.tick(D, '18:45');
  flat.setNow(D, '18:50');
  await flat.says('Omar', '!change');
  await flat.says('Omar', '!change');
  await flat.says('Omar', '!change');
  assert.ok(!['Chicken Curry', 'Old Dish'].includes(flat.entry().dish), `ended on ${flat.entry().dish}`);
  assert.ok(flat.groupTexts().every((t) => !/Chicken Curry|Old Dish/.test(t)));
});

// --- commands, as people actually type them ---

test('E11 "!skip pls", "!Skip", "  !skip  " all work; "!skipper" and plain chat do not', async () => {
  for (const body of ['!skip pls', '!Skip', '  !skip  ', '!skip tonight guys', '!SKIP!']) {
    const flat = makeFlat();
    await flat.tick(D, '18:00');
    await flat.says('Arjun', body);
    assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [flat.poll().skipOption], body);
  }
  for (const body of ['!skipper', 'skip', 'i will !skip', '!', '!!', '!foo']) {
    const flat = makeFlat();
    await flat.tick(D, '18:00');
    await flat.says('Arjun', body);
    assert.deepEqual(flat.poll().votes, {}, body);
    assert.equal(flat.groupTexts().length, 0, `"${body}" must not get a reply`);
  }
});

test('E12 !help lists the commands in one message', async () => {
  const flat = makeFlat();
  await flat.says('Arjun', '!help');
  assert.equal(flat.groupTexts().length, 1);
  for (const c of ['!skip', '!unskip', '!nodinner', '!change']) assert.match(result(flat), new RegExp(c));
});

test('E13 !unskip of your own skip while !nodinner is on: says dinner is still off', async () => {
  const flat = makeFlat();
  flat.setNow(D, '12:00');
  await flat.says('Arjun', '!skip');
  await flat.says('Omar', '!nodinner');
  await flat.says('Arjun', '!unskip');
  assert.match(result(flat), /still off/i);
  assert.equal(flat.state.skipped[D], true, "one person's !unskip of their own skip does not re-open dinner");
});

test('E14 every command, at every time of day, from everyone: never crashes, never says null/undefined', async () => {
  const times = ['00:05', '09:00', '17:59', '18:00', '18:20', '18:40', '18:45', '19:00', '19:30', '23:55'];
  const commands = ['!skip', '!unskip', '!nodinner', '!change', '!help', '!skip', '!unskip'];
  for (const prior of ['nothing', 'nodinner', 'skipped', 'voted']) {
    for (const t of times) {
      for (const cmd of commands) {
        const flat = makeFlat();
        if (prior === 'nodinner') {
          flat.setNow(D, '00:01');
          await flat.says('Omar', '!nodinner');
        }
        for (const tick of ['18:00', '18:45']) if (tick <= t) await flat.tick(D, tick);
        flat.setNow(D, t);
        if (prior === 'skipped') await flat.says('Arjun', '!skip');
        if (prior === 'voted' && flat.poll()?.id && !flat.entry()) await flat.votes('Arjun', opt(0));
        const before = JSON.stringify(flat.state);
        const sentBefore = flat.sent.length;
        await flat.says('Guest', cmd, { ids: 'pn' });
        assert.equal(JSON.stringify(flat.state), before, `guest ${cmd} at ${t} changed state`);
        assert.equal(flat.sent.length, sentBefore, `guest ${cmd} at ${t} got a reply`);
        await flat.says('Arjun', cmd);
        await flat.tick(D, t);
        assert.deepEqual(
          flat.logs.filter((l) => /failed:/.test(l)),
          [],
          `${prior} / ${cmd} at ${t}`,
        );
        for (const m of flat.sent.filter((x) => x.kind === 'text')) {
          assert.doesNotMatch(m.body, /undefined|null|NaN|\{\w+\}|\(\)/, `${prior} / ${cmd} at ${t}: ${m.body}`);
        }
        assert.ok(flat.cookTexts().length <= 2, 'the cook is not spammed');
      }
    }
  }
});

test('E15 !skip at 11:59 pm is for that day; at 00:01 it is for the new day and lands in its poll', async () => {
  const flat = makeFlat();
  flat.setNow(D, '23:59');
  await flat.says('Arjun', '!skip');
  assert.ok(flat.state.preSkips[D]?.[PEOPLE.Arjun.pn]);
  flat.setNow(NEXT, '00:01');
  await flat.says('Omar', '!skip');
  await flat.tick(NEXT, '18:00');
  assert.deepEqual(flat.poll(NEXT).votes, { [PEOPLE.Omar.pn]: [flat.poll(NEXT).skipOption] });
});

// --- restarts, crashes, disk ---

test('E16 a crash while the poll was being sent does not leave the day without a poll', async () => {
  const { path, boot } = onDisk();
  const flat = boot();
  // The send hangs; meanwhile something else saves state (a !skip), then the process dies.
  flat.chat.sendPoll = () => new Promise(() => {});
  flat.tick(D, '18:00');
  await new Promise((r) => setImmediate(r));
  await flat.says('Omar', '!skip'); // saved to disk, placeholder and all
  assert.ok(loadState(path, () => {}).polls[D], 'the half-posted poll reached the disk');
  const again = boot();
  assert.equal(await again.tick(D, '18:02'), 'post');
  assert.equal(again.polls().length, 1);
});

test('E17 disk full all evening: still exactly one poll, one result, one cook message', async () => {
  const flat = makeFlat({
    save: () => {
      throw new Error('ENOSPC: no space left on device');
    },
  });
  for (const t of ['18:00', '18:01', '18:02']) await flat.tick(D, t);
  await flat.votes('Arjun', opt(0));
  for (const t of ['18:45', '18:46', '18:47']) await flat.tick(D, t);
  assert.equal(flat.polls().length, 1);
  assert.equal(flat.groupTexts().length, 1);
  assert.equal(flat.cookTexts().length, 1);
});

test('E18 the result fails to send twice, then goes: one result, one cook message, nothing lost', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  flat.failSend.text = 3; // group, cook, group again
  await flat.tick(D, '18:45');
  await flat.tick(D, '18:46');
  await flat.tick(D, '18:47');
  await flat.tick(D, '18:48');
  assert.equal(flat.groupTexts().length, 1);
  assert.equal(flat.cookTexts().length, 1);
});

test('E19 a state file that is valid JSON but the wrong shape falls back to the backup, not a crash loop', async () => {
  const { path, boot } = onDisk();
  const flat = boot();
  await flat.tick(D, '18:00');
  await flat.tick(D, '18:45'); // two saves: state.json + state.json.bak both exist
  for (const junk of ['{"history":null,"polls":[]}', '[]', '"oops"', '{"history":[{"date":5}],"polls":{}}', '']) {
    writeFileSync(path, junk);
    const logs = [];
    const state = loadState(path, (m) => logs.push(m));
    assert.ok(Array.isArray(state.history) && state.polls && typeof state.polls === 'object', junk);
    assert.ok(state.polls[D], `restored from the backup for ${JSON.stringify(junk)}`);
    const again = makeFlat({ state });
    await again.tick(NEXT, '18:00');
    assert.equal(again.polls().length, 1);
  }
});

// --- config edits between days ---

test('E20 a roommate moves out (removed from config): not named, not expected, not counted for the cook', async () => {
  const config = baseConfig();
  const flat = makeFlat({ config });
  await flat.tick(D, '18:00');
  await flat.votes('Arjun', opt(0));
  await flat.tick(D, '18:45');
  delete config.members['919800000002']; // Isha leaves
  await flat.tick(NEXT, '18:00');
  flat.setNow(NEXT, '18:05');
  await flat.votes('Arjun', opt(0));
  await flat.votes('Omar', opt(0)); // everyone left has voted: closes early
  assert.ok(flat.entry(NEXT), 'two members, two votes: decided');
  assert.doesNotMatch(result(flat), /Isha|three|3 out of 3/i);
  assert.match(flat.cookTexts().at(-1), /2 logon ke liye/);
});

test('E21 a dish deleted from config after the poll went out can still win; later days carry on', async () => {
  const config = baseConfig();
  const flat = makeFlat({ config });
  await flat.tick(D, '18:00');
  const dish = opt(0)(flat.poll());
  config.dishes.splice(
    config.dishes.findIndex((d) => d.name === dish),
    1,
  );
  await flat.votes('Arjun', dish);
  await flat.tick(D, '18:45');
  assert.equal(flat.entry(D).dish, dish);
  for (let i = 1; i <= 5; i++) {
    await flat.tick(addDays(D, i), '18:00');
    assert.ok(!flat.poll(addDays(D, i)).options.includes(dish));
    await flat.tick(addDays(D, i), '18:45');
  }
  assert.deepEqual(
    flat.logs.filter((l) => /failed/.test(l)),
    [],
  );
});

test('E22 no dish is allowed today (every dish notOn): no crash loop; the group is told once, the cook nothing', async () => {
  const config = baseConfig();
  config.dishes = [{ name: 'Chicken', group: 'chicken', notOn: ['tue'] }];
  const flat = makeFlat({ config });
  for (const t of ['18:00', '18:01', '18:45', '18:46']) await flat.tick(D, t);
  assert.equal(flat.polls().length, 0);
  assert.equal(flat.groupTexts().length, 1);
  assert.match(flat.groupTexts()[0], /No dinner poll today.*Tuesday/);
  assert.equal(flat.cookTexts().length, 0);
  assert.deepEqual(
    flat.logs.filter((l) => /failed/.test(l)),
    [],
  );
});

// --- wording ---

test('E23 no wording slot ever uses the same line two days running, for a whole year', () => {
  for (const [slot, pool] of Object.entries(POOLS)) {
    if (pool.length < 2) continue;
    let prev = null;
    for (let i = 0; i < 366; i++) {
      const line = pick(pool, addDays('2026-11-01', i), slot);
      assert.notEqual(line, prev, `${slot} repeated on ${addDays('2026-11-01', i)}: "${line}"`);
      prev = line;
    }
  }
});

test('E24 a flat of two or four never hears "all three of you" or "3 out of 3"', async () => {
  for (const members of [
    { 919800000001: 'Arjun', 919800000003: 'Omar' },
    { ...MEMBERS, 919800000055: 'Guest' },
  ]) {
    const n = Object.keys(members).length;
    const names = Object.values(members);
    for (let i = 0; i < 40; i++) {
      const date = addDays(D, i);
      const flat = makeFlat({ config: { ...baseConfig(), members } });
      await flat.tick(date, '18:00');
      const mode = i % 4; // unanimous, nobody votes, everyone skips, split
      for (const [k, who] of names.entries()) {
        if (mode === 1) continue;
        await flat.votes(who, mode === 2 ? skip : mode === 0 ? opt(0) : opt(k % 2), { ids: 'pn' });
      }
      await flat.tick(date, '18:45');
      assert.doesNotMatch(result(flat), /\bthree\b|\b3 out of 3\b|\bThree\b/, `${n} members: ${result(flat)}`);
    }
  }
});

test('E25 the fallback named in the poll title is the dish that wins when nobody votes', async () => {
  const flat = makeFlat();
  await flat.tick(D, '18:00');
  const title = flat.polls()[0].title;
  await flat.tick(D, '18:45');
  assert.match(title, new RegExp(esc(fallback(flat.poll()))));
  assert.equal(flat.entry().dish, fallback(flat.poll()));
});
