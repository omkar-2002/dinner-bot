# The honest bit about WhatsApp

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
