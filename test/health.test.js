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
test('H4 a day off or a called-off night is healthy with no poll and no result', () => {
  const sunday = { ...config, schedule: { ...config.schedule, offDays: ['sun'] } };
  for (const t of ['18:10', '19:00']) {
    const at = ist('2026-12-06', t);
    assert.deepEqual(judge(beat(at, { today: '2026-12-06' }), sunday, at), [], `Sunday ${t}`);
    assert.match(judge(beat(at, { today: '2026-12-06', pollPosted: t === '19:00' }), config, at)[0], /poll has not gone out|no result/);
  }
  const away = { ...config, schedule: { ...config.schedule, offDates: [{ from: '2026-12-24', to: '2026-12-28' }] } };
  const xmas = ist('2026-12-25', '19:00');
  assert.deepEqual(judge(beat(xmas, { today: '2026-12-25', pollPosted: true }), away, xmas), [], 'off dates are quiet too');
  const late = ist('2026-12-01', '19:00');
  assert.deepEqual(judge(beat(late, { pollPosted: true, off: true }), config, late), [], '!nodinner after the poll went out');
  const down = ist('2026-12-06', '19:00');
  assert.match(judge(beat(new Date(down - 600_000), { today: '2026-12-06' }), sunday, down)[0], /not running/, 'still alive-checked');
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
