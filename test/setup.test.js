import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildConfig } from '../scripts/setup.js';
import { validateConfig } from '../src/config.js';

const example = JSON.parse(readFileSync('config.example.json', 'utf8'));
const answers = {
  timeZone: 'Asia/Kolkata',
  groupName: 'Flat 4B',
  members: [
    { number: '+91 98000 00001', name: ' Asha ' },
    { number: '919800000002', name: 'Bilal' },
    { number: '', name: 'nobody' },
  ],
  pollAt: '17:30',
  decideAt: '18:15',
  cookNumber: '+91-98000-00099',
  cookAddress: 'Flat 4B, Test Building',
  cookLanguage: 'english',
  cookSalutation: 'didi',
};

test('U1 the setup answers produce a config the bot accepts', () => {
  const config = buildConfig(example, answers);
  assert.deepEqual(validateConfig(config).errors, []);
  assert.deepEqual(config.members, { 919800000001: 'Asha', 919800000002: 'Bilal' }, 'numbers cleaned to digits, blanks dropped');
  assert.equal(config.cookNumber, '919800000099');
  assert.deepEqual(config.schedule, { ...example.schedule, pollAt: '17:30', decideAt: '18:15' });
  assert.equal(config.cook.language, 'english');
  assert.equal(config.cook.salutation, 'didi');
  assert.equal(config.groupName, 'Flat 4B');
  assert.deepEqual(config.dishes, example.dishes, 'the example menu is kept as a starting point');
});

test('U2 a bad answer is reported by the config check, not silently written as valid', () => {
  const config = buildConfig(example, { ...answers, decideAt: '25:99' });
  assert.ok(validateConfig(config).errors.length > 0);
});

test('U3 pressing Enter through everything keeps the example defaults and no cook', () => {
  const config = buildConfig(example, { members: [{ number: '919800000001', name: 'Asha' }] });
  assert.equal(config.cookNumber, '');
  assert.equal(config.schedule.pollAt, example.schedule.pollAt);
  assert.deepEqual(validateConfig(config).errors, []);
  assert.deepEqual(example.members, JSON.parse(readFileSync('config.example.json', 'utf8')).members, 'the example itself is not changed');
});
