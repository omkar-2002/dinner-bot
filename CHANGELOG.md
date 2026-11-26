# Changelog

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
