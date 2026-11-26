# Keeping it running

The bot must be running and online from a little before `pollAt` until `decideAt`. It
copes with restarts, short disconnections and a sleeping laptop (it catches up on votes
cast meanwhile, and after a point stays quiet rather than announce a stale result), but a
machine that is off all evening means no poll.

## Easiest: Docker, on anything that stays on

Works the same on a Raspberry Pi, an old laptop, a home server or a cheap cloud server.
You need Docker and the three things that are yours: `config.json`, and two empty folders
`auth/` and `data/`.

```
npm run setup                      # or copy config.example.json to config.json and edit it
mkdir -p auth data
docker compose build
docker compose run --rm -e PAIR_NUMBER=<bot number with country code> dinner-bot
```

It prints a pairing code: on the bot's phone, WhatsApp Business → Linked devices → Link a
device → "Link with phone number instead", and type it. When the log says "connected",
press Ctrl+C. Then:

```
docker compose up -d               # runs now, after every reboot, and after a crash
docker compose logs -f             # watch it
docker compose ps                  # "healthy" = the heartbeat is fresh and nothing is wrong
```

The login lives in `auth/` and the history in `data/`, on your disk, not in the image:
back those two folders up and never share `auth/`. To update: `git pull`, then
`docker compose up -d --build`.

Platforms that give you a container but no lasting disk (most free "app hosting" tiers)
will not work: the bot loses its WhatsApp login on every restart. Use something with a
real disk or a mounted volume.

## Option A: a Mac that's usually on (launchd)

1. Copy `docs/com.example.dinnerbot.plist` to `~/Library/LaunchAgents/`, and in it replace
   `/PATH/TO/dinner-bot` (three places) and the path to `node` (`which node`).
2. Link the bot once by hand first (`npm start`, scan the QR, Ctrl+C).
3. Start it: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.example.dinnerbot.plist`
4. Stop it: `launchctl bootout gui/$(id -u)/com.example.dinnerbot`
5. Logs: `tail -f /PATH/TO/dinner-bot/data/bot.log`

The plist restarts the bot if it crashes, not if it exits on purpose (logged out, another
copy took over, config error): those need you, and you get a macOS notification.

A laptop with the lid closed is asleep, and nothing runs. If the Mac sleeps through the
evening you get no poll. Keep it plugged in and awake in the evening (System Settings →
Battery → Options → "Prevent automatic sleeping on power adapter when the display is off").

## Option B: a small Linux machine or cloud server (systemd)

Any always-on box with Node 20+ works: a Raspberry Pi, or the cheapest VPS you can find
(the bot needs well under 200 MB of memory).

1. Copy the project over, `npm ci --omit=dev`, create `config.json`.
2. Link it once by hand over SSH: `PAIR_NUMBER=<bot number> npm start`, type the code on the
   bot's phone, Ctrl+C.
3. Copy `docs/dinnerbot.service` to `/etc/systemd/system/`, fix the paths and user, then
   `sudo systemctl enable --now dinnerbot`.
4. Logs: `journalctl -u dinnerbot -f`.

Set `"timeZone"` in config; the server's own clock zone doesn't matter. Note the macOS
notifications (logged out, etc.) don't exist on Linux: use `npm run health` instead.

A caution about cloud servers: a datacentre IP address logging into WhatsApp may look more
suspicious than your home connection. Nobody outside WhatsApp knows how much that matters.

## Knowing it's alive

`npm run health` reads a heartbeat the bot writes every 30 seconds. Exit code 0 = fine,
1 = it prints what's wrong (not running, not connected, poll not posted, result not sent).
Run it from cron a few minutes after `pollAt` and have it notify you, for example:

```
5 18 * * *  cd /PATH/TO/dinner-bot && npm run -s health || <your notification command>
```

`LOG_FORMAT=json npm start` writes one JSON object per log line, if you collect logs.

## Updating automatically (continuous deployment)

Tests run on every push (`.github/workflows/ci.yml`). Deploying is deliberately not
automatic out of the box, because the bot has a login and history that live on your
machine. The simple, safe version is a nightly pull on the machine itself, at a time
nobody is voting:

```
0 4 * * *  cd /PATH/TO/dinner-bot && git pull --ff-only && docker compose up -d --build
```

Only pull a branch whose CI is green; never restart between `pollAt` and `decideAt`.

## Two flats

Run one copy per flat, each with its own folder, its own bot number, and its own
`config.json` (or set `CONFIG`, `statePath` and `authDir` per copy). One process serving
several groups from one number is not supported yet.
