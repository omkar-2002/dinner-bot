// Compares recommendation strategies on made-up flats whose real tastes we know
// (because we invented them), so "did people get food they like?" can be measured.
//   npm run compare               200 flats x 90 days
//   npm run compare -- 50 60      50 flats x 60 days
// The taste model is an assumption, not data: see docs/RECOMMENDER.md for what this can and can't show.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pickOptions, decide, allowedToday, daysBetween } from '../src/recommend.js';
import { recommendSmart, mostOwed } from '../src/smart.js';

const MEMBERS = ['loud', 'middle', 'quiet'];
const VOTES = { loud: 0.95, middle: 0.7, quiet: 0.4 }; // how often each bothers to vote
const SKIP = 0.07;
const WARMUP = 14; // days before measuring: the learner starts from nothing

function rng(seedText) {
  let h = 2166136261;
  for (const ch of String(seedText)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Each roommate's true liking for each dish: mostly about the kind of food, a little about the dish. */
function inventTastes(dishes, seed) {
  const r = rng(`tastes|${seed}`);
  const groups = [...new Set(dishes.map((d) => d.group))];
  const taste = {};
  for (const m of MEMBERS) {
    const aff = Object.fromEntries(groups.map((g) => [g, 0.15 + 0.75 * r()]));
    taste[m] = Object.fromEntries(dishes.map((d) => [d.name, clamp(aff[d.group] + (r() - 0.5) * 0.3, 0.02, 1)]));
  }
  return taste;
}

const STRATEGIES = {
  random: ({ dishes, history, date, settings }) => {
    const r = rng(`random|${date}`);
    const ok = dishes.filter((d) => allowedToday(d, date, settings));
    const fresh = ok.filter((d) => !history.some((h) => h.dish === d.name && daysBetween(h.date, date) <= settings.noRepeatDays));
    const pool = (fresh.length >= settings.optionsPerPoll ? fresh : ok).map((d) => d.name).sort(() => r() - 0.5);
    const options = pool.slice(0, settings.optionsPerPoll);
    return { options, fallback: options[0] };
  },
  classic: ({ dishes, history, date, settings, offered }) => pickOptions(dishes, history, date, settings, offered),
  smart: ({ dishes, history, date, settings }) => recommendSmart({ dishes, history, today: date, settings, members: MEMBERS }),
  'smart, default = favourite': ({ dishes, history, date, settings }) =>
    recommendSmart({ dishes, history, today: date, settings: { ...settings, defaultRule: 'favourite' }, members: MEMBERS }),
  'smart + fair ties': ({ dishes, history, date, settings }) =>
    recommendSmart({ dishes, history, today: date, settings, members: MEMBERS }),
  // Ablation: the same engine told nothing about who voted for what (no learned tastes, no fairness).
  'smart, tastes switched off': ({ dishes, history, date, settings }) =>
    recommendSmart({ dishes, history: history.map((h) => ({ ...h, picks: {} })), today: date, settings, members: MEMBERS }),
  ...Object.fromEntries(
    (process.env.VARIANTS ? JSON.parse(process.env.VARIANTS) : []).map((v, i) => [
      `v${i}`,
      ({ dishes, history, date, settings }) =>
        recommendSmart({ dishes, history, today: date, settings: { ...settings, ...v }, members: MEMBERS }),
    ]),
  ),
};

function runFlat(strategy, dishes, settings, seed, days) {
  const taste = inventTastes(dishes, seed);
  const groupOf = Object.fromEntries(dishes.map((d) => [d.name, d.group]));
  const history = [];
  const offered = [];
  const start = '2026-12-01';
  const stats = {
    util: { loud: [], middle: [], quiet: [] },
    won: { loud: [0, 0], middle: [0, 0], quiet: [0, 0] },
    hit: [0, 0],
    noVote: [],
    eaten: [],
    backToBack: [0, 0],
    repeat7: [0, 0],
  };

  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const eatenOn = (n) => history[history.length - n]?.dish; // one entry per day, in order
    const lastWeek = new Set(history.slice(-6).map((h) => h.dish));
    const withinWeek = new Set(history.slice(-7).map((h) => h.dish));
    const [g1, g2] = [groupOf[eatenOn(1)], groupOf[eatenOn(2)]];
    // People like variety too: the same kind of food again tonight is worth less.
    const todayOf = Object.fromEntries(
      MEMBERS.map((m) => [
        m,
        Object.fromEntries(
          dishes.map((d) => [
            d.name,
            Math.max(0, taste[m][d.name] - (g1 === d.group ? 0.25 : 0) - (g2 === d.group ? 0.12 : 0) - (lastWeek.has(d.name) ? 0.3 : 0)),
          ]),
        ),
      ]),
    );
    const today = (m, name) => todayOf[m][name];
    const poll = STRATEGIES[strategy]({ dishes, history, date, settings, offered });
    offered.push({ date, options: poll.options });

    const votes = {};
    const picks = {};
    const eaters = [];
    for (const m of MEMBERS) {
      const r = rng(`act|${seed}|${date}|${m}`); // same behaviour whatever the strategy offers
      const mood = r();
      if (mood < SKIP) {
        picks[m] = 'SKIP';
        continue;
      }
      eaters.push(m);
      if (r() > VOTES[m]) continue;
      const felt = Object.fromEntries(poll.options.map((o) => [o, today(m, o) + (rng(`noise|${seed}|${date}|${m}|${o}`)() - 0.5) * 0.24]));
      const choice = [...poll.options].sort((a, b) => felt[b] - felt[a])[0];
      votes[m] = [choice];
      picks[m] = choice;
    }
    const voteSettings = strategy.includes('fair ties')
      ? { ...settings, tieBreak: 'fair', owed: mostOwed(history, dishes, date, MEMBERS, Object.keys(votes)) }
      : settings;
    const result = eaters.length ? decide({ ...poll, votes }, history, date, voteSettings) : { dish: null, reason: 'all-skipped' };
    if (i >= WARMUP && result.dish) {
      const allowed = dishes.filter((d) => allowedToday(d, date, settings)).map((d) => d.name);
      for (const m of eaters) {
        stats.util[m].push(today(m, result.dish));
        // Was there something on the poll this person would be glad to see? (top third of what's possible today)
        const ranked = allowed.map((n) => today(m, n)).sort((a, b) => b - a);
        const bar = ranked[Math.floor(ranked.length / 3)];
        stats.hit[0] += Math.max(...poll.options.map((o) => today(m, o))) >= bar ? 1 : 0;
        stats.hit[1] += 1;
        if (votes[m]) {
          stats.won[m][0] += votes[m][0] === result.dish ? 1 : 0;
          stats.won[m][1] += 1;
        }
      }
      if (result.reason === 'no-votes') stats.noVote.push(eaters.reduce((t, m) => t + today(m, result.dish), 0) / eaters.length);
      stats.eaten.push(result.dish);
      stats.backToBack[0] += groupOf[eatenOn(1)] === groupOf[result.dish] ? 1 : 0;
      stats.backToBack[1] += 1;
      stats.repeat7[0] += withinWeek.has(result.dish) ? 1 : 0;
      stats.repeat7[1] += 1;
    }
    history.push({ date, dish: result.dish, reason: result.reason, options: poll.options, fallback: poll.fallback, picks });
  }
  return stats;
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export function compare({ flats = 200, days = 90, config, strategies = Object.keys(STRATEGIES) } = {}) {
  const dishes = config.dishes;
  const settings = { optionsPerPoll: 3, noRepeatDays: 3, ...(config.recommend ?? {}) };
  const out = {};
  for (const s of strategies) {
    const rows = [];
    for (let f = 1; f <= flats; f++) {
      const st = runFlat(s, dishes, settings, f, days);
      const per = MEMBERS.map((m) => mean(st.util[m]));
      const won = MEMBERS.map((m) => st.won[m][0] / Math.max(1, st.won[m][1]));
      rows.push({
        satisfaction: mean(per),
        worstOff: Math.min(...per),
        quiet: per[2],
        gap: Math.max(...per) - Math.min(...per),
        pollHit: st.hit[0] / st.hit[1],
        winGap: Math.max(...won) - Math.min(...won),
        noVote: mean(st.noVote),
        distinct30: new Set(st.eaten.slice(0, 30)).size,
        menuCovered: new Set(st.eaten).size / dishes.filter((d) => d.enabled !== false).length,
        backToBack: st.backToBack[0] / st.backToBack[1],
        repeat7: st.repeat7[0] / st.repeat7[1],
      });
    }
    out[s] = Object.fromEntries(Object.keys(rows[0]).map((k) => [k, mean(rows.map((r) => r[k]).filter((x) => !Number.isNaN(x)))]));
  }
  return out;
}

const LABELS = {
  satisfaction: 'How much people like what they eat (0-1)',
  worstOff: '...for the least happy roommate',
  quiet: '...for the one who rarely votes',
  gap: 'Gap between happiest and least happy (lower is fairer)',
  pollHit: 'Polls with something each person is glad to see',
  winGap: "Gap in how often each voter's pick wins (lower is fairer)",
  noVote: 'How much people like the default on no-vote nights',
  distinct30: 'Different dishes eaten in 30 days',
  menuCovered: 'Share of the menu eaten at least once',
  backToBack: 'Same kind of food two nights running (lower is better)',
  repeat7: 'Same dish again within a week (lower is better)',
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flats = 200, days = 90] = process.argv.slice(2).map(Number);
  const config = JSON.parse(readFileSync(process.env.CONFIG || 'config.example.json', 'utf8'));
  const res = compare({ flats, days, config });
  const names = Object.keys(res);
  console.log(`${flats} made-up flats x ${days} days (first ${WARMUP} days not measured), ${config.dishes.length} dishes\n`);
  names.forEach((n, i) => console.log(`  [${i + 1}] ${n}`));
  console.log(['\nMeasure'.padEnd(59), ...names.map((_, i) => `[${i + 1}]`.padStart(8))].join(''));
  for (const [key, label] of Object.entries(LABELS)) {
    const fmt = (v) =>
      ['pollHit', 'menuCovered', 'backToBack', 'repeat7'].includes(key)
        ? `${(100 * v).toFixed(1)}%`
        : v.toFixed(key === 'distinct30' ? 1 : 3);
    console.log([label.padEnd(58), ...names.map((n) => fmt(res[n][key]).padStart(8))].join(''));
  }
}
