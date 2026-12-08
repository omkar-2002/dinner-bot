# How the poll options are chosen

Two strategies, set with `recommend.strategy` in `config.json`:

- **`classic`**: nothing eaten or offered in the last `noRepeatDays`; a dish you turned down
  rests 10 days (15 if twice); the default is the dish you've gone longest without.
  [Details](CONFIGURATION.md#how-the-options-are-chosen).
- **`smart`**: all of that, plus what follows. It learns only from your own flat's votes, on
  your own computer.

## Design (`src/smart.js`)

Each option in the poll has a job, and the bot can say which (`!why`):

| Role | What it is | Why it's there |
|---|---|---|
| **fresh** | The dish you've gone longest without, unless the flat has clearly shown it doesn't want it. **This is the default if nobody votes**. | Variety; a predictable default |
| **favourite** | The highest-scoring dish for the people eating tonight | Most likely to please |
| **fair** | The best dish for whoever's picks have been losing lately | Not just the loudest voter |
| **want** | A dish someone asked for with `!want paneer` (one per poll) | Explicit input |

The score behind "favourite" is a plain weighted sum, so every number is explainable:

| Part | Meaning | Weight |
|---|---|---|
| appeal | How much the people eating tonight like it, learned per person from their past picks (per dish and per kind of food). People who are owed a win count for more. | +1.0 |
| recency | Days since eaten, up to 21 | +0.5 |
| fatigue | Same kind of food as the last 1–3 nights; heavy after heavy | −0.45 |
| week | Eaten within the last week (beyond the hard `noRepeatDays` rule) | −0.3 |
| lost | Offered this week and not picked | −0.25 |
| explore | Rarely offered so far | +0.2 |
| day | Matches a "prefer" rule for today | +0.35 |

How each requirement is met:

- **History and per-person tastes.** Each night's options and each member's pick are
  kept in history. Liking is estimated per person as "picked it more often than chance
  when it was offered", pulled toward neutral when there is little evidence, with old votes
  fading (half-life 45 days). Someone who never votes is neutral, not assumed to like anything.
- **The previous week.** The fatigue and week terms. No chicken three nights running, no
  dal every day; tag dishes `"tags": ["heavy"]` to balance heavy and light.
- **The day itself.** `dayRules` (per weekday: avoid / only / prefer) and `calendar` (dates
  or ranges, for fasts and festivals), plus per-dish `months` for seasonal food. **Nothing
  is assumed**: with no rules, every dish is allowed every day.
- **Explicit input.** `!want <dish or kind>` gets a one-line reply and a slot in the next
  poll it's allowed in. `!why` explains today's poll on request. Neither adds a message
  unless someone asks.
- **Fair.** The "fair" slot, extra weight for whoever is owed, and optionally
  `"tieBreak": "fair"`: a tie goes to the pick of whoever has been outvoted lately, and the
  result says so by name. "Outvoted" needs at least two recent votes and only counts nights
  the person actually voted, so the claim is true when it is made.
- **Fresh.** The fresh slot and the explore term.
- **Deterministic per day, cheap, offline.** Seeded by the date; pure functions; no
  network, no API, no LLM.

## Measured on made-up flats

`npm run compare`: 200 made-up flats × 90 days, 22 dishes from the example config, first
14 days not measured. Each flat has three people with invented tastes: one votes 95% of
the time, one 70%, one 40%. They like variety (the same kind of food as last night is
worth less to them), and they vote for what they'd most like tonight, with some noise.

| Measure | random | classic (today) | **smart** | smart + fair ties | smart, tastes off |
|---|---|---|---|---|---|
| How much people like what they eat (0–1) | 0.531 | 0.538 | **0.578** | 0.581 | 0.557 |
| …the least happy roommate | 0.451 | 0.459 | **0.499** | 0.501 | 0.479 |
| …the one who rarely votes | 0.507 | 0.517 | **0.555** | 0.559 | 0.538 |
| Polls with something each person is glad to see | 81.3% | 86.9% | **93.8%** | 94.0% | 91.0% |
| Gap in how often each voter's pick wins (lower is fairer) | 0.160 | 0.149 | 0.178 | **0.121** | 0.158 |
| How much people like the default on no-vote nights | 0.427 | 0.413 | 0.395 | 0.411 | 0.409 |
| Different dishes eaten in 30 days | 17.3 | **20.4** | 18.9 | 18.5 | 20.6 |
| Share of the menu eaten at least once | 95.2% | **98.6%** | 97.2% | 96.8% | 99.6% |
| Same kind of food two nights running | 4.5% | 4.1% | **0.3%** | 0.4% | 0.0% |
| Same dish again within a week | 11.8% | 1.4% | **0.8%** | 0.5% | 0.0% |

Reading it plainly:

- Smart beats classic on liking (+7%), for the least happy and the quiet roommate too, on
  "something for everyone" (87% → 94% of polls), and on back-to-back repeats.
- **It costs variety**: about 1.5 fewer different dishes a month, because favourites come
  back sooner.
- **Smart alone is slightly less even on whose pick wins** (0.149 → 0.178). `tieBreak: "fair"`
  more than fixes that (0.121). Turn them on together.
- **The default on no-vote nights is no better** (differences are within noise).
- **About half the gain needs no learning.** "Tastes off" is the same engine told nothing
  about who voted for what: it gets 0.557. So weekly balance is worth about +0.02 and
  learned tastes another +0.02.
- **What this cannot show.** The tastes and voting behaviour are invented. An engine
  built to learn "people who pick chicken like chicken" will look good on simulated people
  who behave exactly that way. Real evidence is your own flat's history after a month: compare how
  often the default wins, how often polls tie, and whether anyone complains.

## Not built, and why

- **Default = the favourite instead of the most overdue.** It makes no-vote nights much
  better liked (0.41 → 0.55) but the menu narrows (91% covered) and whoever votes most wins
  far more often (0.283). Available as `"defaultRule": "favourite"`; not recommended.
- **A "never again" command.** As written it lets one person veto a dish for everyone.
  If you want it, make it "this person dislikes it" (which the learner already picks up
  from votes), or require a majority. Disabling a dish in config is the honest version.
- **Weather.** It needs a network call for something `months` on a dish mostly covers.
- **An LLM.** Nothing here needs one. It would add cost, a network dependency and a privacy
  question for no measured gain.

---
