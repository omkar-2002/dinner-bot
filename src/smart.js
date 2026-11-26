// The "smart" way to choose tonight's poll options. Pure functions: history in, options out.
//
// Every option has a job, and the bot can say what it is (see `why`):
//   fresh      the dish you've gone longest without. It is also the default if nobody votes.
//   favourite  the dish the people eating tonight are most likely to want.
//   fair       something for whoever has been outvoted most lately.
//   want       a dish someone asked for with !want.
// Tastes are learned only from the flat's own votes; nothing leaves the machine.
// Same date + same history = same poll, so a restart never reshuffles.

import { daysBetween, allowedToday, matches, rulesFor } from './recommend.js';

const NEVER = 60; // days "since" for a dish never eaten
const HALF_LIFE_TASTE = 45; // days: tastes drift, old votes count for less
const HALF_LIFE_FAIR = 5; // days: being outvoted last night matters more than last week
const FAIR_WINDOW = 14;
const DEBT_THRESHOLD = 0.15; // how far below the flat's average win rate before someone counts as "outvoted lately"

const WEIGHTS = {
  appeal: 1.0, // how much the people eating tonight like it
  recency: 0.5, // longer since eaten = better
  fatigue: 0.45, // same kind of food as the last few nights = worse
  lost: 0.25, // offered this week and nobody picked it = worse
  explore: 0.2, // rarely offered = worth a try
  day: 0.35, // matches a "prefer" rule for today (Sunday specials, festivals)
  week: 0.3, // eaten within the last week = worse (on top of the hard noRepeatDays rule)
};

function seeded(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const decay = (ageDays, halfLife) => 0.5 ** (Math.max(0, ageDays) / halfLife);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const tagsOf = (dish) => [dish.group, ...(dish.tags ?? [])].filter(Boolean).map((t) => String(t).toLowerCase());
/** Today's "prefer" tokens and note from dayRules / calendar (the "avoid" side is in allowedToday). */
export function preferredToday(today, settings = {}) {
  const rules = rulesFor(today, settings);
  return {
    prefer: rules.flatMap((r) => r.prefer ?? []),
    note:
      rules
        .map((r) => r.note)
        .filter(Boolean)
        .at(-1) ?? null,
  };
}

/**
 * What the flat's own votes say. history entries: { date, dish, options?, picks?, changedFrom? }
 * where picks = { memberId: dishName | 'SKIP' } (only days with a poll have options/picks).
 * Returns:
 *   appeal(member, dishName)  0..1, 0.5 = no evidence either way
 *   debt[member]              > 0 = outvoted more than the others lately
 *   offers(dishName)          how often it's been offered (decayed)
 *   lost(dishName)            times offered in the last 7 days without winning
 *   since(dishName)           days since eaten (NEVER if never)
 */
export function learn(history, dishes, today, members = []) {
  const groupOf = Object.fromEntries(dishes.map((d) => [d.name, d.group ?? d.name]));
  const zero = () => Object.create(null);
  const exp = {},
    got = {},
    expG = {},
    gotG = {}; // per member: expected vs actual picks, by dish and by group
  for (const m of members) [exp[m], got[m], expG[m], gotG[m]] = [zero(), zero(), zero(), zero()];
  const offered = zero();
  const lost = zero();
  const last = zero();
  const sat = Object.fromEntries(members.map((m) => [m, { sum: 0, weight: 0 }]));
  const add = (box, key, v) => (box[key] = (box[key] ?? 0) + v);

  for (const h of history) {
    if (!(h.date < today)) continue;
    const age = daysBetween(h.date, today);
    const winner = h.changedFrom?.[0] ?? h.dish; // what the vote chose, before any !change
    if (h.dish && (!last[h.dish] || h.date > last[h.dish])) last[h.dish] = h.date;
    const options = h.options ?? [];
    const w = decay(age, HALF_LIFE_TASTE);
    for (const o of options) {
      add(offered, o, w);
      if (age <= 7 && o !== winner && o !== h.dish) add(lost, o, 1);
    }
    for (const m of members) {
      const p = h.picks?.[m];
      if (p && p !== 'SKIP' && options.includes(p)) {
        for (const o of options) {
          add(exp[m], o, w / options.length);
          add(expG[m], groupOf[o] ?? o, w / options.length);
        }
        add(got[m], p, w);
        add(gotG[m], groupOf[p] ?? p, w);
      }
      // Did the vote go their way? Only nights they actually voted for a dish count: someone
      // who didn't vote wasn't outvoted, and a skipper wasn't eating.
      if (winner && p && p !== 'SKIP' && age <= FAIR_WINDOW) {
        const wf = decay(age, HALF_LIFE_FAIR);
        sat[m].sum += wf * (p === winner ? 1 : 0);
        sat[m].weight += wf;
      }
    }
  }

  const lift = (m, name) => {
    if (!exp[m]) return 1;
    const g = groupOf[name] ?? name;
    const groupLift = ((gotG[m][g] ?? 0) + 1.0) / ((expG[m][g] ?? 0) + 1.0);
    return ((got[m][name] ?? 0) + 0.7 * groupLift) / ((exp[m][name] ?? 0) + 0.7);
  };
  const appeal = (m, name) => {
    const l = lift(m, name);
    return l / (l + 1);
  };
  // debt > 0: of the nights they voted lately, their pick won less often than the flat's average.
  // (At least two recent votes: one lost vote is not a pattern.)
  const voted = members.filter((m) => sat[m].weight >= 1.2);
  const score = Object.fromEntries(voted.map((m) => [m, sat[m].sum / sat[m].weight]));
  const mean = voted.length ? voted.reduce((t, m) => t + score[m], 0) / voted.length : 0;
  const debt = Object.fromEntries(members.map((m) => [m, m in score ? mean - score[m] : 0]));

  return {
    appeal,
    /** How much evidence there is about this member and this dish's group (expected picks). */
    evidence: (m, name) => expG[m]?.[groupOf[name] ?? name] ?? 0,
    debt,
    offers: (name) => offered[name] ?? 0,
    lost: (name) => lost[name] ?? 0,
    since: (name) => (last[name] ? daysBetween(last[name], today) : NEVER),
  };
}

/** Who has been outvoted most lately (among `voters`), or null if nobody stands out. For fair tie-breaks. */
export function mostOwed(history, dishes, today, members, voters = members) {
  const { debt } = learn(history, dishes, today, members);
  const owed = voters.filter((m) => debt[m] > DEBT_THRESHOLD).sort((a, b) => debt[b] - debt[a])[0];
  return owed ?? null;
}

/**
 * ctx: {
 *   dishes, history, today,
 *   settings: { optionsPerPoll, noRepeatDays, defaultRule: 'overdue'|'favourite', dayRules, calendar },
 *   members: [id],        // who lives here (ids as used in history picks)
 *   away: [id],           // already said they're out tonight
 *   wants: [{ who, dish }]  // explicit requests, most deserving first
 * }
 * Returns { options, fallback, why: { dish: { role, since, who?, fans?, note? } } }.
 */
export function recommendSmart({ dishes, history, today, settings = {}, members = [], away = [], wants = [] }) {
  const { optionsPerPoll = 3, noRepeatDays = 3, defaultRule = 'overdue' } = settings;
  const W = { ...WEIGHTS, ...(settings.weights ?? {}) };
  const rand = seeded(`${today}|smart`);
  const allowed = dishes.filter((d) => allowedToday(d, today, settings));
  if (allowed.length === 0) throw new Error(`No dishes allowed on ${today} (check notOn/onlyOn/enabled/dayRules)`);

  const model = learn(history, dishes, today, members);
  const present = members.filter((m) => !away.includes(m));
  const voice = Object.fromEntries(present.map((m) => [m, clamp(1 + 1.5 * model.debt[m], 0.5, 1.75)]));
  const voiceTotal = present.reduce((t, m) => t + voice[m], 0);
  const flatAppeal = (name) => (present.length ? present.reduce((t, m) => t + voice[m] * model.appeal(m, name), 0) / voiceTotal : 0.5);

  // What was eaten on the last few nights, newest first, for "not the same kind again".
  const recent = history
    .filter((h) => h.dish && h.date < today && daysBetween(h.date, today) <= 4)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 3)
    .map((h) => dishes.find((d) => d.name === h.dish) ?? { name: h.dish });
  const fatigue = (dish) => {
    let f = 0;
    recent.forEach((r, i) => {
      if (r.group && r.group === dish.group) f += [1, 0.5, 0.25][i];
    });
    const heavy = (d) => tagsOf(d).includes('heavy');
    if (recent[0] && heavy(recent[0]) && heavy(dish)) f += 0.5;
    return f;
  };
  const { prefer, note } = preferredToday(today, settings);
  const preferred = (dish) => prefer.some((t) => matches(dish, t));

  const scored = allowed.map((dish) => {
    const since = model.since(dish.name);
    const a = flatAppeal(dish.name);
    const parts = {
      appeal: a,
      recency: Math.min(since, 21) / 21,
      fatigue: fatigue(dish),
      lost: Math.min(model.lost(dish.name), 3) / 3,
      explore: 1 / Math.sqrt(1 + model.offers(dish.name)),
      day: preferred(dish) ? 1 : 0,
    };
    const jitter = rand() * 0.04;
    const overall =
      W.appeal * parts.appeal +
      W.recency * parts.recency -
      W.fatigue * parts.fatigue -
      W.lost * parts.lost +
      W.explore * parts.explore +
      W.day * parts.day -
      W.week * (since <= 7 ? 1 : 0) +
      jitter;
    // "Most overdue", but not a dish the flat has clearly shown it doesn't want.
    const overdue =
      Math.min(since, NEVER) / 30 + 0.3 * parts.explore - 0.6 * parts.fatigue - 0.25 * parts.lost - 1.2 * Math.max(0, 0.42 - a) + jitter;
    return { dish, since, appeal: a, parts, overall, overdue };
  });

  // No repeats within noRepeatDays; relax only if the menu is too short.
  let window = noRepeatDays;
  let pool = scored.filter((s) => s.since > window);
  while (pool.length < Math.min(optionsPerPoll, scored.length) && window > 0) {
    window -= 1;
    pool = scored.filter((s) => s.since > window);
  }
  if (pool.length === 0) pool = scored;

  const chosen = [];
  const why = {};
  const groups = new Set();
  const take = (c, reason) => {
    chosen.push(c);
    groups.add(c.dish.group ?? c.dish.name);
    why[c.dish.name] = { since: c.since >= NEVER ? null : c.since, ...(preferred(c.dish) && note ? { note } : {}), ...reason };
  };
  const best = (by, { fresh = true } = {}) => {
    const rest = pool.filter((c) => !chosen.includes(c));
    const other = rest.filter((c) => !groups.has(c.dish.group ?? c.dish.name));
    const from = fresh && other.length ? other : rest;
    return from.reduce((top, c) => (top === null || by(c) > by(top) ? c : top), null);
  };
  const size = Math.min(optionsPerPoll, pool.length);
  const fans = (name) => present.filter((m) => model.appeal(m, name) >= 0.6 && model.evidence(m, name) >= 0.5);

  // 1. fresh: the most overdue dish.
  take(
    best((c) => c.overdue, { fresh: false }),
    { role: 'fresh' },
  );

  // 2. wants: at most one per poll (the others wait their turn), never yesterday's dinner again.
  const want = wants.map((w) => ({ ...w, c: pool.find((c) => c.dish.name === w.dish) })).find((w) => w.c && !chosen.includes(w.c));
  if (want && chosen.length < size) take(want.c, { role: 'want', who: want.who });

  // 3. favourite: best all-round for the people eating tonight.
  if (chosen.length < size) {
    const c = best((x) => x.overall);
    take(c, { role: 'favourite', fans: fans(c.dish.name) });
  }

  // 4. fair: something for whoever has been outvoted most lately.
  if (chosen.length < size) {
    const owed = present.filter((m) => model.debt[m] > DEBT_THRESHOLD).sort((a, b) => model.debt[b] - model.debt[a])[0];
    if (owed && !(want && want.who === owed)) {
      const c = best((x) => 0.75 * model.appeal(owed, x.dish.name) + 0.25 * x.overall);
      take(c, { role: 'fair', who: owed, likes: model.appeal(owed, c.dish.name) >= 0.55 });
    }
  }

  // 5. anything left: next best overall, different kinds of food first.
  while (chosen.length < size) {
    const c = best((x) => x.overall);
    take(c, { role: 'favourite', fans: fans(c.dish.name) });
  }

  const fallback = (defaultRule === 'favourite' ? [...chosen].sort((a, b) => b.overall - a.overall)[0] : chosen[0]).dish.name;

  // Shuffle the display order so the default isn't always first.
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }
  return { options: chosen.map((c) => c.dish.name), fallback, why };
}
