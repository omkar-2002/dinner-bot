# Contributing

Thanks for wanting to improve this. Three rules matter more than style.

## 1. Never test against real WhatsApp by accident

`npm start`, `npm run smoke` and `npm run groups` connect to WhatsApp with whatever login
is in `auth/`. Everything else (`npm test`, `preview`, `month`, `simulate`, `compare`,
`mutation`, `check`, `health`) is offline. Only `src/whatsapp.js` touches the network; keep
it that way, so everything else stays testable with `test/helpers/flat.js`.

## 2. A green test must be able to go red

The first live night, 92 tests passed and a real vote was lost, because the fake WhatsApp
didn't behave like the real one. So:

- Model what WhatsApp actually does. `test/helpers/flat.js` builds messages in the shapes
  Baileys emits (failed-decrypt stubs, re-sends under the same id, offline backlog, LID-only
  ids) with real vote encryption. Extend it rather than calling internals directly.
- Write the failing test first, then the fix.
- Add a line to `scripts/mutation-check.js` that puts your bug back, and run
  `npm run mutation`: your test must be among the failures.

## 3. The bot must never say something untrue or blame someone unfairly

Every message is assembled in `src/messages.js` from pools in `src/lines.js`. If you add a
line, ask: is it true in every situation that slot is used in? Is it fair to someone whose
message WhatsApp failed to deliver? `test/month.test.js` checks a simulated year of
evenings against what really happened; new wording must pass it.

Also: one poll and one result a day, a single nudge to people who haven't voted, and
one-line replies to commands. A feature that adds another daily message needs a very good
reason.

## Before you open a pull request

```
npm run lint
npm test
npm run mutation
npm run preview     # read the messages as someone who lives in the flat
```

## No personal data in the repo

Never commit `config.json`, `data/`, `auth/`, logs, real phone numbers, group ids or
addresses, including in tests and screenshots. Use numbers like `919800000001`.

## Upgrading Baileys

It's pinned to an exact version on purpose. To upgrade: change the version, `npm install`,
run `npm test` (`test/baileys-contract.test.js` checks the internals the bot depends on),
then do the smoke test in a real group before trusting it for dinner.
