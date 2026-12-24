// The daily routine: post the poll, collect votes, decide, tell the group and the cook.
// Talks to WhatsApp only through the `chat` object, so a fake can stand in for tests.

import { randomBytes } from 'node:crypto';
import { pickOptions, decide, daysSinceServed, allowedToday, weekdayOf, matches } from './recommend.js';
import { recommendSmart, mostOwed } from './smart.js';
import { dueAction, isLate, toMinutes, MIN_POLL_MINUTES, offDateUntil } from './schedule.js';
import * as text from './messages.js';
import { historyFacts } from './facts.js';

const REMIND_MINUTES = 5; // tag non-voters this long before the poll closes (schedule.remindMinutesBefore)
const MIN_REMIND_MINUTES = 2; // with less time than this left, a nudge is just noise
const POLL_RETRY_MS = 3 * 60 * 1000; // after a failed poll send, wait before trying again (it may have gone through)
const LATE_POLL_MINUTES = 10; // a poll posted this long after pollAt gave people less time: nobody gets teased
const MAX_SHUFFLES = 2; // !shuffle this many times a night; each one puts another poll in the group
const STALE_RESULT_MINUTES = 120; // this long after the deadline, dinner has been sorted without the bot

/**
 * chat: { sendPoll(jid, title, options, secret, id?) -> {id, message}, sendText(jid, text),
 *         newPollId?() -> a message id to send the next poll under }
 * groupJid: WhatsApp group id, or a function returning it. cookJid may be null.
 */
export function createDinner({ config, state, save, chat, groupJid, cookJid, log = console.log, pollRetryMs = POLL_RETRY_MS }) {
  const settings = config.recommend ?? {};
  const group = () => (typeof groupJid === 'function' ? groupJid() : groupJid);
  // Every poll so far, with what !shuffle took off it that day (those were turned down too).
  const offered = () =>
    Object.entries(state.polls).map(([date, p]) => ({ date, options: p.options, tried: state.shuffles?.[date]?.tried ?? [] }));
  state.names ??= {};
  state.preSkips ??= {};
  state.aliases ??= {}; // private "@lid" id -> phone-number id, learned from messages that carry both
  // A poll that was still being sent when the process died never reached the group (or we
  // can't know its id). Forget the placeholder so the day gets its poll after a restart.
  for (const [d, p] of Object.entries(state.polls)) if (!p.id) delete state.polls[d];
  // Poll sends that threw. A "failed" send can still have reached the group, so the id and
  // secret of each are kept: votes on such a poll must count, not vanish.
  state.attempts ??= {};
  state.shuffles ??= {}; // date -> { n, tried: dishes already offered that day }, see !shuffle
  state.wants ??= {}; // member digits -> { dish, askedOn }: explicit requests (!want)
  // Older history has no record of what was offered or who picked what; the smart
  // recommender learns from that, so fill it in from the polls we still have.
  for (const h of state.history) {
    const p = state.polls[h.date];
    if (!h.options && p?.id) Object.assign(h, ballot(p, h.dish));
  }

  // --- who's who ---
  // config.members: { "phone digits": "Name" } (name may be "" = learn it from WhatsApp).
  const members = () => config.members ?? {};
  const digitsOf = (jid) => jid.split('@')[0].split(':')[0];
  const nameOf = (digits) => members()[digits] || state.names[digits] || null;
  const expectedVoters = () => Object.keys(members()).length || config.expectedVoters || 3;
  /**
   * config.noVote: members (name or number) who are away for now. Their pick of a dish
   * doesn't count, the cook doesn't cook for them, the poll doesn't wait for them, the
   * reminder doesn't tag them, and nobody is told they didn't vote.
   */
  const noVote = () => {
    const out = new Set();
    for (const who of config.noVote ?? []) {
      const w = String(who).trim().toLowerCase();
      for (const [d, name] of Object.entries(members())) if (d === w || String(name).toLowerCase() === w) out.add(d);
    }
    return out;
  };
  /** Members whose vote decides and who are cooked for: everyone listed, minus noVote. */
  const voters = () => Object.keys(members()).filter((d) => !noVote().has(d));
  /** How many the cook cooks for when nobody skips. A noVote member is away: not counted. */
  const eaters = () => (Object.keys(members()).length ? voters().length : expectedVoters());
  /** Skippers who were going to be cooked for (a noVote member's Skip changes nothing). */
  const counted = (skippers) => skippers.filter((v) => !noVote().has(digitsOf(v)));
  /** digits -> name, for members whose name we know. */
  const namedMembers = () =>
    Object.fromEntries(
      Object.keys(members())
        .map((d) => [d, nameOf(d)])
        .filter(([, n]) => n),
    );

  /**
   * Has everyone answered (a dish or Skip)? With members listed, that means every
   * member, so a guest's vote can't close the poll early. Voters we only see by
   * WhatsApp's private "@lid" id can't be matched, so then we fall back to counting.
   */
  const allVoted = (poll) => {
    const muted = noVote();
    const ballots = Object.keys(poll?.votes ?? {}).filter((v) => !muted.has(digitsOf(v)));
    const known = voters();
    if (!Object.keys(members()).length) return ballots.length >= expectedVoters();
    const voted = new Set(ballots.map(digitsOf));
    if (known.every((d) => voted.has(d))) return true;
    const unmatched = ballots.filter((v) => !known.includes(digitsOf(v)));
    return unmatched.length > 0 && unmatched.every((v) => v.endsWith('@lid')) && ballots.length >= known.length;
  };
  /** A weekday the cook doesn't come (schedule.offDays): no poll, no nudge, no result, no cook message. */
  const offDays = () => (config.schedule.offDays ?? []).map((d) => String(d).toLowerCase().slice(0, 3));
  const isOffDay = (date) => offDays().includes(weekdayOf(date)) || !!offDateUntil(config.schedule, date);
  const skipOption = () => config.skipOption || '🙅 Skip (not eating)';
  /** Voter ids who picked Skip, one per person; with members listed, only members count. */
  const skippersOf = (poll) => {
    const seen = new Set();
    const known = Object.keys(members());
    return Object.entries(poll?.votes ?? {})
      .filter(([, picks]) => poll.skipOption && picks.includes(poll.skipOption))
      .map(([voter]) => voter)
      .filter((v) => {
        const d = digitsOf(v);
        if (seen.has(d) || (known.length && !known.includes(d) && !v.endsWith('@lid'))) return false;
        seen.add(d);
        return true;
      });
  };
  /** Is nobody eating? Every member skipped (or, without a member list, enough skips). A noVote member is away anyway. */
  const everyoneSkipped = (skippers) => {
    const known = voters();
    if (!known.length) return skippers.length >= expectedVoters();
    const d = new Set(skippers.map(digitsOf));
    return known.every((k) => d.has(k)) || (skippers.length >= known.length && skippers.some((v) => v.endsWith('@lid')));
  };
  /** Members who said !skip before the poll existed. */
  const preSkippers = (date) => Object.keys(state.preSkips[date] ?? {});

  /** Names (or counts, when a name isn't known) for the result message. */
  function people(poll, dish) {
    const votes = poll?.votes ?? {};
    const voted = new Set(Object.keys(votes).map(digitsOf));
    const winners = Object.entries(votes)
      .filter(([, picks]) => picks.includes(dish))
      .map(([v]) => nameOf(digitsOf(v)));
    const unreadable = new Set(
      Object.entries(poll?.unreadable ?? {})
        .filter(([, v]) => isUnread(v))
        .map(([k]) => digitsOf(k)),
    );
    const missing = voters()
      .filter((d) => !voted.has(d) && !unreadable.has(d))
      .map(nameOf);
    const unreadableNames = [...unreadable].filter((d) => !voted.has(d)).map((d) => nameOf(d) ?? 'someone');
    // They voted, then sent something I couldn't read: maybe a change of vote.
    const unreadableAfter = [...unreadable].filter((d) => voted.has(d)).map((d) => nameOf(d) ?? 'someone');
    // Voters we couldn't match to a member (private @lid ids) are still people who voted.
    // A guest (known phone number, not a member) is nobody's missing vote.
    const unmatched = Object.keys(votes).filter((v) => v.endsWith('@lid') && !(digitsOf(v) in members())).length;
    const missingCount = Object.keys(members()).length ? Math.max(0, missing.length - unmatched) : 0;
    const skippers = skippersOf(poll).map((v) => nameOf(digitsOf(v)));
    return {
      names: winners.every(Boolean) ? winners : [],
      missing: missing.every(Boolean) && missingCount === missing.length ? missing : [],
      missingCount,
      skipNames: skippers.every(Boolean) ? skippers : [],
      skipCount: skippers.length,
      unreadable: unreadableNames,
      unreadableAfter,
    };
  }

  // --- choosing tonight's options ---
  /** What a poll offered and what each member picked, in the form kept in history. */
  function ballot(poll, dish) {
    const known = config.members ?? {};
    const picks = {};
    for (const [voter, chosen] of Object.entries(poll.votes ?? {})) {
      const d = voter.split('@')[0].split(':')[0];
      // Several dishes ticked: remember the one that won if it was among them, else the first.
      const pick = dish && chosen?.includes(dish) ? dish : chosen?.[0];
      if (d in known && pick) picks[d] = pick === poll.skipOption ? 'SKIP' : pick;
    }
    return { options: poll.options, fallback: poll.fallback, picks };
  }
  /** { options, fallback, why? } for `date`. settings.strategy: 'classic' (default) or 'smart'. */
  function suggest(date) {
    // After a !shuffle, what was offered earlier today is off the table.
    const tried = new Set(state.shuffles[date]?.tried ?? []);
    const dishes = tried.size ? config.dishes.filter((d) => !tried.has(d.name)) : config.dishes;
    if (settings.strategy !== 'smart') return pickOptions(dishes, state.history, date, settings, offered());
    const wants = Object.entries(state.wants)
      .filter(([, w]) => daysSinceAsked(w, date) <= 7)
      .sort(([, a], [, b]) => (a.askedOn < b.askedOn ? -1 : 1))
      .map(([who, w]) => ({ who, dish: w.dish }));
    return recommendSmart({
      dishes,
      history: state.history,
      today: date,
      settings,
      members: Object.keys(members()),
      away: preSkippers(date).map(digitsOf),
      wants,
    });
  }
  /** For tieBreak 'fair': the voter (their id in poll.votes) who has been outvoted most lately, or null. */
  function owedVoter(poll, date) {
    if (settings.tieBreak !== 'fair') return null;
    const byDigits = Object.fromEntries(Object.keys(poll.votes ?? {}).map((v) => [digitsOf(v), v]));
    const picked = voters().filter((d) => byDigits[d] && !poll.votes[byDigits[d]].includes(poll.skipOption));
    const owed = mostOwed(state.history, config.dishes, date, voters(), picked);
    return owed ? byDigits[owed] : null;
  }
  const daysSinceAsked = (w, date) => Math.round((Date.parse(date) - Date.parse(w.askedOn)) / 86400000);

  // --- one person, one id ---
  const isUnread = (v) => (Array.isArray(v) ? v.length > 0 : !!v);
  /**
   * WhatsApp may show the same person by phone number in one message and by a private
   * "@lid" id in the next. When a message carries both, remember the pair and fold anything
   * already recorded under the LID into the phone-number id, so nobody is counted twice.
   */
  function sameWho(id, aliases = []) {
    if (!id) return id;
    const pn = [id, ...aliases].find((j) => j?.endsWith('@s.whatsapp.net'));
    if (pn) {
      for (const lid of [id, ...aliases].filter((j) => j?.endsWith('@lid'))) {
        if (state.aliases[lid] === pn) continue;
        state.aliases[lid] = pn;
        for (const poll of Object.values(state.polls)) {
          if (poll.decided) continue;
          for (const field of ['votes', 'voteAt', 'unreadable']) {
            const box = poll[field];
            if (!box || !(lid in box)) continue;
            const newer = field !== 'votes' || !(pn in box) || (poll.voteAt?.[lid] ?? 0) > (poll.voteAt?.[pn] ?? 0);
            if (newer && !(field === 'voteAt' && (box[pn] ?? 0) > box[lid])) box[pn] = box[lid];
            delete box[lid];
          }
        }
        for (const day of Object.values(state.preSkips)) {
          if (day[lid]) {
            day[pn] = true;
            delete day[lid];
          }
        }
      }
      return pn;
    }
    return state.aliases[id] ?? id;
  }

  // --- posting ---
  let lastPollFailure = 0;

  async function postPoll(date, clock) {
    if (Date.now() - lastPollFailure < pollRetryMs) return; // a "failed" send may have gone through
    if (everyoneSkipped(preSkippers(date))) {
      await decideDinner(date, { clock }); // nobody's eating: say so, no poll
      return;
    }
    // A send that threw earlier today may have reached the group. Offer the same dishes
    // again, so a vote on either poll means the same thing.
    const prior = state.attempts[date] ?? [];
    let picked = prior[0];
    if (!picked) {
      try {
        picked = suggest(date);
      } catch (err) {
        await noDishesToday(date, err);
        return;
      }
    }
    const { options, fallback, why } = picked;
    const lateStart = !!clock && clock.minutes > toMinutes(config.schedule.pollAt) + LATE_POLL_MINUTES;
    const secret = randomBytes(32);
    const skip = picked.skipOption ?? skipOption();
    // Choose the message id ourselves, so a send that throws still leaves us knowing it.
    const id = chat.newPollId?.() ?? null;
    // Mark first so a slow send can't be posted twice by the next tick.
    state.polls[date] = { id: null, options, fallback, skipOption: skip, votes: {}, posting: true };
    let sent;
    try {
      sent = await chat.sendPoll(group(), text.pollTitle({ fallback }, config.schedule), [...options, skip], secret, id);
    } catch (err) {
      delete state.polls[date];
      lastPollFailure = Date.now();
      if (id) {
        state.attempts = { [date]: [...prior, { id, secret, options, fallback, skipOption: skip, why, lateStart }] };
        trySave();
      }
      log(`[${date}] poll send failed, retrying in a few minutes: ${err.message}`);
      return;
    }
    // Sent. From here on the poll exists, even if saving to disk fails.
    openPoll(date, { id: sent.id, message: sent.message, secret, options, fallback, skipOption: skip, why, lateStart }, prior);
    log(`[${date}] poll posted: ${options.join(' | ')} (fallback ${fallback})`);
    trySave();
  }

  /** Makes `p` the day's poll. `others`: earlier sends that threw but may be in the group too. */
  function openPoll(date, p, others = []) {
    const votes = {};
    for (const voter of Object.keys(state.preSkips[date] ?? {})) votes[voter] = [p.skipOption];
    const poll = { id: p.id, secret: p.secret, options: p.options, fallback: p.fallback, skipOption: p.skipOption, votes };
    if (p.message) poll.message = p.message;
    if (p.lateStart) poll.lateStart = true;
    if (p.why) poll.why = p.why;
    if (others.length) poll.also = others.map((a) => ({ id: a.id, secret: a.secret }));
    state.polls[date] = poll;
    delete state.attempts[date];
    // A !want is granted once it has been offered.
    for (const [who, w] of Object.entries(state.wants)) if (p.options.includes(w.dish)) delete state.wants[who];
    return poll;
  }

  /**
   * The day and poll a WhatsApp poll id belongs to, or null. The id may be the day's poll,
   * an earlier send of it that "failed" (poll.also), or a failed send with no poll after
   * it yet: a vote on that one proves it reached the group, so it becomes the day's poll.
   */
  function pollById(pollId) {
    if (!pollId) return null;
    for (const [date, poll] of Object.entries(state.polls)) {
      if (poll.id === pollId) return { date, poll, secret: poll.secret };
      const other = poll.also?.find((a) => a.id === pollId);
      if (other) return { date, poll, secret: other.secret, other: true };
    }
    for (const [date, tries] of Object.entries(state.attempts)) {
      const hit = tries.find((a) => a.id === pollId);
      if (!hit || state.polls[date] || state.history.some((h) => h.date === date)) continue;
      log(`[${date}] the poll whose send "failed" did reach the group (someone voted on it); using it`);
      const poll = openPoll(
        date,
        hit,
        tries.filter((a) => a !== hit),
      );
      trySave();
      return { date, poll, secret: hit.secret };
    }
    return null;
  }

  /** Nothing on the list may be cooked today (notOn / onlyOn / enabled): say so once, no poll. */
  async function noDishesToday(date, err) {
    if (state.history.some((h) => h.date === date)) return;
    log(`[${date}] ${err.message}`);
    const entry = {
      date,
      dish: null,
      reason: 'no-dishes',
      counts: {},
      groupText: text.noDishes(weekdayOf(date)),
      announced: false,
      cookText: null,
      cookSent: false,
    };
    state.history.push(entry);
    trySave();
    await flush(entry);
  }

  function trySave() {
    try {
      save();
    } catch (err) {
      log(`⚠️ could not save state (disk full?): ${err.message}`);
    }
  }

  // --- !shuffle ---
  const shuffling = new Set(); // one shuffle per day at a time

  /**
   * Swaps today's options for a different set. Before the poll goes out that is silent;
   * once it is out, WhatsApp can't edit a poll, so a new one is posted and it replaces the
   * old one: dish votes on the old poll are void, skips carry over. Returns the reply.
   */
  async function shuffle(date, clock) {
    const done = state.history.find((h) => h.date === date);
    if (done) return done.dish ? text.shuffleDecided(done.dish) : text.tooLate(null, done.cookSent);
    if (state.skipped?.[date]) return text.shuffleOff;
    const poll = state.polls[date];
    if ((poll && !poll.id) || state.attempts[date]?.length || shuffling.has(date)) return text.shuffleBusy;
    const before = state.shuffles[date];
    const used = before ?? { n: 0, tried: [] };
    if (used.n >= MAX_SHUFFLES) return text.shuffleLimit(MAX_SHUFFLES);
    const left = toMinutes(config.schedule.decideAt) - clock.minutes;
    if (left < MIN_POLL_MINUTES) return text.shuffleTooLate;

    const restore = () => {
      state.shuffles = before ? { [date]: before } : {};
    };
    let picked = null;
    try {
      const current = poll?.options ?? suggest(date).options;
      state.shuffles = { [date]: { n: used.n + 1, tried: [...new Set([...used.tried, ...current])] } };
      picked = suggest(date);
    } catch {
      picked = null; // nothing (else) may be cooked today
    }
    if (!picked || picked.options.length < 2) {
      restore();
      return text.shuffleNone;
    }
    if (!poll) {
      trySave();
      log(`[${date}] shuffled before the poll: it will offer ${picked.options.join(' | ')}`);
      return text.shufflePlanned;
    }

    const { options, fallback, why } = picked;
    const secret = randomBytes(32);
    const id = chat.newPollId?.() ?? null;
    let sent;
    shuffling.add(date);
    try {
      sent = await chat.sendPoll(group(), text.pollTitle({ fallback }, config.schedule), [...options, poll.skipOption], secret, id);
    } catch (err) {
      restore(); // a shuffle that didn't happen doesn't use up a turn
      trySave();
      log(`[${date}] shuffle: the new poll could not be sent, keeping the old one: ${err.message}`);
      return text.shuffleFailed;
    } finally {
      shuffling.delete(date);
    }
    // The last vote on the old poll may have closed the day while the new one was being sent.
    if (state.polls[date] !== poll || poll.decided || state.history.some((h) => h.date === date)) {
      log(`[${date}] shuffle: the day was decided while the new poll was being sent`);
      return text.shuffleRaced;
    }
    const lateStart = !!poll.lateStart || clock.minutes > toMinutes(config.schedule.pollAt) + LATE_POLL_MINUTES;
    const out = skippersOf(poll); // not eating is not eating, whatever the dishes are
    const fresh = openPoll(date, {
      id: sent.id,
      message: sent.message,
      secret,
      options,
      fallback,
      skipOption: poll.skipOption,
      why,
      lateStart,
    });
    for (const voter of out) fresh.votes[voter] = [fresh.skipOption];
    fresh.shuffled = used.n + 1;
    trySave();
    log(`[${date}] shuffled, new poll posted: ${options.join(' | ')} (fallback ${fallback})`);
    return text.shuffled(out.length > 0, used.n + 1 >= MAX_SHUFFLES);
  }

  // --- the nudge before the deadline ---
  /**
   * A few minutes before the poll closes, tags the flatmates who haven't voted. Once per
   * poll, and only when the bot is sure who is missing: nobody is tagged if a vote came
   * from an id it can't match to a member, or if their message arrived but was unreadable.
   */
  async function remind(clock) {
    const before = Number(config.schedule.remindMinutesBefore ?? REMIND_MINUTES);
    const poll = state.polls[clock.date];
    if (!(before > 0) || !poll?.id || poll.decided || poll.reminded || (poll.lateStart && !poll.shuffled)) return;
    if (state.skipped?.[clock.date] || state.history.some((h) => h.date === clock.date)) return;
    const left = toMinutes(config.schedule.decideAt) - clock.minutes;
    if (left > before || left < MIN_REMIND_MINUTES) return;

    const voted = new Set(Object.keys(poll.votes).map(digitsOf));
    if (Object.keys(poll.votes).some((v) => v.endsWith('@lid') && !(digitsOf(v) in members()))) return;
    const unread = new Set(
      Object.entries(poll.unreadable ?? {})
        .filter(([, v]) => isUnread(v))
        .map(([k]) => digitsOf(k)),
    );
    const missing = voters().filter((d) => !voted.has(d) && !unread.has(d));
    if (!missing.length) return;

    // Mark first: a nudge sent twice is worse than one lost to a failed send.
    poll.reminded = true;
    trySave();
    const body = text.reminder(missing, left, clock.date, config.wording?.teaseSkips !== false);
    try {
      await chat.sendText(group(), body, { mentions: missing.map((d) => `${d}@s.whatsapp.net`) });
      log(`[${clock.date}] reminded ${missing.length} who had not voted, ${left} min before the deadline`);
    } catch (err) {
      log(`[${clock.date}] reminder could not be sent: ${err.message}`);
    }
  }

  // --- deciding ---
  const deciding = new Set(); // an early decision (last vote) and a tick must not both run

  async function decideDinner(date, { early = false, clock = null, backOn = false, silent = false } = {}) {
    if (deciding.has(date) || state.history.some((h) => h.date === date)) return null;
    deciding.add(date);
    try {
      return await decideNow(date, early, clock, backOn, silent);
    } finally {
      deciding.delete(date);
    }
  }

  async function decideNow(date, early, clock, backOn, silent) {
    const poll = state.polls[date];
    const skippers = poll?.id ? skippersOf(poll) : preSkippers(date);
    let result;
    if (everyoneSkipped(skippers)) result = { dish: null, reason: 'all-skipped', counts: {}, tied: [] };
    else if (poll?.id)
      result = decide(poll, state.history, date, { ...settings, owed: owedVoter(poll, date) }); // Skip is never a dish
    else {
      let picked;
      try {
        picked = suggest(date);
      } catch (err) {
        await noDishesToday(date, err);
        return null;
      }
      result = { dish: picked.fallback, reason: backOn ? 'back-on' : 'skipped-poll', counts: {}, tied: [] };
    }
    // Past the late limit the cook is never messaged, whatever the reason for being late.
    const tooLateForCook = clock ? isLate(clock, config.schedule) : false;
    const late = !early && !backOn && tooLateForCook; // the bot's own fault: it apologises
    // Hours after the deadline (the laptop slept through the evening), "Tonight: X, check the
    // groceries" is noise about a dinner that's already been sorted some other way.
    if (
      !silent &&
      !backOn &&
      clock &&
      clock.minutes > toMinutes(config.schedule.decideAt) + Math.max(STALE_RESULT_MINUTES, config.schedule.lateLimitMinutes ?? 30)
    ) {
      log(`[${date}] far too late to announce; closing the day quietly`);
      silent = true;
    }
    if (silent) {
      // Nobody was told a dish, so nobody can be said to have eaten it.
      const quiet = {
        date,
        dish: null,
        reason: state.skipped?.[date] ? 'no-dinner' : 'unannounced',
        planned: result.dish,
        counts: result.counts,
        ...(poll?.id ? ballot(poll, null) : {}),
        announced: true,
        cookText: null,
        cookSent: false,
      };
      state.history.push(quiet);
      if (poll) poll.decided = true;
      trySave();
      return null;
    }

    // History-based jokes need the state before today is recorded.
    let extras = [];
    try {
      if (config.wording?.historyJokes !== false) {
        extras = historyFacts(
          state,
          { date, poll, result, expected: eaters() },
          Object.fromEntries(Object.entries(namedMembers()).filter(([d]) => !noVote().has(d))),
          config.dishes,
        );
      }
    } catch (err) {
      log(`[${date}] history facts failed (sending without): ${err.message}`);
    }

    const groupText = text.resultText(result, {
      date,
      extras,
      early,
      late,
      fallbackWon: result.dish === poll?.fallback,
      ...people(poll, result.dish),
      ...(poll?.id ? {} : { skipNames: [], skipCount: 0 }),
      lateAt: config.schedule.decideAt,
      latePoll: !!poll?.lateStart,
      twoPolls: !!poll?.twoPolls,
      owedName: result.owed ? nameOf(digitsOf(result.owed)) : null,
      tease: config.wording?.teaseSkips !== false,
      memberCount: eaters(),
      cookNotTold: backOn && tooLateForCook,
    });
    // Everyone eats unless they said Skip (not voting still means eating the default).
    const eating = Math.max(1, eaters() - counted(skippers).length);
    const cookBody = result.dish
      ? text.cookText(result.dish, eating, config.cookAddress, date, config.cook)
      : text.cookNoDinner(config.cookAddress, config.cook);

    // Record first, with what still has to be sent, so a crash or a failed send is
    // retried by the next tick instead of being lost or sent twice.
    const entry = {
      date,
      dish: result.dish,
      reason: result.reason,
      counts: result.counts,
      ...(poll?.id ? ballot(poll, result.dish) : {}), // what was offered and who picked what: the recommender learns from it
      eating,
      groupText,
      announced: false,
      cookText: cookJid && !tooLateForCook ? cookBody : null,
      cookSent: false,
    };
    state.history.push(entry);
    if (poll) poll.decided = true;
    trySave();
    log(`[${date}] decided: ${result.dish} (${result.reason}) ${JSON.stringify(result.counts)}${late ? ' [late]' : ''}`);
    await flush(entry);
    return result;
  }

  /** Sends whatever of a decided day hasn't gone out yet. cook:false = too late to bother the cook. */
  const flushing = new Set(); // one send attempt per day at a time (vote path vs tick)
  async function flush(entry, { cook = true } = {}) {
    if (flushing.has(entry.date)) return;
    flushing.add(entry.date);
    try {
      await flushNow(entry, cook);
    } finally {
      flushing.delete(entry.date);
    }
  }
  async function flushNow(entry, cook) {
    if (!entry.announced) {
      try {
        await chat.sendText(group(), entry.groupText);
        entry.announced = true;
        trySave();
      } catch (err) {
        log(`[${entry.date}] result send failed, will retry: ${err.message}`);
      }
    }
    if (cook && entry.cookText && !entry.cookSent && cookJid) {
      try {
        await chat.sendText(cookJid, entry.cookText);
        entry.cookSent = true;
        trySave();
      } catch (err) {
        log(`[${entry.date}] cook message failed, will retry: ${err.message}`);
      }
    }
  }

  // --- commands ---
  /** Next-best dish after `!change`: most votes among the untried, then the most overdue. */
  function nextDish(date, entry) {
    const poll = state.polls[date];
    const fromListAll = () => config.dishes.filter((d) => allowedToday(d, date, settings)).map((d) => d.name);
    const tried = new Set([entry.dish, ...(entry.changedFrom ?? [])]);
    const pool = (poll?.options ?? fromListAll()).filter((o) => !tried.has(o));
    const fromList = config.dishes.filter((d) => allowedToday(d, date, settings) && !tried.has(d.name)).map((d) => d.name);
    const candidates = pool.length ? pool : fromList;
    if (!candidates.length) return null;
    const votes = (o) => Object.values(poll?.votes ?? {}).filter((p) => p.includes(o)).length;
    return [...candidates].sort(
      (a, b) => votes(b) - votes(a) || daysSinceServed(b, state.history, date) - daysSinceServed(a, state.history, date),
    )[0];
  }

  return {
    /** Call every ~30 s with localNow(). */
    async tick(clock) {
      // Anything decided but not yet delivered (network blip, crash) goes out first.
      const pending = state.history.find((h) => h.date === clock.date && (h.announced === false || (h.cookText && h.cookSent === false)));
      if (pending && !deciding.has(clock.date)) await flush(pending, { cook: !isLate(clock, config.schedule) });

      // A poll from an earlier day that never got a result (asleep past midnight, or the
      // night was called off with !nodinner). Closed quietly: no dish is recorded as eaten.
      for (const [d, p] of Object.entries(state.polls)) {
        if (d < clock.date && p.id && !p.decided && !state.history.some((h) => h.date === d)) {
          log(`[${d}] closing an old poll that never got a result (recorded, not announced)`);
          await decideDinner(d, { silent: true });
        }
      }

      if (isOffDay(clock.date)) return null;

      // !nodinner with noDinner.tellCook: at the deadline the cook hears "no dinner", once.
      if (
        config.noDinner?.tellCook &&
        state.skipped?.[clock.date] &&
        clock.minutes >= toMinutes(config.schedule.decideAt) &&
        !state.history.some((h) => h.date === clock.date)
      ) {
        const entry = {
          date: clock.date,
          dish: null,
          reason: 'no-dinner',
          counts: {},
          announced: true, // the group already got the !nodinner acknowledgement
          cookText: cookJid && !isLate(clock, config.schedule) ? text.cookNoDinner(config.cookAddress, config.cook) : null,
          cookSent: false,
        };
        state.history.push(entry);
        if (state.polls[clock.date]) state.polls[clock.date].decided = true;
        trySave();
        await flush(entry);
      }

      await remind(clock);

      const action = dueAction(clock, state, config.schedule);
      if (action === 'post') await postPoll(clock.date, clock);
      if (action === 'decide') await decideDinner(clock.date, { clock });
      return action;
    },

    findPoll(pollId) {
      const found = pollById(pollId);
      if (!found) return null;
      // An earlier send has its own secret, and we never got its message back from WhatsApp.
      return found.other ? { ...found.poll, secret: found.secret, message: undefined } : found.poll;
    },

    /**
     * A message from `senderId` couldn't be decrypted during today's open poll. It's very
     * likely a vote, so they must not be called a non-voter. Returns their name (or a
     * placeholder) the first time per day, so the caller can warn once; otherwise null.
     */
    markUnreadable(senderId, clock, msgId = null) {
      senderId = sameWho(senderId);
      const poll = state.polls[clock.date];
      if (!poll?.id || poll.decided) return null;
      poll.unreadable ??= {};
      const had = isUnread(poll.unreadable[senderId]);
      const ids = Array.isArray(poll.unreadable[senderId]) ? poll.unreadable[senderId] : [];
      if (!ids.includes(msgId)) ids.push(msgId);
      poll.unreadable[senderId] = ids;
      trySave();
      if (had) return null;
      log(`⚠️ couldn't read a message from ${senderId} (possibly a vote)`);
      return nameOf(digitsOf(senderId)) ?? 'someone';
    },

    /** That unreadable message has now come through readable (WhatsApp re-sent it). */
    clearUnreadable(senderId, msgId) {
      senderId = sameWho(senderId);
      for (const poll of Object.values(state.polls)) {
        const ids = poll.unreadable?.[senderId];
        if (poll.decided || !Array.isArray(ids) || !ids.includes(msgId)) continue;
        poll.unreadable[senderId] = ids.filter((i) => i !== msgId);
        if (!poll.unreadable[senderId].length) delete poll.unreadable[senderId];
        trySave();
      }
    },

    /** Remember someone's WhatsApp display name (first word), unless config names them. */
    learnName(voterId, pushName) {
      const digits = digitsOf(voterId);
      const first = String(pushName ?? '')
        .trim()
        .split(/\s+/)[0];
      // Only flatmates' names are kept (a guest's name is none of the bot's business).
      const known = Object.keys(members());
      if (known.length && !known.includes(digits) && !voterId.endsWith('@lid')) return;
      if (!first || members()[digits] || state.names[digits] === first) return;
      state.names[digits] = first;
      trySave();
    },

    /**
     * optionNames empty = the voter removed their vote.
     * Pass `clock` (localNow()) to let the last vote close the poll early.
     */
    async recordVote(pollId, voterId, optionNames, clock = null, { sentAtMs = null, aliases = [] } = {}) {
      const found = pollById(pollId);
      if (!found) return false;
      const { date, poll } = found;
      if (poll.decided) return false;
      if (found.other) poll.twoPolls = true; // the "failed" send is in the group too: say so
      voterId = sameWho(voterId, aliases);
      // WhatsApp can deliver out of order (a failed decrypt is re-sent later, under the same
      // id). The tap made last on the voter's phone wins, not the one that arrived last.
      if (sentAtMs != null) {
        poll.voteAt ??= {};
        if (poll.voteAt[voterId] != null && sentAtMs < poll.voteAt[voterId]) {
          log(`vote from ${voterId} ignored: older than the one already counted`);
          return false;
        }
        poll.voteAt[voterId] = sentAtMs;
      }
      // A noVote member is away: a Skip is harmless, a dish doesn't count.
      const muted = noVote().has(digitsOf(voterId)) && optionNames.some((o) => o !== poll.skipOption);
      // Skip ticked along with dishes: they aren't eating, so their dishes don't count.
      if (optionNames.includes(poll.skipOption)) optionNames = [poll.skipOption];
      if (optionNames.length && !muted) poll.votes[voterId] = optionNames;
      else delete poll.votes[voterId];
      if (muted) {
        trySave();
        log(`vote: ${voterId} -> ${optionNames.join(', ')} (not counted: noVote)`);
        return true;
      }
      if (poll.unreadable?.[voterId]) delete poll.unreadable[voterId]; // it got through after all
      trySave();
      log(`vote: ${voterId} -> ${optionNames.join(', ') || '(removed)'}`);

      if (clock && clock.date === date && !state.skipped?.[date] && allVoted(poll)) {
        // Votes that only arrive after the deadline (laptop woke up) aren't an early close.
        const early = clock.minutes < toMinutes(config.schedule.decideAt);
        log(`[${date}] everyone voted, deciding now${early ? '' : ' (after the deadline)'}`);
        await decideDinner(date, { early, clock });
      }
      return true;
    },

    /**
     * Group text commands. Returns the reply to send, or null.
     *   !skip      I'm not eating tonight (same as picking Skip in the poll)
     *   !unskip    undo my !skip, or undo !nodinner
     *   !nodinner  nobody's eating tonight: no poll, no cook message
     *   !change    groceries missing? switch tonight's dish to the next best one
     *   !tonight X we've agreed on X: close the poll, announce it, tell the cook
     *   !shuffle   offer a different set of dishes today (twice a night at most)
     */
    async handleCommand(message, clock, senderId, { aliases = [] } = {}) {
      if (senderId) senderId = sameWho(senderId, aliases);
      // "!skip", "!Skip pls", "!skip tonight": the first word decides. "!skipper" is not a command.
      const parsed = /^!([a-z]+)(?![a-z0-9])(.*)$/s.exec(message.trim().toLowerCase());
      if (!parsed) return null;
      const cmd = `!${parsed[1]}`;
      const rest = parsed[2].replace(/[^\p{L}\p{N} ]/gu, ' ').trim();
      // Only flatmates can run commands (a guest can't cancel dinner).
      const known = Object.keys(members());
      if (senderId && known.length && !known.includes(digitsOf(senderId)) && !senderId.endsWith('@lid')) return null;
      const { date } = clock;
      const done = state.history.find((h) => h.date === date);
      const poll = state.polls[date];
      const who = senderId ? nameOf(digitsOf(senderId)) : null;
      // A noVote member is away: they can't pick or cancel the dish.
      if (senderId && noVote().has(digitsOf(senderId)) && ['!tonight', '!shuffle', '!change', '!want', '!nodinner'].includes(cmd))
        return text.noVoteCmd(who);

      if (cmd === '!help') return text.help;
      if (cmd === '!why') {
        if (!poll?.id) return text.whyNoPoll;
        return text.whyReply(poll, nameOf);
      }
      if (cmd === '!want') {
        if (!senderId || !rest) return text.wantHow;
        const menu = config.dishes.filter((d) => d.enabled !== false);
        const byName = menu.filter((d) => d.name.toLowerCase().includes(rest));
        const found = byName.length ? byName : menu.filter((d) => matches(d, rest));
        if (!found.length) return text.wantUnknown(rest);
        // Several matches ("paneer"): the one you've gone longest without.
        const dish = [...found].sort(
          (a, b) => daysSinceServed(b.name, state.history, date) - daysSinceServed(a.name, state.history, date),
        )[0].name;
        state.wants[digitsOf(senderId)] = { dish, askedOn: date };
        trySave();
        return text.wantAck(who, dish, settings.strategy === 'smart');
      }
      // On a day off there is no dinner to skip, change or set.
      if (isOffDay(date) && ['!skip', '!unskip', '!nodinner', '!shuffle', '!tonight', '!change'].includes(cmd)) {
        const until = offDateUntil(config.schedule, date);
        return until ? text.offUntil(until) : text.dayOff(weekdayOf(date));
      }
      if (cmd === '!skip') {
        if (done) return text.tooLate(done.dish, done.cookSent);
        if (!senderId) return null;
        // No timestamp on purpose: a command is stamped by WhatsApp's server, a poll tap by the
        // voter's phone. Comparing the two clocks could discard a real !skip as "older".
        if (poll?.id) await this.recordVote(poll.id, senderId, [poll.skipOption], clock);
        else {
          state.preSkips[date] = { ...(state.preSkips[date] ?? {}), [senderId]: true };
          trySave();
        }
        return state.history.some((h) => h.date === date) ? null : text.skipAck(who);
      }
      if (cmd === '!unskip') {
        if (done) return text.tooLate(done.dish, done.cookSent);
        // The sender's own skip first; a flat-wide !nodinner only if they had none.
        // (If the whole flat is also off, say so: "you're back in" alone would mislead.)
        const stillOff = state.skipped[date] ? `\n${text.stillOff}` : '';
        if (senderId && poll?.votes?.[senderId]?.includes(poll.skipOption)) {
          await this.recordVote(poll.id, senderId, [], clock);
          return text.unskipMe(who) + stillOff;
        }
        if (senderId && state.preSkips[date]?.[senderId]) {
          delete state.preSkips[date][senderId];
          trySave();
          return text.unskipMe(who) + stillOff;
        }
        if (state.skipped[date]) {
          delete state.skipped[date];
          trySave();
          const pollWindowOver = clock.minutes >= toMinutes(config.schedule.decideAt) - MIN_POLL_MINUTES;
          if (pollWindowOver) {
            await decideDinner(date, { clock, backOn: true }); // too late to vote: default, said plainly
            return null;
          }
          return text.unskipAck;
        }
        return null;
      }
      if (cmd === '!nodinner') {
        if (done) return text.tooLate(done.dish, done.cookSent);
        state.skipped[date] = true;
        trySave();
        return text.noDinnerAck;
      }
      if (cmd === '!shuffle') return shuffle(date, clock);
      if (cmd === '!tonight') {
        // The flat has agreed on a dish: no vote needed. Works before, during and after the poll.
        if (!rest) return text.tonightHow;
        const menu = config.dishes.filter((d) => d.enabled !== false);
        const byName = menu.filter((d) => d.name.toLowerCase().includes(rest));
        const found = byName.length ? byName : menu.filter((d) => matches(d, rest));
        if (!found.length) return text.wantUnknown(rest);
        if (found.length > 1) return text.tonightWhich(found.map((d) => d.name)); // never guess what gets cooked
        const dish = found[0].name;
        const tellCook = !!cookJid && !isLate(clock, config.schedule);
        if (done) {
          if (!done.announced) return text.changeBusy;
          if (done.dish === dish) return text.tonightAlready(dish);
          if ((done.changedFrom?.length ?? 0) >= 3) return text.changeLimit;
          const eating = done.eating ?? eaters();
          if (tellCook) {
            // A cook who was told another dish (or "no dinner") hears it as a change of plan.
            const told = done.cookSent || done.cookText;
            done.cookText = told
              ? text.cookChange(dish, eating, config.cookAddress, config.cook)
              : text.cookText(dish, eating, config.cookAddress, date, config.cook);
            done.cookSent = false;
          }
          if (done.dish) done.changedFrom = [...(done.changedFrom ?? []), done.dish];
          done.dish = dish;
          done.reason = 'chosen';
          done.eating = eating;
          trySave();
          await flush(done);
          return text.tonightSet(dish, who, { changed: true, cookTold: tellCook && done.cookSent });
        }
        if (deciding.has(date) || (poll && !poll.id)) return text.changeBusy;
        const out = poll?.id ? skippersOf(poll) : preSkippers(date);
        const eating = Math.max(1, eaters() - counted(out).length);
        delete state.skipped[date]; // naming a dish switches a called-off dinner back on
        const entry = {
          date,
          dish,
          reason: 'chosen',
          counts: {},
          eating,
          groupText: text.tonightSet(dish, who, { cookTold: tellCook }),
          announced: false,
          cookText: tellCook ? text.cookText(dish, eating, config.cookAddress, date, config.cook) : null,
          cookSent: false,
        };
        state.history.push(entry);
        if (poll) poll.decided = true;
        trySave();
        log(`[${date}] set by command: ${dish}`);
        await flush(entry);
        return null;
      }
      if (cmd === '!change') {
        if (!done) return text.changeTooSoon(text.to12h(config.schedule.decideAt));
        if (!done.dish) return null; // nobody's eating
        if (!done.announced) return text.changeBusy;
        const n = (done.changedFrom?.length ?? 0) + 1;
        if (n > 3) return text.changeLimit;
        const next = nextDish(date, done);
        if (!next) return null;
        done.changedFrom = [...(done.changedFrom ?? []), done.dish];
        done.dish = next;
        done.reason = 'changed';
        const tellCook = !!cookJid && !isLate(clock, config.schedule);
        if (tellCook) {
          done.cookText = text.cookChange(next, done.eating ?? eaters(), config.cookAddress, config.cook);
          done.cookSent = false;
        }
        trySave();
        await flush(done);
        return text.changed(next, date, n, tellCook && done.cookSent);
      }
      return null;
    },

    // exposed for tests / simulation
    postPoll,
    decideDinner,
  };
}
