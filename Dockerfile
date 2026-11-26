# Dinner Bot in a container. Your config, WhatsApp login and history stay outside the
# image, in three mounts (see docker-compose.yml).
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY scripts ./scripts
COPY config.example.json ./
# Run as the unprivileged user that owns the mounted folders.
RUN mkdir -p auth data && chown -R node:node /app
USER node
# "Healthy" = the bot wrote its heartbeat recently and nothing needs a look.
HEALTHCHECK --interval=5m --timeout=20s --start-period=2m CMD node scripts/health.js || exit 1
CMD ["node", "src/bot.js"]
