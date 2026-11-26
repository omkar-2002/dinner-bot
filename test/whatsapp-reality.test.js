// Regression tests that model how WhatsApp really delivers things: failed decrypts that
// are re-sent under the same id, duplicates, out-of-order and offline delivery, LID-only
// ids, guests, the bot's own account. Every vote is really encrypted and goes through
// the real inbox -> handlers -> dinner wiring (see helpers/flat.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlat, baseConfig, opt, notFallback, fallback, PEOPLE, GROUP } from './helpers/flat.js';

const D = '2026-12-01';

async function openPoll(flat = makeFlat(), date = D) {
  await flat.tick(date, '18:00');
  assert.equal(flat.polls().length, 1, 'poll posted');
  return flat;
}
const result = (flat) => flat.groupTexts().at(-1);

// --- the first-night bug, end to end ---

test('W1 a vote that fails to decrypt and is re-sent under the same id is counted', async () => {
  const flat = await openPoll();
  flat.setNow(D, '18:05');
  const dish = notFallback(0)(flat.poll());
  const vote = flat.wa.vote('Arjun', dish);
  await flat.deliver(flat.wa.stub(vote)); // WhatsApp: "couldn't decrypt", retry requested
  await flat.deliver(vote); // the re-send, same id
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [dish]);
  await flat.tick(D, '18:45');
  assert.match(result(flat), /\(Arjun\)/);
  assert.doesNotMatch(result(flat), /Couldn't read/);
});

test('W2 the same vote delivered twice (live, then again after a reconnect) counts once', async () => {
  const flat = await openPoll();
  const vote = flat.wa.vote('Arjun', opt(0)(flat.poll()));
  await flat.deliver(vote);
  await flat.deliver(vote, 'append');
  assert.equal(Object.keys(flat.poll().votes).length, 1);
});

test('W3 out of order: an older vote that arrives late must not overwrite the newer one', async () => {
  const flat = await openPoll();
  const [a, b] = flat.poll().options;
  const first = flat.wa.vote('Arjun', a, { at: new Date(flat.now().getTime() + 60_000) });
  const changed = flat.wa.vote('Arjun', b, { at: new Date(flat.now().getTime() + 120_000) });
  await flat.deliver(flat.wa.stub(first)); // first tap: decrypt fails
  await flat.deliver(changed); // he changes his mind: this one is readable
  await flat.deliver(first); // now the re-send of the FIRST tap arrives
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [b], 'the latest tap wins, whatever order they arrive in');
});

test('W4 out of order: a late re-send of a vote must not undo a later retraction', async () => {
  const flat = await openPoll();
  const first = flat.wa.vote('Arjun', opt(0)(flat.poll()), { at: new Date(flat.now().getTime() + 60_000) });
  const removed = flat.wa.vote('Arjun', null, { at: new Date(flat.now().getTime() + 120_000) });
  await flat.deliver(flat.wa.stub(first));
  await flat.deliver(removed);
  await flat.deliver(first);
  assert.equal(flat.poll().votes[PEOPLE.Arjun.pn], undefined);
});

test('W5 a vote taken back through WhatsApp is no longer counted, and the poll stays open', async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0));
  await flat.votes('Isha', opt(0));
  await flat.votes('Arjun', null);
  await flat.votes('Omar', opt(1));
  assert.equal(flat.entry(), undefined, 'two of three have answered: not decided yet');
  await flat.tick(D, '18:45');
  assert.match(result(flat), /Arjun/); // named as not having voted
  assert.equal(flat.entry().reason, 'tie');
});

// --- offline delivery ---

test('W6 a !skip sent while the bot was offline is honoured when it comes through', async () => {
  const flat = await openPoll();
  // Arjun typed !skip at 18:10; the bot was disconnected and gets it at 18:20 as backlog.
  const msg = flat.wa.text('Arjun', '!skip', { at: new Date(flat.now().getTime() + 10 * 60_000) });
  flat.setNow(D, '18:20');
  await flat.deliver(msg, 'append');
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [flat.poll().skipOption]);
  await flat.tick(D, '18:45');
  assert.match(flat.cookTexts().at(-1), /2 logon ke liye/);
});

test("W7 yesterday's command arriving in the backlog does nothing and says nothing", async () => {
  const flat = makeFlat();
  flat.setNow('2026-11-30', '23:00');
  const old = flat.wa.text('Arjun', '!nodinner');
  flat.setNow(D, '09:00');
  await flat.deliver(old, 'append');
  assert.deepEqual(flat.sent, []);
  assert.equal(flat.state.skipped['2026-11-30'], undefined);
  assert.equal(await flat.tick(D, '18:00'), 'post');
});

test('W8 votes cast while the bot was offline count when the backlog arrives before the deadline', async () => {
  const flat = await openPoll();
  const dish = notFallback(0)(flat.poll());
  const votes = ['Arjun', 'Isha'].map((w) => flat.wa.vote(w, dish, { at: new Date(flat.now().getTime() + 300_000) }));
  flat.setNow(D, '18:30');
  await flat.deliver(votes, 'append');
  await flat.tick(D, '18:45');
  assert.equal(flat.entry().dish, dish);
});

test('W9 a vote that only arrives after the result changes nothing and causes no second message', async () => {
  const flat = await openPoll();
  const late = flat.wa.vote('Arjun', notFallback(0)(flat.poll()));
  await flat.tick(D, '18:45');
  const before = flat.sent.length;
  await flat.deliver(late, 'append');
  assert.equal(flat.sent.length, before);
  assert.equal(flat.entry().reason, 'no-votes');
});

// --- who is who ---

test('W10 a voter seen only by LID, whose phone number the bot knows, is that member', async () => {
  const flat = await openPoll();
  flat.lidMap.set(PEOPLE.Arjun.lid, PEOPLE.Arjun.pn);
  await flat.votes('Arjun', opt(0), { ids: 'lid' });
  assert.deepEqual(Object.keys(flat.poll().votes), [PEOPLE.Arjun.pn]);
});

test('W11 a voter seen only by an unknown LID still counts, and nobody is named as missing', async () => {
  const flat = await openPoll();
  const dish = opt(0)(flat.poll());
  await flat.votes('Arjun', dish, { ids: 'lid' });
  await flat.votes('Isha', dish);
  await flat.tick(D, '18:45');
  assert.equal(flat.entry().dish, dish);
  // The bot can't tell which member the LID is, so it must not name anyone as the non-voter.
  const missingLine = result(flat).split('\n')[1];
  assert.match(missingLine, /1 person/);
  assert.doesNotMatch(missingLine, /Arjun|Isha|Omar/);
});

test('W12 one person seen first by LID, then by phone number, is one voter, not two', async () => {
  const flat = await openPoll();
  const [a, b] = flat.poll().options;
  await flat.votes('Arjun', a, { ids: 'lid' }); // unknown LID: recorded under the LID
  flat.setNow(D, '18:10');
  await flat.votes('Arjun', b); // same person, now with both ids
  flat.setNow(D, '18:12');
  await flat.votes('Omar', b);
  assert.equal(flat.entry(), undefined, 'Isha has not answered: the poll must stay open');
  await flat.tick(D, '18:45');
  assert.deepEqual(flat.entry().counts, { ...Object.fromEntries(flat.poll().options.map((o) => [o, 0])), [b]: 2 });
  assert.match(result(flat), /Isha/);
});

test("W13 a tap from the bot's own account is not a vote", async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0), { fromMe: true });
  assert.deepEqual(flat.poll().votes, {});
});

test("W14 a command typed from the bot's own account is ignored", async () => {
  const flat = await openPoll();
  await flat.says('Arjun', '!nodinner', { fromMe: true });
  assert.equal(flat.state.skipped[D], undefined);
});

test('W15 a guest: cannot close the poll, cannot skip or cancel, is never named as missing', async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0));
  await flat.votes('Isha', opt(0));
  await flat.votes('Guest', opt(1), { ids: 'pn' });
  assert.equal(flat.entry(), undefined, 'a guest is not the third roommate');
  await flat.says('Guest', '!nodinner', { ids: 'pn' });
  await flat.says('Guest', '!skip', { ids: 'pn' });
  assert.equal(flat.state.skipped[D], undefined);
  await flat.tick(D, '18:45');
  assert.match(result(flat), /Omar/);
  assert.doesNotMatch(result(flat), /Guest/);
  assert.match(flat.cookTexts().at(-1), /3 logon ke liye/);
});

test('W16 a vote on some other poll in the group is ignored', async () => {
  const flat = await openPoll();
  await flat.deliver(flat.wa.vote('Arjun', 'Pizza', { pollId: '3EB0SOMEONEELSE' }));
  assert.deepEqual(flat.poll().votes, {});
});

test('W17 messages in other chats are ignored', async () => {
  const flat = await openPoll();
  const dm = flat.wa.text('Arjun', '!nodinner');
  dm.key.remoteJid = PEOPLE.Arjun.pn;
  await flat.deliver(dm);
  assert.equal(flat.state.skipped[D], undefined);
  assert.equal(GROUP.endsWith('@g.us'), true);
});

test('W18 a timestamp in protobuf Long form does not break a command', async () => {
  const flat = await openPoll();
  const msg = flat.wa.text('Arjun', '!skip');
  const t = msg.messageTimestamp;
  msg.messageTimestamp = { low: t, high: 0, unsigned: true, toNumber: () => t };
  await flat.deliver(msg);
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [flat.poll().skipOption]);
});

// --- unreadable messages: never a false claim, never unfair blame ---

test('W19 an unreadable message that never comes through: no blame, an honest line instead', async () => {
  const flat = await openPoll();
  await flat.deliver(flat.wa.stub(flat.wa.vote('Arjun', opt(0)(flat.poll()))));
  await flat.votes('Omar', opt(1));
  await flat.tick(D, '18:45');
  const body = result(flat);
  assert.match(body, /Couldn't read .*Arjun/);
  const blame = body.split('\n').find((l) => /Isha/.test(l));
  assert.ok(blame && !/Arjun/.test(blame), 'only Isha is a non-voter');
});

test('W20 an unreadable chat message that later comes through as plain chat leaves no "unread vote" claim', async () => {
  const flat = await openPoll();
  const chatter = flat.wa.text('Arjun', 'lol who finished the milk');
  await flat.deliver(flat.wa.stub(chatter));
  await flat.deliver(chatter); // re-sent, readable: it was never a vote
  await flat.votes('Omar', opt(1));
  await flat.tick(D, '18:45');
  assert.doesNotMatch(result(flat), /Couldn't read/);
  assert.match(result(flat), /Arjun/, "Arjun really didn't vote");
});

test('W21 the unreadable line never says it was a vote: the bot cannot know that', async () => {
  const flat = await openPoll();
  await flat.deliver(flat.wa.stub(flat.wa.text('Arjun', 'hi')));
  await flat.votes('Omar', opt(1));
  await flat.tick(D, '18:45');
  assert.doesNotMatch(result(flat), /Arjun's vote/);
  assert.match(result(flat), /a message from Arjun/);
});

test('W22 nobody voted but one message was unreadable: the "you all ignored me" lines are not used', async () => {
  for (let i = 0; i < 12; i++) {
    const date = `2026-12-${String(i + 1).padStart(2, '0')}`;
    const flat = await openPoll(makeFlat(), date);
    await flat.deliver(flat.wa.stub(flat.wa.vote('Arjun', opt(0)(flat.poll()))));
    await flat.tick(date, '18:45');
    const body = result(flat);
    assert.doesNotMatch(body.split('\n')[0], /Nobody|Zero votes|all three|ignored|Empty ballot|No votes means/i, body);
    assert.match(body, /Isha & Omar/, 'the two who really did not vote are named');
    assert.match(body, new RegExp(fallback(flat.poll()).replace(/[+]/g, '\\+')));
  }
});

// --- restarts ---

test('W23 restart mid-poll: votes cast after the restart still decrypt and count', async () => {
  const { loadState, saveState } = await import('../src/state.js');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const path = join(mkdtempSync(join(tmpdir(), 'dinner-')), 'state.json');
  const state1 = loadState(path, () => {});
  const before = makeFlat({ state: state1, save: () => saveState(path, state1) });
  await before.tick(D, '18:00');
  await before.votes('Arjun', notFallback(0));
  const pollMsg = before.polls()[0];

  const state2 = loadState(path, () => {}); // the process restarts
  const after = makeFlat({ state: state2, save: () => saveState(path, state2) });
  assert.equal(await after.tick(D, '18:10'), null, 'no second poll');
  after.setNow(D, '18:11');
  await after.votes('Omar', notFallback(0), { pollId: pollMsg.id });
  await after.tick(D, '18:45');
  assert.equal(after.entry().counts[notFallback(0)(after.poll())], 2);
  assert.equal(after.polls().length, 0);
});

// --- the real wiring, not just the test harness ---

test('W24 every handler the tests rely on is also connected in the real bot (bot.js and whatsapp.js)', async () => {
  const { readFileSync } = await import('node:fs');
  const { createHandlers } = await import('../src/handlers.js');
  const names = Object.keys(createHandlers({ dinner: {}, config: {}, sendText() {}, getGroupJid() {} }));
  assert.deepEqual(names.sort(), ['onReadable', 'onText', 'onUnreadable', 'onVote']);
  const bot = readFileSync('src/bot.js', 'utf8');
  const wa = readFileSync('src/whatsapp.js', 'utf8');
  const inboxCall = wa.slice(wa.indexOf('createInbox({'), wa.indexOf('});', wa.indexOf('createInbox({')));
  for (const name of names) {
    assert.match(bot, new RegExp(`${name}[:(]`), `bot.js does not pass ${name} to the WhatsApp connection`);
    assert.match(inboxCall, new RegExp(`\\b${name}\\b`), `whatsapp.js does not pass ${name} to the inbox`);
  }
  // And the scheduler really asks the gate, on every tick.
  assert.match(wa, /isReady: \(\) => gate\.ready\(Date\.now\(\)\)/);
  assert.match(wa, /receivedPendingNotifications\) gate\.onBacklogDone/);
  assert.match(bot, /const ready = chat\.isReady\(\);/);
  // And polls go out under an id the bot chose, so a send that throws is still traceable.
  assert.match(wa, /newPollId: \(\) => generateMessageIDV2\(/);
  assert.match(wa, /id \? \{ messageId: id \} : \{\}/);
});

test("W25 a voter's phone clock running fast does not make their later !skip look old", async () => {
  const flat = await openPoll();
  // Arjun's phone is 10 minutes fast: his tap is stamped 18:15 by the phone at a real 18:05.
  flat.setNow(D, '18:05');
  await flat.deliver(flat.wa.vote('Arjun', opt(0)(flat.poll()), { at: new Date(flat.now().getTime() + 10 * 60_000) }));
  flat.setNow(D, '18:07');
  await flat.says('Arjun', '!skip'); // stamped 18:07 by WhatsApp's server
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [flat.poll().skipOption]);
});

// --- a poll send that "fails" but reaches the group anyway ---

test('W26 a poll send that timed out but was delivered: a vote on it counts and no second poll is posted', async () => {
  const flat = makeFlat();
  flat.failSend.pollButDelivered = 1;
  await flat.tick(D, '18:00');
  assert.equal(flat.polls().length, 1, 'the group has a poll');
  assert.equal(flat.poll(), undefined, 'the bot thinks the send failed');
  const orphan = flat.polls()[0];
  flat.setNow(D, '18:01');
  await flat.deliver(flat.wa.vote('Arjun', orphan.options[1], { pollId: orphan.id }));
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [orphan.options[1]], 'the vote counted');
  await flat.tick(D, '18:03');
  assert.equal(flat.polls().length, 1, 'no duplicate poll');
  await flat.tick(D, '18:45');
  assert.match(result(flat), new RegExp(orphan.options[1].replace(/[+]/g, '\\+')));
  assert.doesNotMatch(result(flat), /went out twice/);
});

test('W27 two polls in the group after a timed-out send: same dishes, votes on either count, and the result says so', async () => {
  const flat = makeFlat();
  flat.failSend.pollButDelivered = 1;
  await flat.tick(D, '18:00');
  await flat.tick(D, '18:03'); // nobody voted yet, so the bot posts again
  const [first, second] = flat.polls();
  assert.ok(second, 'second poll posted');
  assert.notEqual(first.id, second.id);
  assert.deepEqual(second.options, first.options, 'both polls offer the same dishes');
  flat.setNow(D, '18:05');
  await flat.deliver(flat.wa.vote('Arjun', first.options[1], { pollId: first.id })); // on the "failed" one
  await flat.votes('Omar', first.options[1]); // on the second one
  flat.setNow(D, '18:06');
  await flat.deliver(flat.wa.vote('Isha', first.options[0], { pollId: first.id }));
  const body = result(flat);
  assert.match(body, new RegExp(first.options[1].replace(/[+]/g, '\\+')), 'two votes beat one, across both polls');
  assert.match(body, /Arjun & Omar/);
  assert.match(body, /went out twice/);
});

test('W27b the second poll offers the same dishes even if something changed in between (here: a !want)', async () => {
  const config = baseConfig();
  config.recommend.strategy = 'smart';
  const flat = makeFlat({ config });
  flat.failSend.pollButDelivered = 1;
  await flat.tick(D, '18:00');
  const first = flat.polls()[0];
  const wanted = config.dishes.find((d) => !first.options.includes(d.name));
  flat.setNow(D, '18:01');
  await flat.says('Arjun', `!want ${wanted.name.replace(/^\S+\s/, '')}`); // the name without its emoji
  assert.equal(Object.values(flat.state.wants)[0]?.dish, wanted.name, 'the request was taken');
  await flat.tick(D, '18:03');
  const second = flat.polls()[1];
  assert.ok(second, 'second poll posted');
  assert.deepEqual(second.options, first.options, 'a vote on either poll must mean the same dish');
});

test('W28 a poll send that really failed: one poll after the retry, and no "went out twice" line', async () => {
  const flat = makeFlat();
  flat.failSend.poll = 1;
  await flat.tick(D, '18:00');
  assert.equal(flat.polls().length, 0);
  await flat.tick(D, '18:03');
  assert.equal(flat.polls().length, 1);
  await flat.votes('Arjun', opt(0));
  await flat.tick(D, '18:45');
  assert.doesNotMatch(result(flat), /went out twice/);
  assert.deepEqual(flat.state.attempts, {}, 'nothing left over');
});

test('W29 a vote on a "failed" poll from an earlier day is ignored, not turned into a poll for that day', async () => {
  const flat = makeFlat();
  flat.failSend.pollButDelivered = 1;
  await flat.tick(D, '18:00');
  const orphan = flat.polls()[0];
  flat.failSend.poll = 99; // the bot stays unable to send all evening
  await flat.tick(D, '18:45');
  flat.failSend.poll = 0;
  await flat.tick(D, '18:46');
  const decided = flat.entry(D);
  assert.ok(decided, 'the day was closed');
  flat.setNow(D, '21:00');
  await flat.deliver(flat.wa.vote('Arjun', orphan.options[1], { pollId: orphan.id }));
  assert.equal(flat.poll(), undefined);
  assert.deepEqual(flat.entry(D), decided);
});

// --- a change of vote that never becomes readable ---

test('W30 voted, then a later message was unreadable: the earlier vote counts and the result says so', async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:10');
  await flat.deliver(flat.wa.stub(flat.wa.vote('Arjun', opt(1)(flat.poll())))); // the change never gets through
  await flat.votes('Omar', opt(0));
  await flat.tick(D, '18:45');
  const body = result(flat);
  assert.match(body, /later message from Arjun/);
  assert.match(body, /counted the earlier one/);
  assert.doesNotMatch(body, /Couldn't read a message from/, 'not the "I may have missed a vote" line: a vote was counted');
});

test('W31 voted, change unreadable, then the change is re-sent readable: the change counts and there is no warning', async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0));
  flat.setNow(D, '18:10');
  const change = flat.wa.vote('Arjun', opt(1)(flat.poll()));
  await flat.deliver(flat.wa.stub(change));
  await flat.deliver(change);
  assert.deepEqual(flat.poll().votes[PEOPLE.Arjun.pn], [flat.poll().options[1]]);
  await flat.tick(D, '18:45');
  assert.doesNotMatch(result(flat), /Couldn't read/);
});
