// Checks config.json before the bot starts, so a typo is a clear message at startup
// instead of a bot that silently never posts. Returns { errors, warnings }.

import { allowedToday } from './recommend.js';
import { offRanges } from './schedule.js';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const SAMPLE_WEEK = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']; // Sun..Sat
const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const minutes = (t) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]);
export const COOK_LANGUAGES = ['hinglish', 'hindi', 'english'];

export function validateConfig(config) {
  const errors = [];
  const warnings = [];
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(config)) return { errors: ['config.json must be a JSON object'], warnings };

  // time
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.timeZone });
    if (!config.timeZone) errors.push('timeZone is missing (e.g. "Asia/Kolkata")');
  } catch {
    errors.push(`timeZone "${config.timeZone}" is not a time zone name (e.g. "Asia/Kolkata")`);
  }
  const s = config.schedule;
  if (!isObject(s) || !HHMM.test(s.pollAt ?? '') || !HHMM.test(s.decideAt ?? '')) {
    errors.push('schedule.pollAt and schedule.decideAt must be 24-hour times like "18:00"');
  } else {
    if (minutes(s.decideAt) - minutes(s.pollAt) < 15) {
      errors.push(`schedule: decideAt (${s.decideAt}) must be at least 15 minutes after pollAt (${s.pollAt}), on the same day`);
    }
    if (s.remindMinutesBefore != null && !(Number(s.remindMinutesBefore) >= 0 && Number(s.remindMinutesBefore) <= 60))
      errors.push('schedule.remindMinutesBefore must be a number of minutes from 0 (no reminder) to 60');
    const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const off = s.offDays ?? [];
    if (!Array.isArray(off) || off.some((d) => !days.includes(String(d).toLowerCase().slice(0, 3))))
      errors.push('schedule.offDays must be a list of weekdays, like ["sun"]');
    else if (new Set(off.map((d) => String(d).toLowerCase().slice(0, 3))).size >= 7)
      errors.push('schedule.offDays lists every day of the week, so the bot would never run');
    if (!offRanges(s))
      errors.push('schedule.offDates must be a list of dates like "2026-12-25" or { "from": "2026-12-24", "to": "2026-12-28" }');
    if (s.lateLimitMinutes != null && !(Number(s.lateLimitMinutes) >= 0))
      errors.push('schedule.lateLimitMinutes must be a number of minutes');
  }

  // where
  if (!config.groupJid && !config.groupName) errors.push('set groupName (the exact WhatsApp group name) or groupJid');
  if (config.cookNumber && !/^\d{8,15}$/.test(String(config.cookNumber).replace(/[\s+-]/g, ''))) {
    errors.push('cookNumber must be digits with the country code, e.g. 919812345678 (or "" to message the cook yourselves)');
  }
  if (!config.cookNumber) warnings.push('no cookNumber: the bot will not message the cook');
  if (config.cook?.language && !COOK_LANGUAGES.includes(config.cook.language)) {
    errors.push(`cook.language must be one of ${COOK_LANGUAGES.join(', ')}`);
  }

  // who
  const members = config.members ?? {};
  if (!isObject(members)) errors.push('members must be an object: { "919812345678": "Name" }');
  else {
    for (const k of Object.keys(members))
      if (!/^\d{8,15}$/.test(k)) errors.push(`members: "${k}" is not a phone number in digits with country code`);
    if (!Object.keys(members).length)
      warnings.push('no members listed: anyone in the group can vote and run commands, and nobody is named');
  }
  if (config.noVote != null) {
    const list = Array.isArray(config.noVote) ? config.noVote : null;
    const known = isObject(members) ? Object.entries(members) : [];
    const isMember = (w) => known.some(([d, n]) => d === String(w) || String(n).toLowerCase() === String(w).trim().toLowerCase());
    if (!list) errors.push('noVote must be a list of member names or numbers, e.g. ["Austin"]');
    else {
      for (const w of list) if (!isMember(w)) errors.push(`noVote: "${w}" is not one of the members`);
      if (
        known.length &&
        list.length &&
        known.every(([d, n]) => list.some((w) => String(w) === d || String(w).toLowerCase() === String(n).toLowerCase()))
      )
        errors.push('noVote: someone has to vote');
    }
  }

  // what
  const dishes = config.dishes;
  if (!Array.isArray(dishes) || !dishes.length) errors.push('dishes must be a non-empty list');
  else {
    const seen = new Set();
    for (const d of dishes) {
      if (!d?.name || typeof d.name !== 'string') {
        errors.push('every dish needs a "name"');
        continue;
      }
      if (seen.has(d.name)) errors.push(`dish "${d.name}" is listed twice (WhatsApp rejects a poll with duplicate options)`);
      seen.add(d.name);
      if (d.name.length > 100) errors.push(`dish "${d.name.slice(0, 30)}…" is longer than WhatsApp's 100-character poll option limit`);
      for (const key of ['notOn', 'onlyOn']) {
        for (const day of d[key] ?? []) {
          if (!WEEKDAYS.includes(String(day).toLowerCase().slice(0, 3)))
            errors.push(`dish "${d.name}": ${key} has "${day}", which is not a weekday`);
        }
      }
      if (d.months && !d.months.every((m) => Number(m) >= 1 && Number(m) <= 12))
        errors.push(`dish "${d.name}": months must be numbers 1-12`);
      if (!d.group) warnings.push(`dish "${d.name}" has no "group", so variety across kinds of food can't take it into account`);
    }
    const rec = config.recommend ?? {};
    const n = rec.optionsPerPoll ?? 4;
    if (!(Number.isInteger(n) && n >= 2 && n <= 11))
      errors.push('recommend.optionsPerPoll must be between 2 and 11 (WhatsApp allows 12 options; one is Skip)');
    for (const day of Object.keys(rec.dayRules ?? {}))
      if (!WEEKDAYS.includes(day)) errors.push(`recommend.dayRules: "${day}" is not one of ${WEEKDAYS.join(', ')}`);
    if (rec.strategy && !['classic', 'smart'].includes(rec.strategy)) errors.push('recommend.strategy must be "classic" or "smart"');
    if (rec.tieBreak && !['among-tied', 'fallback', 'fair'].includes(rec.tieBreak))
      errors.push('recommend.tieBreak must be "among-tied", "fallback" or "fair"');
    if (!errors.length) {
      SAMPLE_WEEK.forEach((date, i) => {
        const ok = dishes.filter((d) => allowedToday(d, date, rec)).length;
        if (ok === 0)
          errors.push(`no dish is allowed on ${WEEKDAYS[i]} (check notOn / onlyOn / dayRules): there would be no poll that day`);
        else if (ok < n) warnings.push(`only ${ok} dish(es) allowed on ${WEEKDAYS[i]}, fewer than optionsPerPoll (${n})`);
      });
      const enabled = dishes.filter((d) => d.enabled !== false).length;
      if (enabled < n + (rec.noRepeatDays ?? 3))
        warnings.push(`only ${enabled} dishes enabled: with noRepeatDays ${rec.noRepeatDays ?? 3}, dishes will repeat sooner than asked`);
    }
  }
  return { errors, warnings };
}
