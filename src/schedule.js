// Works out what the bot should do right now. Pure: takes the clock as input.

/** { date: 'YYYY-MM-DD', minutes: minutes since midnight } in the given time zone. */
export function localNow(timeZone, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function toMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Bad time "${hhmm}", use HH:MM (24-hour)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Don't open a poll with less than this many minutes left to vote. */
export const MIN_POLL_MINUTES = 10;

/**
 * Returns 'post' | 'decide' | null.
 * - pollAt..(decideAt - 10 min) with no poll yet: post (also covers the bot restarting late).
 *   Later than that there's no time to vote, so no poll; the default is announced at decideAt.
 * - From decideAt: decide. If a poll went out, it always gets a result, however late (the Mac
 *   may have slept); the caller just skips the cook message when it's late. With no poll,
 *   only within lateLimit, so nobody gets a surprise default at 11 pm.
 * - Once decided, or the whole flat is off (!nodinner): nothing.
 */
export function dueAction(now, state, schedule) {
  const { date, minutes } = now;
  if (state.history.some((h) => h.date === date)) return null;
  if (state.skipped?.[date]) return null;

  const pollAt = toMinutes(schedule.pollAt);
  const decideAt = toMinutes(schedule.decideAt);
  const lateLimit = schedule.lateLimitMinutes ?? 30;
  const poll = state.polls[date];

  if (minutes >= decideAt) {
    if (poll?.id) return 'decide';
    return minutes <= decideAt + lateLimit ? 'decide' : null;
  }
  if (minutes >= pollAt && minutes < decideAt - MIN_POLL_MINUTES && !poll) return 'post';
  return null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** schedule.offDates as [from, to] pairs: "2026-12-25" or { "from": "2026-12-24", "to": "2026-12-28" }. Null if malformed. */
export function offRanges(schedule) {
  const list = schedule?.offDates ?? [];
  if (!Array.isArray(list)) return null;
  const ranges = list.map((e) => (typeof e === 'string' ? [e, e] : [e?.from, e?.to ?? e?.from]));
  return ranges.every(([f, t]) => DATE.test(f ?? '') && DATE.test(t ?? '') && f <= t) ? ranges : null;
}

/** The last day of the schedule.offDates range that `date` falls in, or null if it's not an off date. */
export function offDateUntil(schedule, date) {
  const hit = (offRanges(schedule) ?? []).filter(([f, t]) => f <= date && date <= t);
  return hit.length
    ? hit
        .map(([, t]) => t)
        .sort()
        .at(-1)
    : null;
}

/** True when it's past decideAt + lateLimit: too late to message the cook. */
export function isLate(now, schedule) {
  return now.minutes > toMinutes(schedule.decideAt) + (schedule.lateLimitMinutes ?? 30);
}
