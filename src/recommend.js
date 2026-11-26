// Picks tonight's poll options and the fallback dish, and decides the winner.
// Pure functions: no clock, no I/O, so they can be tested and simulated.

const NEVER_SERVED_DAYS = 30;
const OFFER_LOOKBACK_DAYS = 7;
const OFFER_PENALTY = 3; // per recent poll a dish was in but didn't win
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function weekdayOf(date) {
  return WEEKDAYS[new Date(date + 'T00:00:00Z').getUTCDay()];
}

/** Small deterministic PRNG so the same date always gives the same poll. */
function seededRandom(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Days since each dish was last eaten (history entries are {date, dish}). */
export function daysSinceServed(dishName, history, today) {
  let last = null;
  for (const h of history) {
    if (h.dish === dishName && h.date < today && (!last || h.date > last)) last = h.date;
  }
  return last ? daysBetween(last, today) : NEVER_SERVED_DAYS;
}

/** Does a rule token ("chicken", "heavy", part of a dish name) apply to this dish? */
export function matches(dish, token) {
  const t = String(token).toLowerCase();
  return (
    [dish.group, ...(dish.tags ?? [])].filter(Boolean).some((x) => String(x).toLowerCase() === t) || dish.name.toLowerCase().includes(t)
  );
}

/** dayRules / calendar entries that apply on `today`. */
export function rulesFor(today, { dayRules = {}, calendar = [] } = {}) {
  const on = (c) => (c.date ? c.date === today : c.from && c.to ? c.from <= today && today <= c.to : false);
  return [dayRules?.[weekdayOf(today)], ...(calendar ?? []).filter(on)].filter(Boolean);
}

/**
 * May this dish be cooked today? Per dish: enabled, notOn / onlyOn weekdays, months (1-12).
 * Per flat (settings): dayRules { tue: { avoid: ["chicken"] } } and calendar
 * [{ date | from+to, avoid: [...], only: [...] }] for fasts and festivals. Nothing is
 * assumed: with no rules configured, every enabled dish is allowed every day.
 */
export function allowedToday(dish, today, settings = {}) {
  if (dish.enabled === false) return false;
  const day = weekdayOf(today);
  const days = (xs) => xs.map((d) => String(d).toLowerCase().slice(0, 3));
  if (dish.notOn && days(dish.notOn).includes(day)) return false;
  if (dish.onlyOn && !days(dish.onlyOn).includes(day)) return false;
  if (dish.months && !dish.months.map(Number).includes(Number(today.slice(5, 7)))) return false;
  for (const rule of rulesFor(today, settings)) {
    if (rule.avoid?.some((t) => matches(dish, t))) return false;
    if (rule.only && !rule.only.some((t) => matches(dish, t))) return false;
  }
  return true;
}

/**
 * Returns { options: string[], fallback: string }.
 * - Dishes eaten in the last `noRepeatDays` are left out (relaxed if too few remain).
 * - The fallback is the most overdue dish and is always one of the options.
 * - The other options are a weighted random draw that prefers dishes you haven't had
 *   for a while and groups not already in the poll, so you don't get four dals.
 * - A dish that was offered in recent polls and lost ranks lower, so the same
 *   unloved dish doesn't show up every day. `offered` is [{date, options}].
 */
export function pickOptions(dishes, history, today, settings = {}, offered = []) {
  const { optionsPerPoll = 4, noRepeatDays = 3 } = settings ?? {};
  const rand = seededRandom(today);
  const allowed = dishes.filter((d) => allowedToday(d, today, settings ?? {}));
  if (allowed.length === 0) throw new Error(`No dishes allowed on ${today} (check notOn/onlyOn/enabled)`);

  const scored = allowed.map((d) => {
    const since = daysSinceServed(d.name, history, today);
    const lostRecently = offered.filter(
      (o) =>
        o.date < today &&
        daysBetween(o.date, today) <= OFFER_LOOKBACK_DAYS &&
        o.options?.includes(d.name) &&
        !history.some((h) => h.date === o.date && h.dish === d.name),
    ).length;
    // jitter breaks strict rotation
    return { dish: d, since, lost: lostRecently, score: since - lostRecently * OFFER_PENALTY + rand() * 1.5 };
  });

  // Relax the no-repeat window until there are enough candidates.
  let window = noRepeatDays;
  let candidates = scored.filter((s) => s.since > window);
  while (candidates.length < Math.min(optionsPerPoll, scored.length) && window > 0) {
    window -= 1;
    candidates = scored.filter((s) => s.since > window);
  }
  if (candidates.length === 0) candidates = scored;

  // Fallback: the most overdue dish (predictable, so "no votes" is never a surprise).
  candidates.sort((a, b) => b.score - a.score);
  const fallback = candidates[0];
  const chosen = [fallback];
  const groupsUsed = new Set([fallback.dish.group]);

  // Other slots: weighted random. The longer since you ate it, the likelier it shows
  // (capped at 2 weeks so nothing dominates); recent losers are much less likely.
  const weight = (c) => Math.max(0.5, Math.min(c.since, 14) - c.lost * OFFER_PENALTY) ** 2;
  const draw = (pool) => {
    const total = pool.reduce((t, c) => t + weight(c), 0);
    let r = rand() * total;
    for (const c of pool) if ((r -= weight(c)) <= 0) return c;
    return pool[pool.length - 1];
  };
  while (chosen.length < Math.min(optionsPerPoll, candidates.length)) {
    const rest = candidates.filter((c) => !chosen.includes(c));
    const newGroup = rest.filter((c) => !c.dish.group || !groupsUsed.has(c.dish.group));
    const pick = draw(newGroup.length ? newGroup : rest);
    chosen.push(pick);
    groupsUsed.add(pick.dish.group);
  }

  // Shuffle display order so the default isn't always the first option.
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }

  return { options: chosen.map((c) => c.dish.name), fallback: fallback.dish.name };
}

/**
 * votes: { voterId: [optionName, ...] }
 * Returns { dish, reason, counts, tied } where reason is one of
 * 'vote' | 'tie' | 'no-votes' | 'skipped-poll' (no poll was posted).
 * tieBreak:
 *   'among-tied' (default) - pick from the tied dishes: the fallback if tied, else the most overdue.
 *   'fallback'             - any tie means the fallback dish, as in the original idea.
 */
export function decide({ options, fallback, votes = {} }, history, today, { tieBreak = 'among-tied', owed = null } = {}) {
  const counts = Object.fromEntries(options.map((o) => [o, 0]));
  for (const picks of Object.values(votes)) {
    for (const p of picks) if (p in counts) counts[p] += 1;
  }
  const max = Math.max(0, ...Object.values(counts));
  if (max === 0) return { dish: fallback, reason: 'no-votes', counts, tied: [] };

  const top = options.filter((o) => counts[o] === max);
  if (top.length === 1) return { dish: top[0], reason: 'vote', counts, tied: [] };

  // 'fair': the tie goes to the dish picked by whoever has been outvoted most lately.
  // `owed` is that voter's id (worked out by the caller from history), or null if nobody stands out.
  if (tieBreak === 'fair' && owed && votes[owed]) {
    const theirs = votes[owed].find((p) => top.includes(p));
    if (theirs) return { dish: theirs, reason: 'tie', counts, tied: top, tieBy: 'fair', owed };
  }
  if (tieBreak === 'fallback' || top.includes(fallback)) {
    return { dish: fallback, reason: 'tie', counts, tied: top, tieBy: 'fallback' };
  }
  // Most overdue of the tied dishes; if they're all equally overdue (e.g. none eaten yet),
  // it's honestly a coin flip, seeded by date so a restart doesn't change the answer.
  const since = Object.fromEntries(top.map((o) => [o, daysSinceServed(o, history, today)]));
  const best = Math.max(...Object.values(since));
  const leaders = top.filter((o) => since[o] === best);
  if (leaders.length === 1) return { dish: leaders[0], reason: 'tie', counts, tied: top, tieBy: 'overdue' };
  const coin = leaders[Math.floor(seededRandom(today + '|tie')() * leaders.length)];
  return { dish: coin, reason: 'tie', counts, tied: top, tieBy: 'coin' };
}
