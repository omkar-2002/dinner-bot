import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateConfig } from '../src/config.js';

const good = () => JSON.parse(readFileSync('config.example.json', 'utf8'));
const errorsOf = (edit) => {
  const c = good();
  edit(c);
  return validateConfig(c).errors.join('\n');
};

test('C1 the example config is valid', () => {
  assert.deepEqual(validateConfig(good()).errors, []);
});

test('C2 typos are caught at startup with a message that says what to fix', () => {
  assert.match(
    errorsOf((c) => (c.schedule.pollAt = '6pm')),
    /24-hour times/,
  );
  assert.match(
    errorsOf((c) => (c.schedule.decideAt = '18:05')),
    /at least 15 minutes after/,
  );
  assert.match(
    errorsOf((c) => (c.schedule.decideAt = '00:30')),
    /same day/,
  );
  assert.match(
    errorsOf((c) => (c.timeZone = 'India')),
    /time zone/,
  );
  assert.match(
    errorsOf((c) => (c.members = { '+91 98000 00001': 'A' })),
    /not a phone number/,
  );
  assert.match(
    errorsOf((c) => (c.cookNumber = 'ask Omar')),
    /cookNumber/,
  );
  assert.match(
    errorsOf((c) => c.dishes.push({ ...c.dishes[0] })),
    /listed twice/,
  );
  assert.match(
    errorsOf((c) => (c.dishes[0].notOn = ['tuseday'])),
    /not a weekday/,
  );
  assert.match(
    errorsOf((c) => (c.dishes = [])),
    /non-empty/,
  );
  assert.match(
    errorsOf((c) => (c.recommend.optionsPerPoll = 12)),
    /between 2 and 11/,
  );
  assert.match(
    errorsOf((c) => (c.recommend.strategy = 'ai')),
    /classic.*smart/,
  );
  assert.match(
    errorsOf((c) => ((c.groupName = ''), (c.groupJid = ''))),
    /groupName/,
  );
  assert.match(
    errorsOf((c) => (c.cook = { language: 'tamil' })),
    /cook.language/,
  );
});

test('C3 a weekday on which nothing may be cooked is an error, not a silent no-poll day', () => {
  assert.match(
    errorsOf((c) => (c.recommend.dayRules = { tue: { only: ['sushi'] } })),
    /no dish is allowed on tue/,
  );
});

test('C4 no personal data in the tracked example: made-up numbers only', () => {
  const c = good();
  for (const k of Object.keys(c.members)) assert.match(k, /^9198000000\d\d$/);
  assert.equal(c.cookNumber, '');
  assert.equal(c.groupJid, '');
});

// --- wording options a different flat would need ---

import { cookText, cookNoDinner, cookChange } from '../src/messages.js';
import { makeFlat, baseConfig, skip, opt } from './helpers/flat.js';

test('C5 the cook can be addressed in Hinglish, Hindi or English, with any salutation', () => {
  const day = '2026-12-01';
  assert.match(cookText('🍗 Chicken Biryani', 3, 'Flat 1', day), /bhaiya.*Chicken Biryani.*3 logon ke liye[\s\S]*Flat 1/);
  assert.match(cookText('🍗 Chicken Biryani', 2, '', day, { salutation: 'didi' }), /[Dd]idi/);
  assert.doesNotMatch(cookText('🍗 Chicken Biryani', 2, '', day, { salutation: 'didi' }), /bhaiya/i);
  assert.match(cookText('🍗 Chicken Biryani', 2, '', day, { language: 'hindi' }), /भैया.*Chicken Biryani.*2 लोगों के लिए/);
  assert.match(cookText('🍗 Chicken Biryani', 1, '', day, { language: 'english' }), /Chicken Biryani.*for just 1 person/);
  assert.match(cookNoDinner('', { language: 'english' }), /No dinner needed tonight/);
  assert.match(cookChange('Dal', 2, '', { language: 'hindi', salutation: 'दीदी' }), /^दीदी, प्लान बदल गया है/);
  for (const language of ['hinglish', 'hindi', 'english']) {
    for (let i = 1; i <= 9; i++) assert.doesNotMatch(cookText('Dal', i % 4 || 1, 'x', `2026-12-0${i}`, { language }), /\{|undefined/);
  }
});

test('C6 wording.teaseSkips false: skippers are listed plainly, no "date" jokes', async () => {
  const flat = makeFlat({ config: { ...baseConfig(), wording: { teaseSkips: false } } });
  await flat.tick('2026-12-01', '18:00');
  await flat.votes('Arjun', skip);
  await flat.votes('Omar', opt(0));
  await flat.tick('2026-12-01', '18:45');
  assert.match(flat.groupTexts().at(-1), /Not eating tonight: Arjun\./);
  assert.doesNotMatch(flat.groupTexts().at(-1), /date|😏|fancy|plans/i);
});
