// Finds something worth teasing about in past polls: streaks, repeats, comebacks.
// Returns ready-to-send lines; the caller adds at most one per message.

import { POOLS, pick, fill, ordinal, groupLabel } from './lines.js';
import { daysBetween } from './recommend.js';

const digitsOf = (jid) => jid.split('@')[0].split(':')[0];
const dayBefore = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

/** Leading run of `entries` (newest first, [date, ...]) on consecutive days ending yesterday. */
function consecutive(entries, date) {
  const run = [];
  let expect = dayBefore(date);
  for (const e of entries) {
    if (e[0] !== expect) break;
    run.push(e);
    expect = dayBefore(expect);
  }
  return run;
}

/**
 * A streak is worth a line when it reaches one of these lengths, not on every day after:
 * "hasn't voted in 3 days" is a joke, the same line again on days 4, 5 and 6 is nagging.
 */
const MILESTONES = new Set([3, 5, 7, 10, 14, 21, 30]);
const notable = (n) => MILESTONES.has(n);

/** { digits: picks[] } for a poll. */
const votesByMember = (poll) => Object.fromEntries(Object.entries(poll?.votes ?? {}).map(([jid, picks]) => [digitsOf(jid), picks]));

/**
 * state: bot state BEFORE today's result is added to history.
 * today: { date, poll, result, expected }
 * members: { digits: name }, dishes: config dishes (for groups)
 */
export function historyFacts(state, { date, poll, result, expected }, members, dishes) {
  const out = [];
  const say = (slot, vars) => out.push(fill(pick(POOLS[slot], date, slot), vars));
  // What the vote chose that night. A later !change (missing groceries) doesn't make anyone's pick "lose".
  const winnerOn = (d) => {
    const h = state.history.find((x) => x.date === d);
    return h?.changedFrom?.[0] ?? h?.dish ?? null;
  };
  const unread = (p, digits) =>
    Object.entries(p?.unreadable ?? {}).some(([k, v]) => digitsOf(k) === digits && (Array.isArray(v) ? v.length : v));
  const groupOf = (name) => dishes.find((x) => x.name === name)?.group;

  // Past days that had a real poll, newest first, cut to an unbroken run of days.
  // (A day without a poll, e.g. the bot was off, breaks every streak: nobody "didn't vote".)
  const past = consecutive(
    Object.entries(state.polls)
      .filter(
        ([d, p]) =>
          d < date &&
          p.id &&
          !p.lateStart && // a short poll isn't a fair day to hold against anyone
          state.history.some((h) => h.date === d && !['unannounced', 'no-dinner', 'no-dishes'].includes(h.reason)) &&
          !state.skipped?.[d],
      )
      .sort(([a], [b]) => (a < b ? 1 : -1)),
    date,
  );

  // --- about the dish ---
  if (result.dish) {
    if (result.reason === 'vote' && expected > 1 && (result.counts?.[result.dish] ?? 0) >= expected) say('unanimous', { n: expected });

    const recentWins = state.history.filter((h) => h.dish === result.dish && h.date < date && daysBetween(h.date, date) <= 14).length;
    if (recentWins >= 2) say('repeatWinner', { dish: result.dish, nth: ordinal(recentWins + 1) });

    const eaten = state.history
      .filter((h) => h.dish === result.dish && h.date < date)
      .map((h) => h.date)
      .sort();
    if (eaten.length) {
      const gap = daysBetween(eaten.at(-1), date);
      // "Long" depends on the menu: with 20 dishes, three weeks between repeats is normal.
      const menu = dishes.filter((d) => d.enabled !== false).length;
      if (gap >= Math.max(21, 2 * menu)) say('comeback', { dish: result.dish, n: gap });
    }

    // Only real "nobody voted" days count; days the bot missed are the bot's fault.
    if (result.reason === 'no-votes' && !(poll && Object.keys(poll.votes ?? {}).length)) {
      const prior = consecutive(
        [...state.history]
          .filter((h) => h.date < date)
          .sort((a, b) => (a.date < b.date ? 1 : -1))
          .map((h) => [h.date, h]),
        date,
      );
      let n = 1;
      for (const [, h] of prior) {
        if (h.reason !== 'no-votes') break;
        n++;
      }
      if (notable(n)) say('defaultStreak', { n });
    }
  }

  // --- about each person (only when we know names, and only on days with a poll) ---
  if (!poll?.id) return out;
  const today = votesByMember(poll);
  const skip = poll?.skipOption;
  for (const [digits, name] of Object.entries(members)) {
    const mineAll = today[digits] ?? []; // several dishes may be ticked
    const mine = mineAll[0];

    // Didn't vote today and before
    if (!mine) {
      // Not their fault if WhatsApp wouldn't show us their message, or the poll was late.
      if (unread(poll, digits) || poll.lateStart) continue;
      let n = 1;
      for (const [, p] of past) {
        if (votesByMember(p)[digits] || unread(p, digits)) break;
        n++;
      }
      if (notable(n)) say('missingStreak', { name, n });
      continue;
    }

    // Skipped a lot this week
    if (mine === skip) {
      const weekSkips = 1 + past.filter(([d, p]) => daysBetween(d, date) < 7 && votesByMember(p)[digits]?.[0] === p.skipOption).length;
      if (weekSkips === 3 || weekSkips === 5 || weekSkips === 7) say('skipStreak', { name, nth: ordinal(weekSkips) });
      continue;
    }

    // Their pick lost again
    // (with several ticked, it lost only if none of them won)
    if (result.dish && !mineAll.includes(result.dish)) {
      let n = 1;
      for (const [d, p] of past) {
        const theirs = votesByMember(p)[digits] ?? [];
        if (!theirs.length || theirs.includes(p.skipOption) || theirs.includes(winnerOn(d))) break;
        n++;
      }
      if (notable(n)) say('losingStreak', { name, n });
    }

    // Same kind of food day after day
    // (with several ticked: every one of them in that same group, today and each day before)
    const groups = new Set(mineAll.map(groupOf));
    const g = groups.size === 1 ? groupOf(mine) : null;
    if (g) {
      let n = 1;
      for (const [, p] of past) {
        const theirs = votesByMember(p)[digits] ?? [];
        if (!theirs.length || theirs.some((t) => groupOf(t) !== g)) break;
        n++;
      }
      if (notable(n)) say('groupStreak', { name, group: groupLabel(g), n });
    }
  }

  return out;
}
