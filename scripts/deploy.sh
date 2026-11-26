#!/bin/sh
# Pull-based deploy for a machine running the bot with Docker. Run it from cron:
#   */30 * * * *  /PATH/TO/dinner-bot/scripts/deploy.sh >> /PATH/TO/dinner-bot/data/deploy.log 2>&1
# It follows the `live` branch, which CI moves only after every check has passed on main.
# Nothing here needs a secret on GitHub: the machine pulls, GitHub never logs in to it.
set -eu
cd "$(dirname "$0")/.."

BRANCH="${DEPLOY_BRANCH:-live}"
# Never restart while people may be voting. Times are in DEPLOY_TZ, as HHMM.
ZONE="${DEPLOY_TZ:-Asia/Kolkata}"
QUIET_FROM="${DEPLOY_QUIET_FROM:-1730}"
QUIET_TO="${DEPLOY_QUIET_TO:-1930}"

git fetch -q origin "$BRANCH"
old="$(git rev-parse HEAD)"
new="$(git rev-parse FETCH_HEAD)"
[ "$old" = "$new" ] && exit 0

now="$(TZ="$ZONE" date +%H%M)"
if [ "$now" -ge "$QUIET_FROM" ] && [ "$now" -le "$QUIET_TO" ]; then
  echo "$(date -u +%FT%TZ) new version $new waiting: inside the quiet hours"
  exit 0
fi

git merge -q --ff-only FETCH_HEAD
# Build first: if the build fails, the running bot is left exactly as it was.
if docker compose build -q && docker compose up -d; then
  echo "$(date -u +%FT%TZ) deployed $new (was $old)"
else
  git reset -q --hard "$old"
  echo "$(date -u +%FT%TZ) deploy of $new FAILED; still on $old"
  exit 1
fi
