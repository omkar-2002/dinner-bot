// Runs the daily routine end to end against a fake WhatsApp, including saving
// and reloading state from disk the way a restart would.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDinner } from '../src/dinner.js';
import { loadState, saveState } from '../src/state.js';
import { toMinutes } from '../src/schedule.js';
import { POOLS, fill, countWords } from '../src/lines.js';

const config = {
  schedule: { pollAt: '17:30', decideAt: '18:30', lateLimitMinutes: 90 },
  recommend: { optionsPerPoll: 3, noRepeatDays: 2 },
  dishes: [
    { name: 'Dal', group: 'dal' },
    { name: 'Paneer', group: 'paneer' },
    { name: 'Aloo Gobi', group: 'sabzi' },
    { name: 'Pulao', group: 'rice' },
  ],
};

function fakeChat() {
  const sent = [];
  let n = 0;
  return {
    sent,
    async sendPoll(jid, title, options, secret) {
      sent.push({ jid, kind: 'poll', title, options, secret });
      return { id: `POLL${++n}`, message: { pollCreationMessage: { name: title } } };
    },
    async sendText(jid, body) {
      sent.push({ jid, kind: 'text', body });
    },
  };
}

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'dinner-')), 'state.json');
  const state = loadState(path);
  const chat = fakeChat();
  const dinner = createDinner({
    config,
    state,
    save: () => saveState(path, state),
    chat,
    groupJid: () => 'flat@g.us',
    cookJid: 'cook@s.whatsapp.net',
    log: () => {},
    pollRetryMs: 0,
  });
  return { path, state, chat, dinner };
}

const at = (hhmm, date = '2026-11-26') => ({ date, minutes: toMinutes(hhmm) });

test('full day: poll, votes, decide, group + cook told once', async () => {
  const { path, state, chat, dinner } = setup();
  assert.equal(await dinner.tick(at('17:30')), 'post');
  assert.equal(await dinner.tick(at('17:31')), null, 'no second poll');

  const poll = state.polls['2026-11-26'];
  const pick = poll.options[1];
  await dinner.recordVote('POLL1', 'a', [pick]);
  await dinner.recordVote('POLL1', 'b', [pick]);
  await dinner.recordVote('POLL1', 'c', [poll.options[2]]);
  await dinner.recordVote('POLL1', 'c', []); // c takes their vote back

  assert.equal(await dinner.tick(at('18:30')), 'decide');
  assert.equal(await dinner.tick(at('18:31')), null, 'decides once');

  const texts = chat.sent.filter((m) => m.kind === 'text');
  assert.equal(texts.length, 2);
  assert.equal(texts[0].jid, 'flat@g.us');
  assert.match(texts[0].body, new RegExp(pick.replace(/[+]/g, '\\+')));
  assert.equal(texts[1].jid, 'cook@s.whatsapp.net');
  assert.match(texts[1].body, new RegExp(pick));

  // State survives a restart: secret comes back as a Buffer, history is kept.
  const reloaded = loadState(path);
  assert.ok(Buffer.isBuffer(reloaded.polls['2026-11-26'].secret));
  assert.equal(reloaded.polls['2026-11-26'].secret.length, 32);
  assert.deepEqual(
    reloaded.history.map((h) => [h.dish, h.reason]),
    [[pick, 'vote']],
  );
});

test('votes after the decision are ignored', async () => {
  const { dinner } = setup();
  await dinner.tick(at('17:30'));
  await dinner.tick(at('18:30'));
  assert.equal(await dinner.recordVote('POLL1', 'late', ['Dal']), false);
});

test('bot offline at poll time still gives the cook a dish', async () => {
  const { state, chat, dinner } = setup();
  assert.equal(await dinner.tick(at('18:45')), 'decide');
  assert.equal(state.history[0].reason, 'skipped-poll');
  assert.equal(chat.sent.filter((m) => m.jid === 'cook@s.whatsapp.net').length, 1);
});

test('!nodinner stops the poll and the cook message; !unskip undoes it', async () => {
  const { chat, dinner } = setup();
  assert.match(await dinner.handleCommand('!nodinner', at('12:00'), A), /No dinner tonight/);
  assert.equal(await dinner.tick(at('17:30')), null);
  assert.equal(await dinner.tick(at('18:30')), null);
  assert.equal(chat.sent.length, 0);
  assert.match(await dinner.handleCommand(' !UNSKIP ', at('12:00'), A), /back on/i);
  assert.equal(await dinner.tick(at('18:30')), 'decide');
});

test('!skip after the result says so instead of pretending', async () => {
  const { dinner } = setup();
  await dinner.tick(at('18:30'));
  assert.match(await dinner.handleCommand('!skip', at('18:40'), A), /Already told the cook/);
});

test('a failed poll send is retried on the next tick', async () => {
  const { state, chat, dinner } = setup();
  const real = chat.sendPoll;
  chat.sendPoll = async () => {
    throw new Error('offline');
  };
  await dinner.tick(at('17:30'));
  assert.equal(state.polls['2026-11-26'], undefined);
  chat.sendPoll = real;
  assert.equal(await dinner.tick(at('17:31')), 'post');
  assert.ok(state.polls['2026-11-26'].id);
});

test('the next day does not repeat the dish just eaten', async () => {
  const { state, dinner } = setup();
  await dinner.tick(at('17:30'));
  await dinner.tick(at('18:30'));
  const eaten = state.history[0].dish;
  await dinner.tick(at('17:30', '2026-11-27'));
  assert.ok(!state.polls['2026-11-27'].options.includes(eaten));
});

// --- Result messages for each case (3 members, as in the flat) ---

const A = '919800000001@s.whatsapp.net';
const I = '919800000002@s.whatsapp.net';
const O = '919800000003@s.whatsapp.net';

async function withMembers(fn) {
  config.members = { 919800000001: 'Arjun', 919800000002: 'Isha', 919800000003: 'Omar' };
  try {
    await fn();
  } finally {
    delete config.members;
  }
}
const groupLines = (chat) => chat.sent.filter((m) => m.jid === 'flat@g.us' && m.kind === 'text').map((m) => m.body);
const cookLines = (chat) => chat.sent.filter((m) => m.jid === 'cook@s.whatsapp.net');

test('a vote taken back means not everyone has voted', () =>
  withMembers(async () => {
    const { state, chat, dinner } = setup();
    await dinner.tick(at('17:30'));
    const [x] = state.polls['2026-11-26'].options;
    await dinner.recordVote('POLL1', A, [x], at('17:40'));
    await dinner.recordVote('POLL1', I, [x], at('17:40'));
    await dinner.recordVote('POLL1', I, [], at('17:41'));
    await dinner.recordVote('POLL1', O, [x], at('17:42'));
    assert.equal(groupLines(chat).length, 0);
  }));

test('the same vote delivered twice is counted once', () =>
  withMembers(async () => {
    const { state, chat, dinner } = setup();
    await dinner.tick(at('17:30'));
    const [x] = state.polls['2026-11-26'].options;
    await dinner.recordVote('POLL1', A, [x], at('17:40'));
    await dinner.recordVote('POLL1', A, [x], at('17:40'));
    await dinner.recordVote('POLL1', I, [x], at('17:40'));
    assert.equal(groupLines(chat).length, 0, '2 people voted, not 3');
  }));

test('skipped day: last vote does not trigger a decision', () =>
  withMembers(async () => {
    const { state, chat, dinner } = setup();
    await dinner.tick(at('17:30'));
    await dinner.handleCommand('!nodinner', at('17:35'), A);
    const [x] = state.polls['2026-11-26'].options;
    for (const v of [A, I, O]) await dinner.recordVote('POLL1', v, [x], at('17:40'));
    assert.equal(groupLines(chat).length, 0);
    assert.equal(cookLines(chat).length, 0);
  }));

test('last vote and the timer at the same moment: decided once', () =>
  withMembers(async () => {
    const { state, chat, dinner } = setup();
    await dinner.tick(at('17:30'));
    const [x] = state.polls['2026-11-26'].options;
    await dinner.recordVote('POLL1', A, [x], at('18:29'));
    await dinner.recordVote('POLL1', I, [x], at('18:29'));
    await Promise.all([dinner.recordVote('POLL1', O, [x], at('18:30')), dinner.tick(at('18:30'))]);
    assert.equal(groupLines(chat).length, 1);
    assert.equal(cookLines(chat).length, 1);
    assert.equal(state.history.length, 1);
  }));

// --- Skip option ---

const SKIP = '🙅 Skip (not eating)';

test('every poll ends with a Skip option', async () => {
  const { chat, dinner } = setup();
  await dinner.tick(at('17:30'));
  const poll = chat.sent.find((m) => m.kind === 'poll');
  assert.equal(poll.options.at(-1), SKIP);
  assert.equal(poll.options.length, config.recommend.optionsPerPoll + 1);
});

test('everyone skips: no dinner, cook told not to cook', () =>
  withMembers(async () => {
    const { state, chat, dinner } = setup();
    await dinner.tick(at('17:30'));
    for (const v of [A, I, O]) await dinner.recordVote('POLL1', v, [SKIP], at('17:40'));
    assert.ok(possible('allSkipped').includes(groupLines(chat)[0].split('\n')[0]));
    assert.match(cookLines(chat)[0].body, /dinner nahi banana hai/);
    assert.equal(state.history[0].dish, null);
    assert.equal(await dinner.tick(at('18:30')), null);
  }));

test('skip is never counted as a dish, even in a tie', () =>
  withMembers(async () => {
    const { state, dinner } = setup();
    await dinner.tick(at('17:30'));
    const [x, y] = state.polls['2026-11-26'].options;
    await dinner.recordVote('POLL1', A, [SKIP], at('17:40'));
    await dinner.recordVote('POLL1', I, [x], at('17:40'));
    await dinner.recordVote('POLL1', O, [y], at('17:40'));
    assert.equal(state.history[0].reason, 'tie');
    assert.ok([x, y].includes(state.history[0].dish));
    assert.deepEqual(state.history[0].counts[SKIP], undefined);
  }));

test('a dish eaten after an all-skip day is unaffected (null history entries are harmless)', () =>
  withMembers(async () => {
    const { state, dinner } = setup();
    await dinner.tick(at('17:30'));
    for (const v of [A, I, O]) await dinner.recordVote('POLL1', v, [SKIP], at('17:40'));
    await dinner.tick(at('17:30', '2026-11-27'));
    assert.equal(state.polls['2026-11-27'].options.length, 3);
  }));

// --- Message facts, whatever the wording ---
// Each result line must be one of the pool lines filled with the right facts.

function possible(slot, vars = {}) {
  const whys = vars.whyPool ? POOLS[vars.whyPool] : [undefined];
  return POOLS[slot].flatMap((t) => whys.map((w) => fill(t, { ...countWords(3), ...vars, why: w })));
}
function isOneOf(actual, slot, vars) {
  assert.ok(possible(slot, vars).includes(actual), `"${actual}" is not a valid "${slot}" line`);
}
const parts = (body) => body.split('\n');

/** Runs one evening on `date`. votes: [[jid, pickFn]] where pickFn(poll) -> option. */
async function evening(ctx, date, votes, { closeAt = '18:30', voteAt = '17:40' } = {}) {
  await ctx.dinner.tick(at('17:30', date));
  const poll = ctx.state.polls[date];
  for (const [who, choose] of votes) await ctx.dinner.recordVote(poll.id, who, [choose(poll)], at(voteAt, date));
  await ctx.dinner.tick(at(closeAt, date));
  return { poll, body: groupLines(ctx.chat).at(-1), entry: ctx.state.history.at(-1) };
}
const first = (p) => p.options[0];
const second = (p) => p.options[1];
const third = (p) => p.options[2];
const skip = (p) => p.skipOption;
const nonDefault = (i) => (p) => p.options.filter((o) => o !== p.fallback)[i];

const DATES = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 11, 1) + i * 86400000).toISOString().slice(0, 10));

test('everyone voted, clear winner: right facts on every date', () =>
  withMembers(async () => {
    for (const date of DATES) {
      const ctx = setup();
      const { poll, body } = await evening(ctx, date, [
        [A, first],
        [I, second],
        [O, first],
      ]);
      const [head, grocery, ...rest] = parts(body);
      isOneOf(head, 'everyoneVoted', { dish: poll.options[0], who: ' (Arjun & Omar)' });
      isOneOf(grocery, 'grocery');
      assert.deepEqual(rest, [], 'nothing else on a plain day');
      assert.equal(cookLines(ctx.chat).length, 1);
    }
  }));

test('everyone voted, 2-way tie, nothing eaten yet: honest coin-flip reason', () =>
  withMembers(async () => {
    for (const date of DATES.slice(0, 20)) {
      const ctx = setup();
      const { poll, body, entry } = await evening(ctx, date, [
        [A, nonDefault(0)],
        [I, nonDefault(1)],
        [O, skip],
      ]);
      const tied = poll.options.filter((o) => o !== poll.fallback).slice(0, 2);
      assert.ok(tied.includes(entry.dish));
      isOneOf(parts(body)[0], 'tie', { tied: tied.join(' vs '), dish: entry.dish, whyPool: 'whyCoin' });
    }
  }));

test('tie broken by "haven\'t had it in a while" only when that is true', () =>
  withMembers(async () => {
    const ctx = setup();
    // Two non-default dishes; one was eaten 10 days ago, the other 2 days ago.
    await ctx.dinner.tick(at('17:30', '2026-12-20'));
    const poll = ctx.state.polls['2026-12-20'];
    const [x, y] = poll.options.filter((o) => o !== poll.fallback);
    ctx.state.history.push({ date: '2026-12-10', dish: x, reason: 'vote' }, { date: '2026-12-18', dish: y, reason: 'vote' });
    await ctx.dinner.recordVote(poll.id, A, [x], at('17:40', '2026-12-20'));
    await ctx.dinner.recordVote(poll.id, I, [y], at('17:40', '2026-12-20'));
    await ctx.dinner.recordVote(poll.id, O, [skip(poll)], at('17:40', '2026-12-20'));
    const head = parts(groupLines(ctx.chat).at(-1))[0];
    isOneOf(head, 'tie', { tied: poll.options.filter((o) => o === x || o === y).join(' vs '), dish: x, whyPool: 'whyOverdue' });
  }));

test("time's up, tie including the default: default reason + who didn't vote", () =>
  withMembers(async () => {
    for (const date of DATES.slice(0, 20)) {
      const ctx = setup();
      const { poll, body } = await evening(ctx, date, [
        [A, (p) => p.fallback],
        [I, nonDefault(0)],
      ]);
      const tied = poll.options.filter((o) => o === poll.fallback || o === poll.options.filter((x) => x !== poll.fallback)[0]);
      const [head, missing, grocery] = parts(body);
      isOneOf(head, 'timeUpTie', { tied: tied.join(' vs '), dish: poll.fallback, whyPool: 'whyDefault' });
      isOneOf(missing, 'missing', { missing: 'Omar', was: 'was', votewas: 'vote was' });
      isOneOf(grocery, 'grocery');
    }
  }));

test("time's up with a winner: names voters and who didn't vote", () =>
  withMembers(async () => {
    for (const date of DATES.slice(0, 20)) {
      const ctx = setup();
      const { poll, body } = await evening(ctx, date, [[A, first]]);
      const [head, missing, grocery] = parts(body);
      isOneOf(head, 'timeUp', { dish: poll.options[0], who: ' (Arjun)' });
      isOneOf(missing, 'missing', { missing: 'Isha & Omar', was: 'were', votewas: 'votes were' });
      isOneOf(grocery, 'grocery');
    }
  }));

test('nobody voted: default, no "who didn\'t vote" line (it was everyone)', () =>
  withMembers(async () => {
    for (const date of DATES.slice(0, 20)) {
      const ctx = setup();
      const { poll, body } = await evening(ctx, date, []);
      const [head, grocery, ...rest] = parts(body);
      isOneOf(head, 'nobodyVoted', { dish: poll.fallback });
      isOneOf(grocery, 'grocery');
      assert.deepEqual(rest, []);
    }
  }));

test('one person skips: dish from the others, tease names the skipper', () =>
  withMembers(async () => {
    for (const date of DATES.slice(0, 20)) {
      const ctx = setup();
      const { poll, body } = await evening(ctx, date, [
        [A, skip],
        [I, first],
        [O, first],
      ]);
      const [head, grocery, tease] = parts(body);
      isOneOf(head, 'everyoneVoted', { dish: poll.options[0], who: ' (Isha & Omar)' });
      isOneOf(grocery, 'grocery');
      isOneOf(tease, 'dateOne', { name: 'Arjun' });
    }
  }));

test('two skip, one votes: plural tease', () =>
  withMembers(async () => {
    const ctx = setup();
    const { body } = await evening(ctx, '2026-12-03', [
      [A, skip],
      [I, skip],
      [O, third],
    ]);
    isOneOf(parts(body)[2], 'dateMany', { names: 'Arjun & Isha' });
  }));

test("skip + no dish votes at time's up: default, who didn't vote, tease", () =>
  withMembers(async () => {
    const ctx = setup();
    const { poll, body } = await evening(ctx, '2026-12-03', [[A, skip]]);
    const [head, missing, grocery, tease] = parts(body);
    isOneOf(head, 'noDishVotes', { dish: poll.fallback });
    isOneOf(missing, 'missing', { missing: 'Isha & Omar', was: 'were', votewas: 'votes were' });
    isOneOf(grocery, 'grocery');
    isOneOf(tease, 'dateOne', { name: 'Arjun' });
  }));

test('everyone skips: no grocery line, all-skipped wording', () =>
  withMembers(async () => {
    const ctx = setup();
    const { body } = await evening(ctx, '2026-12-03', [
      [A, skip],
      [I, skip],
      [O, skip],
    ]);
    const [head, tease, ...rest] = parts(body);
    isOneOf(head, 'allSkipped');
    isOneOf(tease, 'allSkippedTease');
    assert.deepEqual(rest, []);
  }));

test('bot missed the poll: missed-poll line + grocery', async () => {
  const ctx = setup();
  await ctx.dinner.tick(at('18:45', '2026-12-03'));
  const [head, grocery] = parts(groupLines(ctx.chat)[0]);
  isOneOf(head, 'missedPoll', { dish: ctx.state.history[0].dish });
  isOneOf(grocery, 'grocery');
});

test('names unknown: no empty "()" and generic tease', async () => {
  const ctx = setup();
  const { body } = await evening(ctx, '2026-12-03', [
    [A, skip],
    [I, first],
  ]);
  assert.ok(!body.includes('()'));
  assert.ok(possible('dateSomeone').some((l) => body.includes(l)));
});

test('wording varies: never the same headline two days running, many different ones', () =>
  withMembers(async () => {
    const heads = [];
    for (const date of DATES) {
      const ctx = setup();
      heads.push(
        parts(
          (
            await evening(ctx, date, [
              [A, first],
              [I, first],
              [O, second],
            ])
          ).body,
        )[0],
      );
    }
    for (let i = 1; i < heads.length; i++) assert.notEqual(heads[i], heads[i - 1]);
    assert.ok(new Set(heads.map((h) => h.split('*')[0])).size >= 6);
  }));

// --- History jokes (one at most, only when true) ---

async function days(ctx, startDate, n, votesFor) {
  let last;
  for (let i = 0; i < n; i++) {
    const date = new Date(Date.parse(startDate + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);
    last = await evening(ctx, date, votesFor(i));
  }
  return last;
}

test('missing streak: 3rd day without voting gets called out', () =>
  withMembers(async () => {
    const ctx = setup();
    const last = await days(ctx, '2026-12-01', 3, () => [
      [A, first],
      [O, first],
    ]);
    const extra = parts(last.body).at(-1);
    isOneOf(extra, 'missingStreak', { name: 'Isha', n: 3 });
  }));

test('skip streak: 3rd date in a week gets called out', () =>
  withMembers(async () => {
    const ctx = setup();
    const last = await days(ctx, '2026-12-01', 3, () => [
      [A, skip],
      [I, first],
      [O, first],
    ]);
    assert.ok(possible('skipStreak', { name: 'Arjun', nth: '3rd' }).includes(parts(last.body).at(-1)));
  }));

test('default streak: 3 no-vote days in a row', async () => {
  const ctx = setup();
  const last = await days(ctx, '2026-12-01', 3, () => []);
  isOneOf(parts(last.body).at(-1), 'defaultStreak', { n: 3 });
});

test('unanimous gets a line', () =>
  withMembers(async () => {
    const ctx = setup();
    const { body } = await evening(ctx, '2026-12-03', [
      [A, first],
      [I, first],
      [O, first],
    ]);
    isOneOf(parts(body).at(-1), 'unanimous');
  }));

test('no history joke on an ordinary first day', () =>
  withMembers(async () => {
    const ctx = setup();
    const { body } = await evening(ctx, '2026-12-03', [
      [A, first],
      [I, second],
      [O, first],
    ]);
    assert.equal(parts(body).length, 2);
  }));

test('at most one history joke even when several are true', () =>
  withMembers(async () => {
    const ctx = setup();
    // Isha never votes (missing streak) and everyone else agrees... plus default days
    const last = await days(ctx, '2026-12-01', 4, () => []);
    assert.ok(parts(last.body).length <= 3);
  }));

test('a guest in the group cannot close the poll early', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, A, [p.options[0]], at('17:40'));
    await ctx.dinner.recordVote(p.id, I, [p.options[0]], at('17:40'));
    await ctx.dinner.recordVote(p.id, '919999999999@s.whatsapp.net', [p.options[1]], at('17:41'));
    assert.equal(groupLines(ctx.chat).length, 0, 'Omar has not voted yet');
    await ctx.dinner.recordVote(p.id, O, [p.options[0]], at('17:42'));
    assert.equal(groupLines(ctx.chat).length, 1);
  }));

test('voters seen only by @lid id still close the poll once 3 have answered', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, A, [p.options[0]], at('17:40'));
    await ctx.dinner.recordVote(p.id, '111@lid', [p.options[0]], at('17:40'));
    assert.equal(groupLines(ctx.chat).length, 0);
    await ctx.dinner.recordVote(p.id, '222@lid', [p.options[1]], at('17:41'));
    assert.equal(groupLines(ctx.chat).length, 1);
  }));

// --- Reviewer findings, each pinned by a test ---

test('#3 disk full: a failing save never re-posts the poll', async () => {
  const ctx = setup();
  const dinner = createDinner({
    config,
    state: ctx.state,
    chat: ctx.chat,
    groupJid: 'flat@g.us',
    cookJid: null,
    log: () => {},
    pollRetryMs: 0,
    save: () => {
      throw new Error('ENOSPC');
    },
  });
  for (let m = 0; m < 10; m++) await dinner.tick(at(`17:${String(30 + m).padStart(2, '0')}`));
  assert.equal(ctx.chat.sent.filter((x) => x.kind === 'poll').length, 1);
});

test('#4 !skip means "I\'m out", not "dinner is off"; the others still get a dish', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    assert.match(await ctx.dinner.handleCommand('!skip', at('17:35'), A), /Arjun's out tonight/);
    await ctx.dinner.recordVote(p.id, I, [p.options[0]], at('17:40'));
    await ctx.dinner.recordVote(p.id, O, [p.options[0]], at('17:41'));
    const body = groupLines(ctx.chat).at(-1);
    assert.ok(body.includes(`*${p.options[0]}*`), 'decided early with a dish');
    assert.ok(possible('dateOne', { name: 'Arjun' }).some((l) => body.includes(l)));
  }));

test('#4 !skip before the poll goes out is applied when it does', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.handleCommand('!skip', at('12:00'), A);
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    assert.deepEqual(p.votes[A], [p.skipOption]);
    assert.match(await ctx.dinner.handleCommand('!unskip', at('17:31'), A), /Arjun's back in/);
    assert.equal(p.votes[A], undefined);
  }));

test('#7 Mac asleep past the deadline: result still posted late, cook not bothered', async () => {
  const ctx = setup();
  await ctx.dinner.tick(at('17:30'));
  const p = ctx.state.polls['2026-11-26'];
  await ctx.dinner.recordVote(p.id, A, [p.options[0]], at('17:40'));
  assert.equal(await ctx.dinner.tick(at('20:15')), 'decide'); // late, but the evening isn't over
  const body = groupLines(ctx.chat).at(-1);
  assert.match(body, /Sorry, I was offline/);
  assert.equal(cookLines(ctx.chat).length, 0);
});

test('#7 no poll and very late: nothing (no surprise 11 pm default)', async () => {
  const ctx = setup();
  assert.equal(await ctx.dinner.tick(at('23:00')), null);
  assert.equal(ctx.chat.sent.length, 0);
});

test('#8 a result that failed to send is retried once, not lost or doubled', async () => {
  const ctx = setup();
  await ctx.dinner.tick(at('17:30'));
  const real = ctx.chat.sendText;
  ctx.chat.sendText = async () => {
    throw new Error('network');
  };
  await ctx.dinner.tick(at('18:30'));
  assert.equal(groupLines(ctx.chat).length, 0);
  ctx.chat.sendText = real;
  await ctx.dinner.tick(at('18:31'));
  await ctx.dinner.tick(at('18:32'));
  assert.equal(groupLines(ctx.chat).length, 1);
  assert.equal(cookLines(ctx.chat).length, 1);
});

test('#12 starting 5 minutes before the deadline: no rushed poll, default at the deadline', async () => {
  const ctx = setup();
  assert.equal(await ctx.dinner.tick(at('18:25')), null);
  assert.equal(ctx.chat.sent.length, 0);
  assert.equal(await ctx.dinner.tick(at('18:30')), 'decide');
  isOneOf(parts(groupLines(ctx.chat)[0])[0], 'missedPoll', { dish: ctx.state.history[0].dish });
});

test('#13 a damaged state file is restored from the backup', async () => {
  const { path, dinner } = setup();
  await dinner.tick(at('17:30'));
  await dinner.tick(at('18:30')); // two saves -> .bak exists
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, '');
  const logs = [];
  const restored = loadState(path, (m) => logs.push(m));
  assert.ok(restored.polls['2026-11-26']);
  assert.ok(logs.some((l) => /restored/.test(l)));
});

test('#14 !skip after an all-skip night does not say "null"', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    for (const v of [A, I, O]) await ctx.dinner.recordVote('POLL1', v, [SKIP], at('17:40'));
    const reply = await ctx.dinner.handleCommand('!skip', at('17:45'), A);
    assert.ok(!reply.includes('null'));
  }));

test('!change: groceries missing -> next best dish, group + cook told, history updated', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, A, [p.options[0]], at('17:40'));
    await ctx.dinner.recordVote(p.id, I, [p.options[0]], at('17:40'));
    await ctx.dinner.recordVote(p.id, O, [p.options[1]], at('17:40'));
    const reply = await ctx.dinner.handleCommand('!change', at('17:50'), I);
    assert.ok(reply.includes(`*${p.options[1]}*`), 'runner-up by votes');
    assert.ok(!reply.includes("haven't told the cook"), 'cook was told');
    assert.equal(ctx.state.history[0].dish, p.options[1]);
    assert.match(cookLines(ctx.chat).at(-1).body, /plan change hai/);
    assert.ok(cookLines(ctx.chat).at(-1).body.includes(p.options[1]), 'new dish named');
    assert.match(cookLines(ctx.chat).at(-1).body, /3 logon ke liye/);
    const again = await ctx.dinner.handleCommand('!change', at('17:55'), I);
    assert.ok(!again.includes(`*${p.options[0]}*`) && !again.includes(`*${p.options[1]}*`), 'never goes back');
  }));

test('names learned from WhatsApp display names are used when config has none', async () => {
  config.members = { 919800000001: '', 919800000002: '', 919800000003: '' };
  try {
    const ctx = setup();
    ctx.dinner.learnName(A, 'Arjun Fernandes');
    ctx.dinner.learnName(I, 'Isha');
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, A, [p.options[0]], at('17:40'));
    await ctx.dinner.tick(at('18:30'));
    const [head, missing] = parts(groupLines(ctx.chat)[0]);
    assert.ok(head.includes('(Arjun)'));
    // Omar's name isn't known yet, so it's a count, not a blank
    isOneOf(missing, 'missing', { missing: '2 people', was: 'were', votewas: 'votes were' });
  } finally {
    delete config.members;
  }
});

test('#5 a voter seen by @lid is mapped to their phone number', async () => {
  const { voterIdOf } = await import('../src/whatsapp.js');
  const sock = async (l) => (l === '555@lid' ? '919800000001@s.whatsapp.net' : null); // the LID -> phone lookup
  assert.equal(await voterIdOf({ participant: '555@lid', remoteJid: 'g@g.us' }, sock), '919800000001@s.whatsapp.net');
  assert.equal(
    await voterIdOf({ participant: '555@lid', participantAlt: '919800000009@s.whatsapp.net' }, sock),
    '919800000009@s.whatsapp.net',
  );
  assert.equal(await voterIdOf({ participant: '777@lid' }, sock), '777@lid');
});

test('failed poll send: real backoff, no second poll within 3 minutes', async () => {
  const ctx = setup();
  const dinner = createDinner({
    config,
    state: ctx.state,
    chat: ctx.chat,
    save: () => {},
    groupJid: 'flat@g.us',
    cookJid: null,
    log: () => {},
  });
  const real = ctx.chat.sendPoll;
  ctx.chat.sendPoll = async () => {
    throw new Error('timeout');
  };
  await dinner.tick(at('17:30'));
  ctx.chat.sendPoll = real;
  assert.equal(await dinner.tick(at('17:31')), 'post');
  assert.equal(ctx.chat.sent.filter((x) => x.kind === 'poll').length, 0, 'waits before retrying');
});

// --- Second review findings ---

test('R1 a guest skipping, or one person skipping twice, never calls off dinner', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, A, [SKIP], at('17:40'));
    await ctx.dinner.recordVote(p.id, '919999999999@s.whatsapp.net', [SKIP], at('17:40'));
    await ctx.dinner.recordVote(p.id, I, [SKIP], at('17:41'));
    await ctx.dinner.tick(at('18:30'));
    assert.notEqual(ctx.state.history[0].reason, 'all-skipped');
    assert.ok(ctx.state.history[0].dish);
  }));

test('R2 votes that arrive after the deadline are a late result, not "everyone voted"', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    for (const v of [A, I, O]) await ctx.dinner.recordVote(p.id, v, [p.options[0]], at('20:10'));
    const body = groupLines(ctx.chat).at(-1);
    assert.ok(!possible('everyoneVoted', { dish: p.options[0], who: ' (Arjun, Isha & Omar)' }).includes(parts(body)[0]));
    assert.match(body, /Sorry, I was offline/);
    assert.equal(cookLines(ctx.chat).length, 0);
  }));

test('R3 a poll left open past midnight is recorded quietly, not announced next morning', async () => {
  const ctx = setup();
  await ctx.dinner.tick(at('17:30', '2026-11-26'));
  await ctx.dinner.tick(at('08:00', '2026-11-27'));
  assert.equal(ctx.state.history.length, 1);
  assert.equal(ctx.state.history[0].date, '2026-11-26');
  assert.equal(groupLines(ctx.chat).length, 0);
  assert.equal(cookLines(ctx.chat).length, 0);
});

test('R4 everyone !skips before the poll: no poll, one "nobody\'s eating" message', () =>
  withMembers(async () => {
    const ctx = setup();
    for (const v of [A, I, O]) await ctx.dinner.handleCommand('!skip', at('12:00'), v);
    await ctx.dinner.tick(at('17:30'));
    assert.equal(ctx.chat.sent.filter((m) => m.kind === 'poll').length, 0);
    isOneOf(parts(groupLines(ctx.chat)[0])[0], 'allSkipped');
    assert.equal(ctx.state.history[0].reason, 'all-skipped');
  }));

test('R4 pre-skips also count when the bot missed the poll', () =>
  withMembers(async () => {
    const ctx = setup();
    for (const v of [A, I, O]) await ctx.dinner.handleCommand('!skip', at('12:00'), v);
    await ctx.dinner.tick(at('18:35'));
    assert.equal(ctx.state.history[0].reason, 'all-skipped');
  }));

test('R5 replies never claim the cook was told when they were not', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    await ctx.dinner.tick(at('20:10')); // late: cook not messaged
    assert.match(await ctx.dinner.handleCommand('!skip', at('20:15'), A), /Please tell the cook directly/);
    const reply = await ctx.dinner.handleCommand('!change', at('20:16'), A);
    assert.match(reply, /haven't told the cook/);
  }));

test("R6 !unskip undoes the sender's own skip before a flat-wide !nodinner", () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.handleCommand('!skip', at('12:00'), A);
    await ctx.dinner.handleCommand('!nodinner', at('12:05'), I);
    assert.match(await ctx.dinner.handleCommand('!unskip', at('12:10'), A), /Arjun's back in/);
    assert.equal(ctx.state.skipped['2026-11-26'], true, 'flat-wide off is untouched');
  }));

test('R6 un-cancelling after the poll window: plain default, no false "I was offline"', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.handleCommand('!nodinner', at('12:00'), I);
    await ctx.dinner.tick(at('17:30'));
    await ctx.dinner.tick(at('18:45'));
    await ctx.dinner.handleCommand('!unskip', at('18:50'), I);
    const body = groupLines(ctx.chat).at(-1);
    assert.match(body, /Dinner's back on. Too late for a poll/);
    assert.doesNotMatch(body, /offline|missed today's poll/i);
  }));

test('R7 no "hasn\'t voted in N days" for days without a poll or with gaps', () =>
  withMembers(async () => {
    const ctx = setup();
    await evening(ctx, '2026-12-01', [
      [A, first],
      [O, first],
    ]);
    await evening(ctx, '2026-12-05', [
      [A, first],
      [O, first],
    ]); // gap
    const { body } = await evening(ctx, '2026-12-09', [
      [A, first],
      [O, first],
    ]); // gap
    assert.ok(!possible('missingStreak', { name: 'Isha', n: 3 }).some((l) => body.includes(l)));
  }));

test('R7 days the bot missed are not "default dinners in a row"', async () => {
  const ctx = setup();
  for (const d of ['2026-12-01', '2026-12-02', '2026-12-03']) await ctx.dinner.tick(at('18:35', d));
  const body = groupLines(ctx.chat).at(-1);
  assert.ok(!possible('defaultStreak', { n: 3 }).some((l) => body.includes(l)));
});

test('R10 an unmatched @lid voter is not reported as a non-voter', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, '555@lid', [p.options[0]], at('17:40')); // Arjun, unmapped
    await ctx.dinner.recordVote(p.id, I, [p.options[0]], at('17:40'));
    await ctx.dinner.tick(at('18:30'));
    const missing = parts(groupLines(ctx.chat)[0])[1];
    isOneOf(missing, 'missing', { missing: '1 person', was: 'was', votewas: 'vote was' });
  }));

test('R11 !change: too soon, varied wording, and a limit', () =>
  withMembers(async () => {
    const ctx = setup();
    assert.match(await ctx.dinner.handleCommand('!change', at('17:00'), A), /Nothing to change yet/);
    await ctx.dinner.tick(at('17:30'));
    await ctx.dinner.tick(at('18:30'));
    const r1 = await ctx.dinner.handleCommand('!change', at('18:35'), A);
    const r2 = await ctx.dinner.handleCommand('!change', at('18:36'), A);
    assert.doesNotMatch(r1, /running out|this time/);
    assert.match(r2, /Plan C|running out/);
    await ctx.dinner.handleCommand('!change', at('18:37'), A);
    assert.match(await ctx.dinner.handleCommand('!change', at('18:38'), A), /3 changes already/);
  }));

test('R12 a guest cannot run commands', () =>
  withMembers(async () => {
    const ctx = setup();
    assert.equal(await ctx.dinner.handleCommand('!nodinner', at('12:00'), '919999999999@s.whatsapp.net'), null);
    assert.equal(ctx.state.skipped['2026-11-26'], undefined);
  }));

// --- Cook message: Hinglish, headcount, address ---

const cookAt = async (votes) =>
  withMembers(async () => {
    config.cookAddress = 'Flat 101, Example Towers';
    try {
      const ctx = setup();
      await ctx.dinner.tick(at('17:30'));
      const p = ctx.state.polls['2026-11-26'];
      for (const [who, choose] of votes) await ctx.dinner.recordVote(p.id, who, [choose(p)], at('17:40'));
      await ctx.dinner.tick(at('18:30'));
      votes.result = { body: cookLines(ctx.chat)[0].body, dish: ctx.state.history[0].dish };
    } finally {
      delete config.cookAddress;
    }
  });

test('cook: Hinglish, dish without emoji, everyone eating, address', async () => {
  const v = [
    [A, first],
    [I, first],
    [O, second],
  ];
  await cookAt(v);
  assert.match(v.result.body, /bhaiya/i);
  assert.match(v.result.body, /3 logon ke liye/);
  assert.match(v.result.body, /📍 Flat 101, Example Towers$/);
  assert.ok(v.result.body.includes(`*${v.result.dish}*`), 'test dishes have no emoji, name as-is');
});

test('cook: skippers are not counted, non-voters are', async () => {
  const v = [
    [A, skip],
    [I, first],
  ]; // Omar didn't vote: still eats the result
  await cookAt(v);
  assert.match(v.result.body, /2 logon ke liye/);
});

test('cook: one person eating reads naturally', async () => {
  const v = [
    [A, skip],
    [I, skip],
    [O, first],
  ];
  await cookAt(v);
  assert.match(v.result.body, /sirf 1 bande ke liye/);
});

test('cook: emoji in front of the dish name is dropped', async () => {
  const { cookText } = await import('../src/messages.js');
  assert.match(cookText('🍗 Chicken Biryani', 2, '', '2026-11-26'), /\*Chicken Biryani\*/);
  assert.match(cookText('🌶️ Schezwan Noodles', 2, '', '2026-11-26'), /\*Schezwan Noodles\*/);
});

// --- Unreadable votes (WhatsApp couldn't decrypt a member's message) ---

test("an unreadable vote is not 'didn't vote': it gets its own honest line", () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    await ctx.dinner.recordVote(p.id, O, [p.options[1]], at('17:40'));
    assert.equal(ctx.dinner.markUnreadable(A, at('17:41')), 'Arjun', 'warn the first time');
    assert.equal(ctx.dinner.markUnreadable(A, at('17:42')), null, 'only once');
    await ctx.dinner.tick(at('18:30'));
    const lines = parts(groupLines(ctx.chat)[0]);
    isOneOf(lines[1], 'missing', { missing: 'Isha', was: 'was', votewas: 'vote was' });
    assert.match(lines[2], /^⚠️ Couldn't read a message from Arjun/);
    isOneOf(lines[3], 'grocery');
  }));

test('if the unreadable vote gets through later, no warning line', () =>
  withMembers(async () => {
    const ctx = setup();
    await ctx.dinner.tick(at('17:30'));
    const p = ctx.state.polls['2026-11-26'];
    ctx.dinner.markUnreadable(A, at('17:41'));
    await ctx.dinner.recordVote(p.id, A, [p.options[0]], at('17:42'));
    await ctx.dinner.tick(at('18:30'));
    assert.doesNotMatch(groupLines(ctx.chat)[0], /Couldn't read/);
  }));

test('unreadable messages outside an open poll are ignored', () =>
  withMembers(async () => {
    const ctx = setup();
    assert.equal(ctx.dinner.markUnreadable(A, at('12:00')), null);
  }));

test("tonight's bug: a vote that failed to decrypt and is re-sent under the same id is NOT dropped", async () => {
  const { classifyIncoming } = await import('../src/whatsapp.js');
  const { proto } = await import('baileys');
  const seen = new Set();
  const key = { id: 'AC84F3', remoteJid: 'g@g.us', participant: '1@lid' };
  const failed = { key, messageStubType: proto.WebMessageInfo.StubType.CIPHERTEXT };
  const resent = { key, message: { pollUpdateMessage: { vote: {} } } };
  assert.equal(classifyIncoming(failed, seen), 'unreadable');
  assert.equal(classifyIncoming(resent, seen), 'new', 'the good copy must be handled');
  assert.equal(classifyIncoming(resent, seen), 'duplicate', 'a real duplicate is still skipped');
});
