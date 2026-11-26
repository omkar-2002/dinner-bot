import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../src/health.js';
import { baseConfig, ist } from './helpers/flat.js';

const config = baseConfig();
const beat = (at, extra = {}) => ({
  at: at.toISOString(),
  pid: 1,
  connected: true,
  today: '2026-12-01',
  pollPosted: false,
  decided: false,
  announced: false,
  cookPending: false,
  lastError: null,
  ...extra,
});

test('H1 healthy when the heartbeat is fresh and connected', () => {
  const now = ist('2026-12-01', '12:00');
  assert.deepEqual(judge(beat(now), config, now), []);
});
test('H2 a stale heartbeat means the bot is not running', () => {
  const now = ist('2026-12-01', '12:00');
  assert.match(judge(beat(new Date(now - 600_000)), config, now)[0], /not running/);
});
test('H3 running but disconnected, a missing poll, a missing result are each reported', () => {
  const noon = ist('2026-12-01', '12:00');
  assert.match(judge(beat(noon, { connected: false }), config, noon)[0], /not connected/);
  const after = ist('2026-12-01', '18:10');
  assert.match(judge(beat(after), config, after)[0], /poll has not gone out/);
  const late = ist('2026-12-01', '19:00');
  assert.match(judge(beat(late, { pollPosted: true }), config, late)[0], /no result/);
  assert.deepEqual(judge(beat(late, { pollPosted: true, decided: true, announced: true }), config, late), []);
});
