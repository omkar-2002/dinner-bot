// Reads the bot's heartbeat (written every 30 s by bot.js) and says what, if anything, is wrong.

import { localNow, toMinutes, offDateUntil } from './schedule.js';
import { weekdayOf } from './recommend.js';

/** health: the heartbeat object. Returns a list of problems in plain words (empty = healthy). */
export function judge(health, config, now = new Date()) {
  const problems = [];
  const age = (now.getTime() - Date.parse(health.at)) / 1000;
  if (!(age < 120)) problems.push(`no heartbeat for ${Math.round(age / 60)} min: the bot is not running (or the machine is asleep)`);
  else if (!health.connected) problems.push('running, but not connected to WhatsApp');
  const clock = localNow(config.timeZone, now);
  // A day off (schedule.offDays / offDates) or a night called off with !nodinner has no poll and no
  // result, and that is as it should be.
  const offDays = (config.schedule.offDays ?? []).map((d) => String(d).toLowerCase().slice(0, 3));
  const quiet = health.off || offDays.includes(weekdayOf(clock.date)) || !!offDateUntil(config.schedule, clock.date);
  if (health.today === clock.date && age < 120 && !quiet) {
    if (
      clock.minutes > toMinutes(config.schedule.pollAt) + 5 &&
      clock.minutes < toMinutes(config.schedule.decideAt) &&
      !health.pollPosted &&
      !health.decided
    ) {
      problems.push("it's past poll time and today's poll has not gone out");
    }
    if (clock.minutes > toMinutes(config.schedule.decideAt) + 5 && health.pollPosted && !health.decided)
      problems.push("it's past the deadline and tonight has no result");
    if (health.decided && !health.announced) problems.push('the result is decided but has not reached the group yet');
    if (health.cookPending) problems.push('the cook has not been messaged yet');
  }
  if (health.lastError) problems.push(`last error (${health.lastError.at}): ${health.lastError.message}`);
  return problems;
}
