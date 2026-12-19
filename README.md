<p align="center">
  <img src="assets/avatar.png" width="150" alt="Dinner Bot mascot: a smiling bowl in a chef's hat">
</p>

<h1 align="center">Dinner Bot</h1>

<p align="center">
  <b>"What should we make today?" Asked once. Answered on time, every evening.</b><br>
  A WhatsApp flatmate who runs the dinner vote, settles it, and tells the cook.
</p>

<p align="center">
  <a href="https://github.com/omkar-2002/dinner-bot/actions/workflows/ci.yml"><img src="https://github.com/omkar-2002/dinner-bot/actions/workflows/ci.yml/badge.svg" alt="ci"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="license: MIT"></a>
</p>

<p align="center">
  <img src="assets/chat-group.png" width="640" alt="The bot's poll in a WhatsApp group, and the result message that follows">
</p>
<p align="center">
  <img src="assets/chat-cook.png" width="380" alt="The message the cook receives: the dish, how many people, the address">
</p>
<p align="center"><sub>A real evening in a real flat. Names and the address are blurred.</sub></p>

## One evening, start to finish

| | |
|---|---|
| **Poll time** | 🗳️ A poll lands in your group: a few dishes and "Skip". Tick every dish you'd be happy with. |
| **A few minutes before it closes** | 🔔 Anyone who hasn't voted gets tagged. A different line every day. |
| **Deadline** | ✅ One message with the winner. The cook gets the dish, the headcount and the address. |

The dish the most people ticked wins. Everyone voted early? It closes early. Nobody voted?
The default named in the poll wins. Skip ticked along with a dish means you're not eating.

## Make it yours

Nothing is fixed. The screenshots show one flat's choices (poll at 6:00, result at 6:45);
yours live in `config.json`:

```json
"schedule": { "pollAt": "19:00", "decideAt": "19:45", "remindMinutesBefore": 5 }
```

| You choose | For example |
|---|---|
| ⏰ When the poll opens and closes | 7:00 and 7:45, or whenever your cook starts |
| 😴 Days off | No poll on Sunday, when the cook doesn't come |
| 🔔 When the nudge goes out | 10 minutes before, or never |
| 🍛 The menu | Your dishes, how many per poll, how soon one may repeat |
| 🗓️ The rules | Which dish on which day, fasts, festivals, seasons |
| 🗣️ The voice | Cook's language, teasing on or off |
| 🌍 The time zone | Wherever your flat is |

`npm run setup` asks for the basics. [Every setting](docs/CONFIGURATION.md).

## What it's good at

- 🍛 **Never the same thing twice in a row.** It rotates through your own dish list and remembers what you ate.
- ⚖️ **Settles ties and says why.** No argument, no coin toss in the group chat.
- 🙅 **Counts heads.** Skip, and the cook is told to make less.
- 🧠 **Learns your flat** (optional). Who likes what, and who keeps getting outvoted.
- 🗓️ **Respects your rules.** No chicken on Tuesday, a fast next week, mangoes only in summer.
- 🙏 **Talks to the cook properly.** Hinglish, Hindi or English.
- 😏 **Has a sense of humour.** Skippers get teased. Can be switched off.
- 🔒 **Stays at home.** One small computer you control. No app, no cloud account, no tracking.

## Talk to it

Type these in the group. Only flatmates can.

| | |
|---|---|
| `!tonight pav bhaji` | We've agreed. Skip the vote, tell the cook. |
| `!shuffle` | Different options, please. |
| `!skip` · `!unskip` | I'm not eating tonight · I am after all. |
| `!nodinner` | Nobody's eating tonight. |
| `!change` | Groceries missing: next dish. |
| `!want paneer` | Put it in the next poll. |
| `!why` · `!help` | Why these options? · The list. |

## Before you start

It uses an **unofficial** WhatsApp connection, which is against WhatsApp's terms. The number
can be banned without warning. Give the bot **a spare number, never your own**.
[The honest details](docs/WHATSAPP.md).

## Set it up

You need a spare phone number, a computer that is on in the evening, and
[Node.js 20+](https://nodejs.org).

1. **Give the bot a WhatsApp.** Install WhatsApp Business with the spare number and add it to your flat's group.
2. **Tell it about your flat.**
   ```
   npm install
   npm run setup
   ```
   It asks for your group, flatmates, times and cook. Then put your own dishes in `config.json`.
3. **Link it.** Run `npm start` and scan the QR code from the bot's phone (Linked devices).
4. **Test it.** `npm run smoke` posts a test poll. Everyone votes; each vote should show up in the terminal.
5. **Leave it running.** `npm start`, or one Docker command on a free cloud server: [docs/HOSTING.md](docs/HOSTING.md).

Want to see every message first? `npm run preview` prints them all and sends nothing.
Stuck, or want every detail? [The full walkthrough](docs/SETUP.md).

## More

- [Every setting, and how the options are chosen](docs/CONFIGURATION.md)
- [Hosting: Docker, Mac, Linux, auto-deploy](docs/HOSTING.md)
- [How the smart recommender works](docs/RECOMMENDER.md)
- [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

[MIT](LICENSE) licensed.
