// The laptop sleeps through the evening, or Wi-Fi drops: votes cast meanwhile arrive as a
// backlog after reconnecting. The scheduler must not announce a result before they do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGate } from '../src/gate.js';
import { makeFlat, notFallback, ist } from './helpers/flat.js';

const s = 1000;

test('G1 not ready until connected and the offline backlog is delivered', () => {
  const gate = createGate();
  assert.equal(gate.ready(0), false, 'not connected');
  gate.onOpen(1 * s);
  assert.equal(gate.ready(2 * s), false, 'open, backlog still coming');
  gate.onBacklogDone(4 * s);
  assert.equal(gate.ready(5 * s), false, 'backlog messages still being counted');
  assert.equal(gate.ready(10 * s), true);
});

test('G2 a reconnect closes the gate again until the new backlog is in', () => {
  const gate = createGate();
  gate.onOpen(0);
  gate.onBacklogDone(0);
  assert.equal(gate.ready(30 * s), true);
  gate.onClose();
  assert.equal(gate.ready(60 * s), false);
  gate.onOpen(65 * s);
  assert.equal(gate.ready(66 * s), false);
  gate.onBacklogDone(67 * s);
  assert.equal(gate.ready(73 * s), true);
});

test('G3 if WhatsApp never reports the backlog, the gate still opens after a timeout', () => {
  const gate = createGate();
  gate.onOpen(0);
  assert.equal(gate.ready(29 * s), false);
  assert.equal(gate.ready(31 * s), true);
});

test('G4 waking from sleep with a socket that still looks open: hold, do not trust it', () => {
  const gate = createGate();
  gate.onOpen(0);
  gate.onBacklogDone(0);
  assert.equal(gate.ready(30 * s), true);
  const wake = 3 * 3600 * s; // no timer ran for three hours
  assert.equal(gate.ready(wake), false, 'first tick after waking');
  assert.equal(gate.ready(wake + 30 * s), false, 'still holding');
  // Baileys notices the dead socket and reconnects; the backlog arrives.
  gate.onClose();
  gate.onOpen(wake + 40 * s);
  gate.onBacklogDone(wake + 45 * s);
  assert.equal(gate.ready(wake + 46 * s), false);
  assert.equal(gate.ready(wake + 61 * s), true);
});

test('G5 end to end: everyone voted while the laptop slept; the result counts them', async () => {
  const D = '2026-12-01';
  const flat = makeFlat();
  const gate = createGate();
  const timer = async (hhmm, seconds = 0) => {
    flat.setNow(D, hhmm);
    const now = ist(D, hhmm).getTime() + seconds * s;
    if (gate.ready(now)) await flat.tick(D, hhmm);
  };
  gate.onOpen(ist(D, '17:00').getTime());
  gate.onBacklogDone(ist(D, '17:00').getTime());
  await timer('18:00');
  assert.equal(flat.polls().length, 1);
  const dish = notFallback(0)(flat.poll());
  flat.setNow(D, '18:10');
  const votes = ['Arjun', 'Isha', 'Omar'].map((w) => flat.wa.vote(w, dish)); // cast at 18:10...
  // ...but the lid is closed from 18:05 to 19:00. On waking, the timer fires at once.
  await timer('19:00');
  assert.equal(flat.entry(), undefined, 'must not decide before the backlog is in');
  gate.onClose();
  gate.onOpen(ist(D, '19:00').getTime() + 20 * s);
  flat.setNow(D, '19:00');
  await flat.deliver(votes, 'append');
  gate.onBacklogDone(ist(D, '19:00').getTime() + 25 * s);
  await timer('19:01', 30);
  assert.equal(flat.entry().dish, dish);
  assert.match(flat.groupTexts().at(-1), /Arjun, Isha & Omar/);
  assert.doesNotMatch(flat.groupTexts().at(-1), /Nobody voted|Zero votes|ignored/);
  assert.equal(flat.cookTexts().length, 1, 'within the late limit, so the cook is told');
});
