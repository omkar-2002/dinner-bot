# Security

## What is sensitive

- `auth/` is the bot's WhatsApp login. Anyone who has it can read and send messages as the
  bot's number. Never commit it, share it or paste it into an issue.
- `config.json` holds phone numbers and an address. `data/` holds who voted for what.

All three are git-ignored. If `auth/` leaks: on the bot's phone open WhatsApp → Linked
devices and log the device out, then link again.

## Reporting a problem

Please do not open a public issue for something that could expose someone's messages,
numbers or login. Use GitHub's "Report a vulnerability" button on the repository's
Security tab (private to the maintainers). Include what you did, what happened, and the
version or commit. Never include a real `auth/` folder, phone number or group id.

Only the latest commit on the default branch is supported.
