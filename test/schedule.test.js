import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueAction, localNow, toMinutes } from '../src/schedule.js';

const schedule = { pollAt: '17:30', decideAt: '18:30', lateLimitMinutes: 90 };
const empty = () => ({ history: [], polls: {}, skipped: {} });
const at = (hhmm, date = '2026-11-26') => ({ date, minutes: toMinutes(hhmm) });

test('nothing before poll time', () => assert.equal(dueAction(at('17:29'), empty(), schedule), null));
test('posts at poll time', () => assert.equal(dueAction(at('17:30'), empty(), schedule), 'post'));
test('posts if the bot starts late, before decide time', () => assert.equal(dueAction(at('18:10'), empty(), schedule), 'post'));

test('does not post twice', () => {
  const s = empty();
  s.polls['2026-11-26'] = { id: 'x' };
  assert.equal(dueAction(at('17:45'), s, schedule), null);
});

test('decides at decide time, even with no poll', () => {
  assert.equal(dueAction(at('18:30'), empty(), schedule), 'decide');
});

test('gives up after the late limit (no 11 pm cook messages)', () => {
  assert.equal(dueAction(at('20:00'), empty(), schedule), 'decide');
  assert.equal(dueAction(at('20:01'), empty(), schedule), null);
});

test('nothing once decided or skipped', () => {
  const s = empty();
  s.history.push({ date: '2026-11-26', dish: 'Dal' });
  assert.equal(dueAction(at('18:30'), s, schedule), null);
  const k = empty();
  k.skipped['2026-11-26'] = true;
  assert.equal(dueAction(at('17:30'), k, schedule), null);
});

test('localNow uses the configured time zone, not the machine one', () => {
  // 2026-11-26 13:00 UTC = 18:30 in India
  const n = localNow('Asia/Kolkata', new Date('2026-11-26T13:00:00Z'));
  assert.deepEqual(n, { date: '2026-11-26', minutes: 18 * 60 + 30 });
  // 20:00 UTC is already the next day in India
  assert.equal(localNow('Asia/Kolkata', new Date('2026-11-26T20:00:00Z')).date, '2026-11-27');
});
