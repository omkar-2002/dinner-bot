# Setting it up (about 15 minutes, once you have a spare number)

You need: a computer that stays on in the evening (a Mac, a Raspberry Pi, a small cloud
server), [Node.js 20+](https://nodejs.org), and **a spare phone number** for the bot.
Don't use your own number: see [the honest bit about WhatsApp](WHATSAPP.md).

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
   [CONFIGURATION.md](CONFIGURATION.md); or skip the wizard and copy `config.example.json`). Then:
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
5. **Run it for real.** `npm start`, and keep it running: see [HOSTING.md](HOSTING.md)
   for Docker (one command), a Mac (launchd) or a Linux server (systemd).
6. **Keep it linked.** Open WhatsApp Business on the bot's phone every week or two, or
   WhatsApp unlinks it.

Check on it any time with `npm run health` (exit code 1 means something needs a look).

## What a day looks like, in detail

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
