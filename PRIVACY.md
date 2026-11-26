# Privacy: what the bot stores, where, and what leaves the machine

The bot runs entirely on the computer you start it on. There is no server, no account, no
analytics, no telemetry, and no AI service. The only network traffic is the WhatsApp
connection itself.

## What is stored, and where

| File | What's in it | Why |
|---|---|---|
| `config.json` | Your flatmates' phone numbers and names, the cook's number, the flat's address, your dish list | You wrote it; the bot only reads it |
| `data/state.json` (+ `.bak`) | For each day: the dishes offered, who voted for what, who skipped, the result, the text of the messages sent. Display names of **members** as WhatsApp shows them, when config gives no name. A table matching members' private WhatsApp ids ("LIDs") to their phone numbers. Poll encryption keys for the last 30 days. Pending `!want` requests. | To avoid repeats, to make the history jokes true, to learn tastes (smart strategy), and to survive a restart |
| `data/health.json` | Time of the last heartbeat, whether the bot is connected, whether today's poll and result went out, the last error message | So `npm run health` can tell you it's alive |
| `auth/` | The WhatsApp login for the bot's account | So you don't re-link on every restart. **Anyone with this folder can act as the bot's WhatsApp account. Never share it.** |
| logs (wherever you send them) | Timestamps, vote events with the voter's WhatsApp id, errors | Debugging |

All four are in `.gitignore`. None of them should ever be committed, uploaded, or pasted
into an issue.

## What is not stored

- The content of ordinary chat in the group. The bot looks at each message only to see
  whether it starts with `!`; everything else is dropped immediately.
- Anything about people who aren't listed in `members` beyond their votes on the bot's own
  polls. Guests' names are not kept.
- Anything from other chats. Messages outside the configured group are ignored.

## What leaves the machine

Only WhatsApp messages: the poll and the result to your group, the dish to your cook, and
one-line replies to commands. The cook receives the dish, a headcount, and the address
line from your config.

## What your flatmates should know

Everyone in the group can see the bot is a member. Tell them it records who voted for
what, and that the result message names who didn't vote and who skipped. If someone isn't
comfortable with the teasing, set `"wording": { "teaseSkips": false, "historyJokes": false }`.

## Deleting everything

Stop the bot, delete `data/` and `auth/`, and on the bot's phone remove the linked device
(WhatsApp Business → Linked devices). History kept in the WhatsApp group itself is
WhatsApp's, not the bot's.
