// Prints exactly what the group (and cook) would receive in each situation,
// using your real config.json. Sends NOTHING to WhatsApp.
//   npm run preview

import { readFileSync } from 'node:fs';
import { createDinner } from '../src/dinner.js';
import { toMinutes } from '../src/schedule.js';

const base = JSON.parse(readFileSync(process.env.CONFIG || 'config.json', 'utf8'));
const people = { 910000000001: 'Arjun', 910000000002: 'Isha', 910000000003: 'Omar' };
const jid = (name) => `${Object.keys(people).find((k) => people[k] === name)}@s.whatsapp.net`;
const date = new Date().toISOString().slice(0, 10);
const at = (hhmm) => ({ date, minutes: toMinutes(hhmm) });
const { pollAt, decideAt } = base.schedule;
const before = (hhmm, mins) => {
  const m = toMinutes(hhmm) - mins;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const indent = (s) =>
  s
    .split('\n')
    .map((l) => `   │ ${l}`)
    .join('\n');

async function scenario(title, votesFn, { showPoll = false } = {}) {
  const config = { ...base, members: people, cookNumber: '', groupJid: 'preview' };
  const state = { history: [], polls: {}, skipped: {} };
  const out = [];
  const dinner = createDinner({
    config,
    state,
    save: () => {},
    groupJid: 'group',
    cookJid: 'cook',
    log: () => {},
    chat: {
      async sendPoll(_, title, options) {
        out.push({ to: 'group', body: `${title}\n${options.map((o) => `○ ${o}`).join('\n')}`, poll: true });
        return { id: 'P', message: {} };
      },
      async sendText(to, body) {
        out.push({ to, body });
      },
    },
  });
  await dinner.tick(at(pollAt));
  const poll = state.polls[date];
  const pick = (i) => poll.options[i];
  const SKIP = poll.skipOption;
  for (const [who, choice] of votesFn({ pick, SKIP, fallback: poll.fallback })) {
    await dinner.recordVote('P', jid(who), choice ? [choice] : [], at(before(decideAt, 5)));
  }
  await dinner.tick(at(decideAt));

  console.log(`\n━━ ${title}`);
  for (const m of out) {
    if (m.poll !== !!showPoll && (showPoll || m.poll)) continue;
    console.log(`  ${m.to === 'cook' ? '👨‍🍳 to cook' : m.poll ? '📊 poll in Roomies' : '💬 Roomies'}:`);
    console.log(indent(m.body));
  }
}

console.log(`Preview with config.json: poll at ${pollAt}, closes at ${decideAt}. Nothing is sent.`);
await scenario('The poll itself', () => [], { showPoll: true });
await scenario('All 3 vote, clear winner (closes early)', ({ pick }) => [
  ['Arjun', pick(0)],
  ['Isha', pick(0)],
  ['Omar', pick(1)],
]);
await scenario('All 3 vote, 3-way tie (closes early)', ({ pick }) => [
  ['Arjun', pick(0)],
  ['Isha', pick(1)],
  ['Omar', pick(2)],
]);
await scenario("Time's up, Isha didn't vote", ({ pick }) => [
  ['Arjun', pick(2)],
  ['Omar', pick(2)],
]);
await scenario("Time's up, tie, Omar didn't vote", ({ pick }) => [
  ['Arjun', pick(0)],
  ['Isha', pick(1)],
]);
await scenario('Nobody votes', () => []);
await scenario('Arjun skips, others vote', ({ pick, SKIP }) => [
  ['Arjun', SKIP],
  ['Isha', pick(1)],
  ['Omar', pick(1)],
]);
await scenario('Arjun & Isha skip, Omar votes', ({ pick, SKIP }) => [
  ['Arjun', SKIP],
  ['Isha', SKIP],
  ['Omar', pick(1)],
]);
await scenario('Arjun skips, nobody else votes', ({ SKIP }) => [['Arjun', SKIP]]);
await scenario('Everyone skips', ({ SKIP }) => [
  ['Arjun', SKIP],
  ['Isha', SKIP],
  ['Omar', SKIP],
]);
console.log('\n(Cook lines appear once a cook number is set; names use the real members once configured.)');

// Two weeks in a row with one shared history, so you can see the wording change
// and the history jokes (streaks, repeats) kick in.
{
  const config = { ...base, members: people };
  const state = { history: [], polls: {}, skipped: {} };
  let today;
  const dinner = createDinner({
    config,
    state,
    save: () => {},
    groupJid: 'group',
    cookJid: null,
    log: () => {},
    chat: {
      async sendPoll() {
        return { id: `P${today}`, message: {} };
      },
      async sendText(_, body) {
        console.log(`\n📅 ${today}\n${indent(body)}`);
      },
    },
  });
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  console.log('\n\n━━━━━━━━ Two weeks in Roomies (made-up votes) ━━━━━━━━');
  for (let i = 0; i < 14; i++) {
    today = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
    const day = (hhmm) => ({ date: today, minutes: toMinutes(hhmm) });
    await dinner.tick(day(pollAt));
    const poll = state.polls[today];
    for (const who of ['Arjun', 'Isha', 'Omar']) {
      const r = rand();
      if (who === 'Isha' && i >= 9) continue; // Isha goes quiet for a few days
      if (r < 0.15) continue; // forgot to vote
      const choice = r < 0.3 ? poll.skipOption : poll.options[Math.floor(rand() * poll.options.length)];
      await dinner.recordVote(poll.id, jid(who), [choice], day(before(decideAt, 5)));
    }
    await dinner.tick(day(decideAt));
  }
}
