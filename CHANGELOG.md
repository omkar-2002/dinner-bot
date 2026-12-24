# Changelog

## 1.8.0

- Added: `schedule.offDates`, dates or ranges when nobody is home. Nothing is sent on
  those days, just like a weekday in `offDays`. A poll already out when they begin gets
  no reminder, no result and no cook message, and is closed quietly the next day.

## 1.7.0

- Changed: the poll takes several answers. Tick every dish you'd be happy with; each
  ticked dish gets a vote and the one most people ticked wins (ties as before).
- Skip ticked along with dishes means you're not eating; those dishes get no vote.
- A dish someone ticked is no longer "turned down" (rested 10-15 days) when it loses.
  Only dishes nobody ticked are.
- "Your pick lost" teasing counts a day as lost only if none of your ticked dishes won.

## 1.6.1

- Fixed: a `noVote` member was still cooked for. They now count as away: the cook's
  headcount leaves them out, and if everyone else skips, there is no dinner.

## 1.6.0

- Added: `noVote`, a list of members whose vote is paused. Their pick of a dish doesn't
  count, but they still eat and can still Skip. The poll closes once everyone else has
  voted, the reminder doesn't tag them, and they can't pick or cancel the dish by command.

## 1.5.0

- Changed: every poll is new. Nothing eaten or offered in the last `noRepeatDays` days comes
  back (before, a dish that lost yesterday could be offered again today).
- Changed: a dish you turned down, by voting for something else or with `!shuffle`, rests
  for 10 days, or 15 if it was turned down twice in a month. Nights nobody voted on don't
  count. When the menu is too short, the dishes whose rest ends soonest come back first.

## 1.4.1

- Fixed: the bot could be locked out of WhatsApp for good (connection closed with 405, retried
  forever) once the WhatsApp Web version built into Baileys went stale. It now looks up the
  current version before every connection attempt.

## 1.4.0

- `schedule.offDays`: weekdays the cook doesn't come (e.g. `["sun"]`). Nothing is sent on
  those days: no poll, no reminder, no result, no message to the cook.

## 1.3.0

- `!tonight <dish>`: the flat has agreed, so no vote. Closes the poll, announces the dish and
  tells the cook; after a result it replaces the dish and the cook hears a change of plan.
- `!shuffle`: a different set of dishes for today. Before the poll goes out it just changes
  what the poll will offer; after, a new poll replaces the old one (dish votes on the old
  poll are void, skips carry over). Twice a night at most, not in the last 10 minutes.

## 1.2.0

- Five minutes before the poll closes, flatmates who haven't voted are tagged in one message,
  with a different line every day (`schedule.remindMinutesBefore`, `0` to switch off).
- `scripts/deploy.sh` and a CI `promote` step: a machine running the bot can follow the
  `live` branch and update itself after every green build.

## 1.1.0

- Tests now model how WhatsApp really delivers things (failed decrypts re-sent under the
  same id, duplicates, out-of-order and offline delivery, private "LID" ids, guests).
  30 defects found that way are fixed, each with a test that fails if the bug is put back.
- The scheduler waits for messages missed while offline before deciding anything.
- A poll whose send "failed" but reached the group is recognised; its votes count.
- New `smart` strategy: learns each person's tastes from the flat's own votes, balances the
  week, and gives a slot to whoever has been outvoted. `!want`, `!why`, `!help`.
- Day rules, calendar rules (fasts, festivals) and seasonal dishes. Nothing is assumed.
- Cook messages in Hinglish, Hindi or English, with a configurable salutation.
- `npm run setup`, `check`, `health`, `month`, `compare`, `mutation`.
- Docker image and compose file; launchd and systemd examples.

## 1.0.0

- One poll a day, one result, one message to the cook.
