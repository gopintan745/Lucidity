# Local daemon image.
# The daemon brokers approved capabilities; it must never receive the host
# Docker socket or expose an arbitrary command-execution endpoint.

FROM node:22-alpine AS build
WORKDIR /app

COPY package.json tsconfig.json ./
RUN npm install
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV PORT=7070
WORKDIR /app

RUN addgroup -S daemon && adduser -S daemon -G daemon
COPY --from=build --chown=daemon:daemon /app/package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY --from=build --chown=daemon:daemon /app/dist ./dist

USER daemon
EXPOSE 7070
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 7070) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]
