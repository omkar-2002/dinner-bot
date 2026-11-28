# Dinner Bot

[![ci](https://github.com/omkar-2002/dinner-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/omkar-2002/dinner-bot/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Ends the nightly "what should we make today?" in a shared flat. It lives in your WhatsApp
group as its own account and does three things a day, nothing more:

1. **Posts a poll** with a few dishes from your list, plus "Skip (not eating)".
2. **Announces the result** in one message when everyone has answered or time is up.
3. **Messages your cook** with the dish, how many people are eating, and the address.

No app to install, nothing for your flatmates to learn. Everything runs on one computer
you control; nothing is sent anywhere except the WhatsApp messages themselves
(see [PRIVACY.md](PRIVACY.md)).

> **Read this first: it uses an unofficial WhatsApp connection.** See
> [The honest bit about WhatsApp](#the-honest-bit-about-whatsapp) before you link a number.

## What a day looks like

| When | What happens |
|---|---|
| `pollAt` (say 18:00) | A poll: 3 dishes + Skip. The title names the default: "No votes = Rajma Chawal" |
| until `decideAt` (18:45) | Vote, change your vote, or take it back |
| 5 minutes before (18:40) | If someone still hasn't voted, one message tags them. A different line every day. |
| everyone answered, or `decideAt` | One message: the dish, who picked it, who didn't vote, a grocery reminder. The cook gets their message. |

- **Nobody votes:** the default named in the poll wins.
- **A tie:** the bot picks and says why (see `tieBreak`).
- **Everyone skips:** no dinner; the cook is told not to cook.
- **The bot was off at poll time:** it still announces the default at `decideAt`. More than
  `lateLimitMinutes` late, it stops messaging the cook; hours late, it says nothing at all.

### Commands (typed in the group, by flatmates only)

| Command | Meaning |
|---|---|
| `!skip` | I'm not eating tonight (same as picking Skip; works before the poll too) |
| `!unskip` | Undo my skip, or undo `!nodinner` |
| `!nodinner` | Nobody's eating tonight: no poll, no result |
| `!change` | Groceries missing: switch to the next-best dish and tell the cook (3 times a night at most) |
| `!tonight pav bhaji` | We've agreed on a dish: no vote. Closes the poll, announces it and tells the cook. Works before, during and after the poll (after the result, the cook gets a change of plan). |
| `!shuffle` | Different options today. Before the poll: silently. After: a new poll replaces the old one, dish votes on the old one are void, skips stand. Twice a night at most, not in the last 10 minutes. |
| `!want paneer` | Put a dish in the next poll it's allowed in (needs `"strategy": "smart"`) |
| `!why` | Why were today's options chosen? |
| `!help` | This list |

Each command gets a one-line reply. Anything else you type in the group is ignored.

## Set it up (about 15 minutes, once you have a spare number)

You need: a computer that stays on in the evening (a Mac, a Raspberry Pi, a small cloud
server), [Node.js 20+](https://nodejs.org), and **a spare phone number** for the bot.
Don't use your own number: see the honest bit below.

1. **Give the bot a WhatsApp account.** Install *WhatsApp Business* on any phone and
   register the spare number (it can sit next to your normal WhatsApp). Name the account
   "Dinner Bot", turn on Settings → Account → Two-step verification, and add it to your
   flat's group.
2. **Get the code and configure it.**
   ```
   npm install
   npm run setup       # asks for your group, flatmates, times and cook, and writes config.json
   ```
   Then open `config.json` and make `dishes` match what your cook makes (see
   [Configuration](#configuration); or skip the wizard and copy `config.example.json`). Then:
   ```
   npm run check       # checks config.json and tells you what to fix
   npm run preview     # prints every message the group and cook would get. Sends nothing.
   ```
3. **Link the bot.** `npm start`, then scan the QR code from the bot's phone:
   WhatsApp Business → Linked devices → Link a device. (No camera? Run
   `PAIR_NUMBER=<the bot's number with country code> npm start` and type the code instead.)
   Stop it with Ctrl+C once it says "connected".
4. **Smoke test. Don't skip this.** `npm run smoke` posts a "🧪 test poll". Everyone votes;
   each vote must print in the terminal as `smoke vote decrypted`. If one doesn't, the bot
   can't read that person's votes: remove the bot from the group, add it again, retry.
5. **Run it for real.** `npm start`, and keep it running: see [docs/HOSTING.md](docs/HOSTING.md)
   for Docker (one command), a Mac (launchd) or a Linux server (systemd).
6. **Keep it linked.** Open WhatsApp Business on the bot's phone every week or two, or
   WhatsApp unlinks it.

Check on it any time with `npm run health` (exit code 1 means something needs a look).

## Configuration

`config.json` is yours and is never committed (it holds phone numbers and your address).
Keys starting with `_` are notes and are ignored.

| Key | What it does |
|---|---|
| `timeZone` | e.g. `"Asia/Kolkata"`. All times are in this zone, whatever the computer's clock says. |
| `schedule.pollAt` / `decideAt` | 24-hour times. Base them on when the **cook starts**, not when you eat. |
| `schedule.remindMinutesBefore` | Minutes before `decideAt` at which non-voters are tagged (default 5; `0` = never). `wording.teaseSkips: false` makes it a plain one-liner. |
| `schedule.lateLimitMinutes` | After `decideAt` + this, the cook is no longer messaged (default 30). |
| `groupName` (or `groupJid`) | The group's exact name. `npm run groups` lists ids if two groups share a name. |
| `members` | `{ "919812345678": "Asha" }`: digits with country code → name. Only members can run commands, close the poll early, or be named. |
| `cookNumber`, `cookAddress` | The cook's number (digits, country code) and the address line. Leave the number `""` to message the cook yourselves. |
| `cook.language`, `cook.salutation` | `"hinglish"` (default), `"hindi"` or `"english"`; how to address the cook (`"bhaiya"`, `"didi"`, `"aunty"`…). |
| `wording.teaseSkips`, `wording.historyJokes` | `false` turns off the "has a date tonight 😏" teasing / the streak jokes. |
| `noDinner.tellCook` | `true`: on a `!nodinner` night the cook is told "no dinner" at `decideAt`. Default: the cook hears nothing. |
| `dishes` | Your menu. Each: `name`, `group` (kind of food, for variety), and optionally `notOn` / `onlyOn` (weekdays), `months` (1–12, for seasonal dishes), `tags` (e.g. `["heavy"]`), `"enabled": false` to pause it. |
| `recommend.optionsPerPoll` | Dishes per poll (2–11). |
| `recommend.noRepeatDays` | A dish isn't offered again for this many days. |
| `recommend.strategy` | `"smart"` or `"classic"`: see below. |
| `recommend.tieBreak` | `"fair"`: the tie goes to whoever's picks have been losing lately. `"among-tied"`: the default if it's among the tied dishes, else the one you've gone longest without. `"fallback"`: any tie = the default. |
| `recommend.dayRules` | Per weekday: `{ "tue": { "avoid": ["chicken", "egg"] }, "sun": { "prefer": ["special"], "note": "Sunday special" } }`. Words match a dish's `group`, `tags` or part of its name. |
| `recommend.calendar` | Dates or ranges with `avoid` / `only` / `prefer`, for fasts and festivals: `[{ "from": "2027-03-30", "to": "2027-04-07", "avoid": ["chicken", "egg"], "note": "Navratri" }]`. |

Nothing about diet or religion is assumed: no dish is avoided on any day unless your
config says so.

### How the options are chosen

**`"classic"`**: nothing eaten in the last `noRepeatDays`; the default is the dish you've
gone longest without; the other options are a weighted random draw that favours dishes
you haven't had lately, from different groups; dishes that keep losing polls show up less.

**`"smart"`** does all of that and also learns from your flat's own votes. Each option has a job:

- **fresh**: the dish you've gone longest without. It is the default if nobody votes.
- **favourite**: what the people eating tonight are most likely to want, judged from what
  each of them has picked before, and not the same kind of food as the last few nights.
- **fair**: something for whoever has been outvoted most lately.
- **want**: a dish someone asked for with `!want`.

`!why` shows which is which. The same day always gives the same poll, so a restart never
reshuffles. `npm run compare` measures the strategies on made-up flats;
[docs/RECOMMENDER.md](docs/RECOMMENDER.md) has the design, the numbers and what they can and can't show.

## Try it without WhatsApp

```
npm test             # the full test suite, on a fake WhatsApp
npm run preview      # every message, for every situation, with your config
npm run month        # a simulated month, including everything that goes wrong on real WhatsApp
npm run simulate -- 30   # 30 days of polls and winners with your dish list
npm run compare      # classic vs smart on 200 made-up flats
npm run mutation     # puts 44 old bugs back one by one and checks the tests catch each
```

None of these connect to WhatsApp or send anything.

## The honest bit about WhatsApp

- This uses [Baileys](https://github.com/WhiskeySockets/Baileys), an **unofficial** library
  that talks to WhatsApp the way WhatsApp Web does. That is against WhatsApp's terms of
  service. **WhatsApp can ban the number at any time, without warning or appeal.** A bot
  that posts one poll and one message a day in one group of people who know it is about as
  low-risk as this gets, but low is not zero. Use a number you can afford to lose. Never
  your own.
- WhatsApp changes its protocol without notice. The Baileys version is pinned on purpose;
  a WhatsApp-side change can still break vote reading until Baileys catches up. `npm run
  smoke` is how you find out. `test/baileys-contract.test.js` is the first thing to run
  after any upgrade.
- Things only a live group can prove, and that the tests therefore can't: that each
  person's phone encrypts votes in a way the bot can read, that WhatsApp re-sends a message
  the bot failed to decrypt, and that the cook's number receives messages from a number
  that isn't in their contacts.
- When it can't read something, it says so in the result instead of guessing.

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

## License

[MIT](LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md) if you want to change something,
[SECURITY.md](SECURITY.md) to report a problem privately, and [CHANGELOG.md](CHANGELOG.md)
for what changed.
