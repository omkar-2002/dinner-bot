// The nudge before the deadline: who gets tagged, when, and what it says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeFlat, baseConfig, opt, skip, addDays, PEOPLE, GROUP } from './helpers/flat.js';
import { tagsForGroup } from '../src/mentions.js';
import { reminder } from '../src/messages.js';
import { POOLS } from '../src/lines.js';
import { validateConfig } from '../src/config.js';

const D = '2026-12-01';
const num = (who) => PEOPLE[who].pn.split('@')[0];
const reminders = (flat) => flat.sent.filter((m) => m.to === GROUP && m.kind === 'text' && m.mentions.length);

async function openPoll(flat = makeFlat()) {
  await flat.tick(D, '18:00');
  return flat;
}

test('R1 five minutes before the deadline, the one person who has not voted is tagged, once', async () => {
  const flat = await openPoll();
  await flat.votes('Isha', opt(0));
  await flat.votes('Omar', opt(1));
  await flat.tick(D, '18:39');
  assert.equal(reminders(flat).length, 0, 'not before 18:40');
  await flat.tick(D, '18:40');
  const [r] = reminders(flat);
  assert.ok(r, 'reminder sent at 18:40');
  assert.deepEqual(r.mentions, [PEOPLE.Arjun.pn], 'only the non-voter is tagged');
  assert.ok(r.body.includes(`@${num('Arjun')}`), 'the tag is written in the text, or WhatsApp shows no name');
  assert.ok(!r.body.includes(num('Isha')) && !r.body.includes(num('Omar')));
  assert.match(r.body, /5 minutes/);
  await flat.tick(D, '18:41');
  await flat.tick(D, '18:43');
  assert.equal(reminders(flat).length, 1, 'never a second nudge');
});

test('R2 two people have not voted: both are tagged in one message', async () => {
  const flat = await openPoll();
  await flat.votes('Omar', opt(0));
  await flat.tick(D, '18:40');
  const [r] = reminders(flat);
  assert.deepEqual(r.mentions.sort(), [PEOPLE.Arjun.pn, PEOPLE.Isha.pn].sort());
  assert.ok(r.body.includes(`@${num('Arjun')}`) && r.body.includes(`@${num('Isha')}`));
  assert.equal(reminders(flat).length, 1);
});

test('R3 someone who said Skip, or typed !skip, has answered and is not nudged', async () => {
  const flat = await openPoll();
  await flat.votes('Isha', skip);
  await flat.says('Omar', '!skip');
  await flat.tick(D, '18:40');
  assert.deepEqual(reminders(flat)[0].mentions, [PEOPLE.Arjun.pn]);
});

test('R4 the vote after the nudge counts, closes the poll early, and the result follows as usual', async () => {
  const flat = await openPoll();
  await flat.votes('Isha', opt(0));
  await flat.votes('Omar', opt(0));
  await flat.tick(D, '18:40');
  flat.setNow(D, '18:42');
  await flat.votes('Arjun', opt(0));
  const body = flat.groupTexts().at(-1);
  for (const who of ['Arjun', 'Isha', 'Omar']) assert.match(body, new RegExp(who));
  assert.equal(flat.entry(D).reason, 'vote');
  await flat.tick(D, '18:45');
  assert.equal(flat.groupTexts().length, 2, 'one nudge and one result, nothing else');
});

test('R5 someone whose message arrived but was unreadable is not told they have not voted', async () => {
  const flat = await openPoll();
  await flat.deliver(flat.wa.stub(flat.wa.vote('Arjun', opt(0)(flat.poll()))));
  await flat.votes('Omar', opt(0));
  await flat.tick(D, '18:40');
  assert.deepEqual(reminders(flat)[0].mentions, [PEOPLE.Isha.pn]);
});

test('R6 a vote from an id the bot cannot match to a member: nobody is tagged, rather than the wrong person', async () => {
  const flat = await openPoll();
  await flat.votes('Arjun', opt(0), { ids: 'lid' }); // counted, but the bot can't tell it is Arjun
  await flat.tick(D, '18:40');
  assert.equal(reminders(flat).length, 0);
});

test('R7 the bot wakes at 18:42: the nudge says 3 minutes; at 18:44 it is too late to be useful', async () => {
  const a = await openPoll();
  await a.tick(D, '18:42');
  assert.match(reminders(a)[0].body, /3 minutes/);
  assert.doesNotMatch(reminders(a)[0].body, /5 minutes/);
  const b = await openPoll();
  await b.tick(D, '18:44');
  assert.equal(reminders(b).length, 0);
});

test('R8 no nudge when the poll itself went out late, when dinner is off, or once the result is out', async () => {
  const late = makeFlat();
  await late.tick(D, '18:20'); // poll posted 20 minutes late: people have barely seen it
  assert.equal(late.polls().length, 1);
  await late.tick(D, '18:40');
  assert.equal(reminders(late).length, 0);

  const off = await openPoll();
  await off.says('Omar', '!nodinner');
  await off.tick(D, '18:40');
  assert.equal(reminders(off).length, 0);

  const done = await openPoll();
  for (const who of ['Arjun', 'Isha', 'Omar']) await done.votes(who, opt(0));
  await done.tick(D, '18:40');
  assert.equal(reminders(done).length, 0);
});

test('R9 remindMinutesBefore: 0 switches it off, 10 moves it to 18:35; the config check accepts both and rejects nonsense', async () => {
  const offConfig = baseConfig();
  offConfig.schedule.remindMinutesBefore = 0;
  const off = await openPoll(makeFlat({ config: offConfig }));
  await off.tick(D, '18:40');
  assert.equal(reminders(off).length, 0);

  const tenConfig = baseConfig();
  tenConfig.schedule.remindMinutesBefore = 10;
  const ten = await openPoll(makeFlat({ config: tenConfig }));
  await ten.tick(D, '18:34');
  assert.equal(reminders(ten).length, 0);
  await ten.tick(D, '18:35');
  assert.match(reminders(ten)[0].body, /10 minutes/);

  for (const c of [offConfig, tenConfig]) assert.doesNotMatch(validateConfig(c).errors.join('\n'), /remindMinutesBefore/);
  const bad = baseConfig();
  bad.schedule.remindMinutesBefore = 'soon';
  assert.match(validateConfig(bad).errors.join('\n'), /remindMinutesBefore/);
});

test('R10 a nudge that fails to send is not retried, and the result still goes out', async () => {
  const flat = await openPoll();
  await flat.votes('Omar', opt(0));
  flat.failSend.text = 1;
  await flat.tick(D, '18:40');
  await flat.tick(D, '18:41');
  assert.equal(reminders(flat).length, 0);
  await flat.tick(D, '18:45');
  assert.equal(flat.groupTexts().length, 1);
  assert.ok(flat.entry(D).dish);
});

test('R11 a restart between the nudge and the deadline does not send it again', async () => {
  const flat = await openPoll();
  await flat.tick(D, '18:40');
  assert.equal(flat.poll().reminded, true, 'remembered in the saved state');
  const again = makeFlat({ state: JSON.parse(JSON.stringify(flat.state, (k, v) => (v?.type === 'Buffer' ? undefined : v))) });
  await again.tick(D, '18:42');
  assert.equal(reminders(again).length, 0);
});

test('R12 the wording is different every day and never claims what the bot cannot know', () => {
  const lines = [];
  for (let i = 0; i < 60; i++) lines.push(reminder(['919800000001'], 5, addDays(D, i)));
  const n = POOLS.remind.length;
  for (let i = 0; i + n <= lines.length; i++)
    assert.equal(new Set(lines.slice(i, i + n)).size, n, `a line came back before all ${n} were used (from day ${i})`);
  assert.ok(POOLS.remind.length >= 25);
  assert.equal(new Set(POOLS.remind).size, POOLS.remind.length, 'no duplicate lines');
  for (const line of POOLS.remind) {
    assert.ok(line.includes('{tags}') && line.includes('{mins}'), `needs {tags} and {mins}: ${line}`);
    assert.doesNotMatch(
      line,
      /everyone else|the others (have )?voted|online|\d+ minutes/i,
      `claims something unknowable or hard-codes the time: ${line}`,
    );
  }
  for (const body of lines) assert.doesNotMatch(body, /\{\w+\}/, 'no unfilled placeholder');
  assert.match(
    reminder(['919800000001'], 5, D, false),
    /^⏰ @919800000001 the dinner poll closes in 5 minutes\.$/,
    'teasing off: a plain line',
  );
});

test('R13 in a group that uses private ids, the tag is rewritten to the id the group knows the member by', () => {
  const participants = [
    { id: '200000000000001@lid', phoneNumber: '919800000001@s.whatsapp.net' },
    { id: '200000000000002@lid', phoneNumber: '919800000002@s.whatsapp.net' },
    { id: '919800000003@s.whatsapp.net' },
  ];
  const out = tagsForGroup(participants, 'hey @919800000001 @919800000003 @919800000077 vote', [
    '919800000001@s.whatsapp.net',
    '919800000003@s.whatsapp.net',
    '919800000077@s.whatsapp.net',
  ]);
  assert.deepEqual(out.mentions, ['200000000000001@lid', '919800000003@s.whatsapp.net', '919800000077@s.whatsapp.net']);
  assert.equal(out.text, 'hey @200000000000001 @919800000003 @919800000077 vote');
  assert.deepEqual(tagsForGroup(undefined, 'hi @1', ['1@s.whatsapp.net']), { text: 'hi @1', mentions: ['1@s.whatsapp.net'] });
});

test('R14 the real WhatsApp connection passes the tags on (not only the test harness)', () => {
  const wa = readFileSync('src/whatsapp.js', 'utf8');
  assert.match(wa, /async sendText\(jid, body, \{ mentions = \[\] \} = \{\}\)/);
  assert.match(wa, /tagsForGroup\(\(await sock\.groupMetadata\(jid\)\)\.participants, body, mentions\)/);
  assert.match(wa, /await sock\.sendMessage\(jid, tagged\);/);
  const groups = readFileSync('node_modules/baileys/lib/Socket/groups.js', 'utf8');
  assert.match(
    groups,
    /phoneNumber: isLidUser\(attrs\.jid\) && isPnUser\(attrs\.phone_number\)/,
    'Baileys still reports each member with a phone number',
  );
  const messages = readFileSync('node_modules/baileys/lib/Utils/messages.js', 'utf8');
  assert.match(messages, /mentionedJid: message\.mentions/, 'Baileys still sends the mentions we pass');
});
