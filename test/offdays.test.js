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

// schedule.offDates: a stretch when nobody is home, e.g. a holiday.
const withDates = (offDates) => ({ ...baseConfig(), schedule: { ...baseConfig().schedule, offDates } });

test('O5 off dates: nothing is sent from the first to the last day, and dinner is back the day after', async () => {
  const flat = makeFlat({ config: withDates([{ from: '2026-12-24', to: '2026-12-28' }]) });
  for (const d of ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']) await evening(flat, d);
  assert.equal(flat.sent.length, 0, 'not one message for five days');
  assert.equal(flat.state.history.length, 0, 'and nothing is recorded as eaten');
  await evening(flat, '2026-12-29');
  assert.equal(flat.polls().length, 1, 'the 29th gets its poll');
  assert.equal(flat.cookTexts().length, 1, 'and the cook is told');

  const single = makeFlat({ config: withDates(['2026-12-25']) });
  await evening(single, '2026-12-25');
  assert.equal(single.sent.length, 0, 'a single date works too');
  single.setNow('2026-12-25', '17:00');
  await single.says('Omar', '!tonight pav bhaji');
  assert.match(single.groupTexts().at(-1), /No dinner till 25 Dec/);
});

test('O6 a poll already out when the days off begin gets no reminder, no result and no cook message', async () => {
  const flat = makeFlat({ config: baseConfig() });
  await flat.tick('2026-12-24', '18:00');
  assert.equal(flat.polls().length, 1);
  const before = flat.sent.length;
  flat.config.schedule.offDates = [{ from: '2026-12-24', to: '2026-12-28' }];
  for (const t of ['18:40', '18:45', '18:50', '21:00']) await flat.tick('2026-12-24', t);
  await evening(flat, '2026-12-25');
  assert.equal(flat.sent.length, before, 'nothing more is sent');
  assert.equal(flat.cookTexts().length, 0);
  assert.equal(flat.entry('2026-12-24').reason, 'unannounced', 'closed quietly the next day');
});

test('O7 offDates in config: dates and ranges are fine, anything else is an error', () => {
  const errors = (offDates) => validateConfig({ ...withDates(offDates), groupName: 'Flat' }).errors.join('\n');
  assert.doesNotMatch(errors(['2026-12-25', { from: '2026-12-24', to: '2026-12-28' }]), /offDates/);
  assert.doesNotMatch(errors(undefined), /offDates/);
  assert.match(errors(['25 Dec']), /offDates must be/);
  assert.match(errors([{ from: '2026-12-28', to: '2026-12-24' }]), /offDates must be/);
  assert.match(errors('2026-12-25'), /offDates must be/);
});
