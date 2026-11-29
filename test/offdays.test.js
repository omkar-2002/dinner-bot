// schedule.offDays: weekdays the cook doesn't come. Nothing at all is sent on those days.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlat, baseConfig, opt } from './helpers/flat.js';
import { validateConfig } from '../src/config.js';

const SAT = '2026-12-05';
const SUN = '2026-12-06';
const MON = '2026-12-07';
const withOff = (offDays) => ({ ...baseConfig(), schedule: { ...baseConfig().schedule, offDays } });
const evening = async (flat, date) => {
  for (const t of ['17:59', '18:00', '18:20', '18:40', '18:45', '18:50', '21:00']) await flat.tick(date, t);
};

test('O1 on a day off nothing is sent: no poll, no reminder, no result, nothing to the cook', async () => {
  const flat = makeFlat({ config: withOff(['sun']) });
  await evening(flat, SUN);
  assert.equal(flat.sent.length, 0, 'not one message all Sunday');
  assert.equal(flat.poll(SUN), undefined);
  assert.equal(flat.entry(SUN), undefined, 'and nothing is recorded as eaten');

  // The days around it run as usual.
  const sat = makeFlat({ config: withOff(['sun']) });
  await evening(sat, SAT);
  assert.equal(sat.polls().length, 1);
  assert.equal(sat.cookTexts().length, 1);
  await evening(flat, MON);
  assert.equal(flat.polls().length, 1, 'Monday gets its poll');
  assert.equal(flat.cookTexts().length, 1);
  assert.ok(flat.entry(MON).dish);
});

test('O2 commands on a day off say so and start nothing', async () => {
  const flat = makeFlat({ config: withOff(['Sunday']) });
  flat.setNow(SUN, '17:00');
  for (const cmd of ['!tonight pav bhaji', '!skip', '!unskip', '!nodinner', '!shuffle', '!change']) {
    await flat.says('Omar', cmd);
    assert.match(flat.groupTexts().at(-1), /Sunday is a day off/, cmd);
  }
  await evening(flat, SUN);
  assert.equal(flat.polls().length, 0);
  assert.equal(flat.cookTexts().length, 0);
  assert.equal(flat.entry(SUN), undefined);
  assert.deepEqual(flat.state.skipped, {});
  assert.deepEqual(flat.state.preSkips, {});

  await flat.says('Omar', '!help');
  assert.match(flat.groupTexts().at(-1), /!skip/, '!help still answers');
});

test('O3 a poll left open from Saturday night is closed quietly on the day off', async () => {
  const flat = makeFlat({ config: withOff(['sun']) });
  await flat.tick(SAT, '18:00');
  await flat.votes('Arjun', opt(0));
  const before = flat.sent.length;
  await evening(flat, SUN); // the bot slept through Saturday's deadline
  assert.equal(flat.sent.length, before, 'nothing announced on Sunday');
  assert.equal(flat.entry(SAT).reason, 'unannounced');
});

test('O4 offDays in config: weekday names in any form are fine, anything else is an error', () => {
  const errors = (offDays) => validateConfig({ ...withOff(offDays), groupName: 'Flat' }).errors.join('\n');
  assert.doesNotMatch(errors(['sun']), /offDays/);
  assert.doesNotMatch(errors(['Sunday', 'WED']), /offDays/);
  assert.doesNotMatch(errors([]), /offDays/);
  assert.match(errors(['sunn', 'funday']), /offDays must be a list of weekdays/);
  assert.match(errors('sun'), /offDays must be a list of weekdays/);
  assert.match(errors(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']), /never run/);
});
