# Configuration

`config.json` is yours and is never committed (it holds phone numbers and your address).
Keys starting with `_` are notes and are ignored.

| Key | What it does |
|---|---|
| `timeZone` | e.g. `"Asia/Kolkata"`. All times are in this zone, whatever the computer's clock says. |
| `schedule.pollAt` / `decideAt` | 24-hour times. Base them on when the **cook starts**, not when you eat. |
| `schedule.remindMinutesBefore` | Minutes before `decideAt` at which non-voters are tagged (default 5; `0` = never). `wording.teaseSkips: false` makes it a plain one-liner. |
| `schedule.offDays` | Weekdays the cook doesn't come, e.g. `["sun"]`. Nothing is sent on those days: no poll, no reminder, no result, no message to the cook. |
| `schedule.offDates` | Dates nobody is home, e.g. `["2027-01-26", { "from": "2026-12-24", "to": "2026-12-28" }]`. Same as a day off: nothing is sent. Dinner is back the day after. |
| `schedule.lateLimitMinutes` | After `decideAt` + this, the cook is no longer messaged (default 30). |
| `groupName` (or `groupJid`) | The group's exact name. `npm run groups` lists ids if two groups share a name. |
| `members` | `{ "919812345678": "Asha" }`: digits with country code → name. Only members can run commands, close the poll early, or be named. |
| `noVote` | Members who are away for now, e.g. `["Charlie"]`. Their pick of a dish doesn't count and the cook doesn't cook for them. The poll doesn't wait for them, the reminder doesn't tag them, and they can't use `!tonight`, `!shuffle`, `!change`, `!want` or `!nodinner`. Remove them to undo. |
| `cookNumber`, `cookAddress` | The cook's number (digits, country code) and the address line. Leave the number `""` to message the cook yourselves. |
| `cook.language`, `cook.salutation` | `"hinglish"` (default), `"hindi"` or `"english"`; how to address the cook (`"bhaiya"`, `"didi"`, `"aunty"`…). |
| `wording.teaseSkips`, `wording.historyJokes` | `false` turns off the "has a date tonight 😏" teasing / the streak jokes. |
| `noDinner.tellCook` | `true`: on a `!nodinner` night the cook is told "no dinner" at `decideAt`. Default: the cook hears nothing. |
| `dishes` | Your menu. Each: `name`, `group` (kind of food, for variety), and optionally `notOn` / `onlyOn` (weekdays), `months` (1–12, for seasonal dishes), `tags` (e.g. `["heavy"]`), `"enabled": false` to pause it. |
| `recommend.optionsPerPoll` | Dishes per poll (2–11). |
| `recommend.noRepeatDays` | A dish eaten or offered isn't offered again for this many days. |
| `recommend.strategy` | `"smart"` or `"classic"`: see below. |
| `recommend.tieBreak` | `"fair"`: the tie goes to whoever's picks have been losing lately. `"among-tied"`: the default if it's among the tied dishes, else the one you've gone longest without. `"fallback"`: any tie = the default. |
| `recommend.dayRules` | Per weekday: `{ "tue": { "avoid": ["chicken", "egg"] }, "sun": { "prefer": ["special"], "note": "Sunday special" } }`. Words match a dish's `group`, `tags` or part of its name. |
| `recommend.calendar` | Dates or ranges with `avoid` / `only` / `prefer`, for fasts and festivals: `[{ "from": "2027-03-30", "to": "2027-04-07", "avoid": ["chicken", "egg"], "note": "Navratri" }]`. |

Nothing about diet or religion is assumed: no dish is avoided on any day unless your
config says so.

## How the options are chosen

**`"classic"`** (the default):

- **Every poll is new.** Nothing eaten *or offered* in the last `noRepeatDays` days.
- **Turned down means rest.** A dish that nobody ticked in a poll you decided on (or that
  you shuffled away) isn't offered for 10 days; turned down twice in a month, 15. A dish
  someone ticked isn't turned down, even if it lost.
  A night nobody voted on, or one called off, turns nothing down.
- **The default** is the dish you've gone longest without; the other options are a weighted
  random draw from different groups.
- **A short menu bends, it doesn't break.** If there aren't enough dishes left, the ones
  whose rest ends soonest come back first. With 3 options a day you need about 30 dishes
  for every turned-down dish to sit out the full 10 days.

**`"smart"`** has its own rules and also learns from your flat's own votes. Each option has a job:

- **fresh**: the dish you've gone longest without. It is the default if nobody votes.
- **favourite**: what the people eating tonight are most likely to want, judged from what
  each of them has picked before, and not the same kind of food as the last few nights.
- **fair**: something for whoever has been outvoted most lately.
- **want**: a dish someone asked for with `!want`.

`!why` shows which is which. The same day always gives the same poll, so a restart never
reshuffles. `npm run compare` measures the strategies on made-up flats;
[docs/RECOMMENDER.md](RECOMMENDER.md) has the design, the numbers and what they can and can't show.

## Try it without WhatsApp

```
npm test             # the full test suite, on a fake WhatsApp
npm run preview      # every message, for every situation, with your config
npm run month        # a simulated month, including everything that goes wrong on real WhatsApp
npm run simulate -- 30   # 30 days of polls and winners with your dish list
npm run compare      # classic vs smart on 200 made-up flats
npm run mutation     # puts 62 old bugs back one by one and checks the tests catch each
```

None of these connect to WhatsApp or send anything.

## Files

| Path | What it is |
|---|---|
| `src/bot.js` | Entry point: config check, lock, wiring, timer, heartbeat |
| `src/whatsapp.js` | The WhatsApp connection (Baileys). The only file that touches the network. |
| `src/inbox.js` | Turns raw WhatsApp events into votes and commands |
| `src/gate.js` | Holds the scheduler until messages missed while offline have arrived |
| `src/handlers.js` | What happens on each vote / command / unreadable message |
| `src/dinner.js` | The daily routine and the commands |
| `src/recommend.js`, `src/smart.js` | Choosing the options; deciding the winner |
| `src/messages.js`, `src/lines.js`, `src/facts.js` | Every word the bot says |
| `src/schedule.js`, `src/state.js`, `src/config.js`, `src/health.js`, `src/votes.js` | Time, storage, config checks, health, vote decryption |
| `data/` | `state.json` (history and votes), `health.json`, the lock file. Never committed. |
| `auth/` | The WhatsApp login. **Private. Never share or commit it.** |
