// Shows what the bot would do over the next N days with your config.json,
// with made-up votes from 3 roommates (some days nobody votes). No WhatsApp involved.
//   npm run simulate            14 days
//   npm run simulate -- 30      30 days
// Uses the strategy in config.json ("recommend.strategy": "classic" or "smart"); with
// "smart" it also prints why each option was offered. To compare strategies on many
// made-up flats with known tastes, use: npm run compare

import { readFileSync } from 'node:fs';
import { pickOptions, decide, weekdayOf } from '../src/recommend.js';
import { recommendSmart } from '../src/smart.js';

const days = Number(process.argv[2] || 14);
const config = JSON.parse(readFileSync(process.env.CONFIG || 'config.json', 'utf8'));
const settings = config.recommend ?? {};
const history = [];
const offered = [];
let seed = 7;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

const start = new Date();
for (let i = 0; i < days; i++) {
  const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
  const poll =
    settings.strategy === 'smart'
      ? recommendSmart({ dishes: config.dishes, history, today: date, settings, members: ['you', 'roommate1', 'roommate2'] })
      : pickOptions(config.dishes, history, date, settings, offered);
  offered.push({ date, options: poll.options });
  const votes = {};
  for (const who of ['you', 'roommate1', 'roommate2']) {
    if (rand() < 0.35) continue; // didn't vote
    votes[who] = [poll.options[Math.floor(rand() * poll.options.length)]];
  }
  const r = decide({ ...poll, votes }, history, date, settings);
  const picks = Object.fromEntries(Object.entries(votes).map(([who, v]) => [who, v[0]]));
  history.push({ date, dish: r.dish, reason: r.reason, options: poll.options, fallback: poll.fallback, picks });
  const tally = poll.options.map((o) => `${o}${r.counts[o] ? ` (${r.counts[o]})` : ''}`).join(' | ');
  console.log(`${date} ${weekdayOf(date)}  ${tally}\n${' '.repeat(15)}→ ${r.dish}  [${r.reason}]`);
  if (poll.why) {
    for (const o of poll.options) {
      const w = poll.why[o];
      console.log(
        `${' '.repeat(17)}· ${o}: ${w.role}${w.who ? ` for ${w.who}` : ''}${w.since != null ? `, ${w.since} days since eaten` : ''}${o === poll.fallback ? ' (default)' : ''}`,
      );
    }
  }
}

const counts = {};
for (const h of history) counts[h.dish] = (counts[h.dish] || 0) + 1;
console.log('\nEaten over the period:', counts);
